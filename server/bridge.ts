import { createHash, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Connect, Plugin } from 'vite'
import type { Schedule, ScheduleChange, WorkItemAction } from '../src/model.ts'
import { MeegleError } from './cli.ts'
import { listIterations, readBoard, readStartup, updateSchedule, updateSchedules, validId, warmDashboard } from './meegle.ts'
import { performWorkItemAction, readWorkItemActions } from './work-item-actions.ts'
import { commentFile, editDetails, readDetails } from './item-details.ts'
import type { DetailEdit } from '../src/item-detail.ts'

export interface LanAccess {
  host: string
  port: number
  password: string
}

function send(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  response.end(JSON.stringify(body))
}

function installLanAccess(middlewares: Connect.Server, { host, port, password }: LanAccess) {
  const authority = host + ':' + port
  const authorization = 'Basic ' + Buffer.from('kanban:' + password).toString('base64')
  const expected = createHash('sha256').update(authorization).digest()
  middlewares.use((request, response, next) => {
    if (request.headers.host !== authority) {
      send(response, 403, { error: '请使用看板的局域网访问地址。' })
      return
    }
    const provided = createHash('sha256').update(request.headers.authorization ?? '').digest()
    if (!timingSafeEqual(provided, expected)) {
      response.setHeader('WWW-Authenticate', 'Basic realm="Sprint Kanban"')
      send(response, 401, { error: '请输入看板的共享口令。' })
      return
    }
    next()
  })
}

function requestOrigin(request: IncomingMessage, lan?: LanAccess) {
  const host = request.headers.host
  const isLocal = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress ?? '') &&
    /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host ?? '')
  if (!host || (!lan && !isLocal)) {
    throw new MeegleError('本机 Meegle 接口仅接受回环地址访问。', 403)
  }
  const origin = 'http://' + host
  const caller = request.headers.origin
  const site = request.headers['sec-fetch-site']
  if ((caller && caller !== origin) || (site && site !== 'same-origin' && site !== 'none')) {
    throw new MeegleError('此请求不来自当前看板页面。', 403)
  }
  return origin
}

function validDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const timestamp = Date.parse(value + 'T00:00:00Z')
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value
}

function isSchedule(value: unknown): value is Schedule {
  if (!value || typeof value !== 'object') return false
  const { start, end } = value as Partial<Schedule>
  return (start === null || validDay(start)) && (end === null || validDay(end))
}

async function jsonBody(request: IncomingMessage, origin: string, limit = 4096): Promise<unknown> {
  if (request.headers.origin !== origin || !/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) {
    throw new MeegleError('修改必须从当前看板页面提交。', 403)
  }
  let body = ''
  request.setEncoding('utf8')
  for await (const chunk of request) {
    body += chunk
    if (body.length > limit) throw new MeegleError('修改请求过大。', 413)
  }
  let requestBody: unknown
  try {
    requestBody = JSON.parse(body)
  } catch {
    throw new MeegleError('修改请求必须是 JSON。', 400)
  }
  return requestBody
}

function scheduleChange(input: unknown): ScheduleChange {
  const change = input as Partial<ScheduleChange> | null
  if (!change || !validId(change.iterationId) || !validId(change.itemId) || !isSchedule(change.before) ||
      (change.parentId !== undefined && !validId(change.parentId)) ||
      !validDay(change.after?.start) || !validDay(change.after?.end) || change.after.start > change.after.end) {
    throw new MeegleError('必须指定有效的工作项和起止日期。', 400)
  }
  return change as ScheduleChange
}

function nodeKey(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9_-]{1,128}$/i.test(value)
}

async function itemAction(request: IncomingMessage, origin: string) {
  const body = await jsonBody(request, origin) as { iterationId?: unknown; itemId?: unknown; action?: unknown } | null
  if (!body || !validId(body.iterationId) || !validId(body.itemId) ||
      !body.action || typeof body.action !== 'object') {
    throw new MeegleError('请选择迭代和工作项。', 400)
  }
  const input = body.action as Record<string, unknown>
  const reason = typeof input.reason === 'string' ? input.reason.trim() || undefined : undefined
  let action: WorkItemAction
  if (input.kind === 'create-task' && nodeKey(input.nodeKey) && typeof input.name === 'string' && input.name.trim()) {
    action = { kind: 'create-task', nodeKey: input.nodeKey, name: input.name.trim() }
  } else if (input.kind === 'delete-task' && input.confirmed === true) {
    action = { kind: 'delete-task', reason }
  } else if (input.kind === 'change-state' && validId(input.transitionId) &&
      typeof input.from === 'string' && input.from && typeof input.to === 'string' && input.to) {
    action = { kind: 'change-state', transitionId: input.transitionId, from: input.from, to: input.to }
  } else if (input.kind === 'transition' && (input.action === 'confirm' || input.action === 'rollback') &&
      (input.nodeKey === undefined || nodeKey(input.nodeKey))) {
    action = { kind: 'transition', action: input.action, nodeKey: input.nodeKey, reason }
  } else {
    throw new MeegleError('请选择有效的工作项操作。删除任务前须确认。', 400)
  }
  return performWorkItemAction(body.iterationId, body.itemId, action)
}

function install(middlewares: Connect.Server, lan?: LanAccess) {
  if (lan) installLanAccess(middlewares, lan)
  middlewares.use('/api/meegle', (request, response) => {
    void (async () => {
      const origin = requestOrigin(request, lan)
      const url = new URL(request.url || '/', origin)
      if (request.method === 'GET' && url.pathname === '/startup') {
        send(response, 200, await readStartup(url.searchParams.get('iteration')))
      } else if (request.method === 'GET' && url.pathname === '/iterations') {
        send(response, 200, await listIterations(url.searchParams.get('refresh') === '1'))
      } else if (request.method === 'GET' && url.pathname === '/board') {
        const id = url.searchParams.get('iteration')
        if (!validId(id)) throw new MeegleError('请选择有效的迭代。', 400)
        send(response, 200, await readBoard(id, url.searchParams.get('refresh') === '1'))
      } else if (request.method === 'POST' && url.pathname === '/schedule') {
        send(response, 200, await updateSchedule(scheduleChange(await jsonBody(request, origin))))
      } else if (request.method === 'POST' && url.pathname === '/schedules') {
        const input = await jsonBody(request, origin, 128 * 1024)
        if (!Array.isArray(input) || !input.length) throw new MeegleError('请选择要写回的排期。', 400)
        const changes = input.map(scheduleChange)
        const iterationId = changes[0].iterationId
        if (changes.some(change => change.iterationId !== iterationId) ||
            new Set(changes.map(change => change.itemId)).size !== changes.length) {
          throw new MeegleError('批量写回必须选择同一迭代内的不同工作项。', 400)
        }
        send(response, 200, await updateSchedules(iterationId, changes))
      } else if (url.pathname === '/comment-file' && request.method === 'GET') {
        const iteration = url.searchParams.get('iteration')
        const item = url.searchParams.get('item')
        if (!validId(iteration) || !validId(item)) throw new MeegleError('请选择迭代和工作项。', 400)
        const file = await commentFile(iteration, item, Number(url.searchParams.get('page')), url.searchParams.get('id') ?? '')
        response.writeHead(200, {
          'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store',
          'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(file.name),
        })
        response.end(file.content)
      } else if (url.pathname === '/work-item-detail' && (request.method === 'GET' || request.method === 'POST')) {
        const iteration = url.searchParams.get('iteration')
        const item = url.searchParams.get('item')
        if (!validId(iteration) || !validId(item)) throw new MeegleError('请选择迭代和工作项。', 400)
        if (request.method === 'GET') {
          send(response, 200, await readDetails(iteration, item, url.searchParams))
        } else {
          const change = await jsonBody(request, origin, 12 * 1024 * 1024)
          if (!change || typeof change !== 'object') throw new MeegleError('请选择有效的工作项操作。', 400)
          if ((!('type' in change) || change.type !== 'comment') && JSON.stringify(change).length > 96 * 1024) {
            throw new MeegleError('字段内容过长。', 413)
          }
          send(response, 200, await editDetails(iteration, item, change as DetailEdit))
        }
      } else if (request.method === 'GET' && url.pathname === '/work-item-actions') {
        const iterationId = url.searchParams.get('iteration')
        const itemId = url.searchParams.get('item')
        if (!validId(iterationId) || !validId(itemId)) throw new MeegleError('请选择迭代和工作项。', 400)
        send(response, 200, await readWorkItemActions(iterationId, itemId))
      } else if (request.method === 'POST' && url.pathname === '/work-item-actions') {
        send(response, 200, await itemAction(request, origin))
      } else {
        send(response, 404, { error: '接口不存在。' })
      }
    })().catch(error => {
      if (response.writableEnded) return
      if (error instanceof MeegleError) send(response, error.status, { error: error.message })
      else {
        console.error('Meegle bridge', error)
        send(response, 500, { error: '本机 Meegle 接口发生错误。请查看终端。' })
      }
    })
  })
}

export function meegleBridge(lan?: LanAccess): Plugin {
  return {
    name: 'sprint-kanban-meegle-bridge',
    configureServer(server) {
      install(server.middlewares)
      server.httpServer?.once('listening', warmDashboard)
    },
    configurePreviewServer(server) {
      install(server.middlewares, lan)
      server.httpServer.once('listening', warmDashboard)
    },
  }
}
