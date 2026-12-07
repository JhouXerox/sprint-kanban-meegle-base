import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Connect, Plugin } from 'vite'
import type { Schedule, ScheduleChange } from '../src/model.ts'
import { MeegleError } from './cli.ts'
import { listIterations, readBoard, updateSchedule, validId } from './meegle.ts'

function send(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  })
  response.end(JSON.stringify(body))
}

function localOrigin(request: IncomingMessage) {
  const address = request.socket.remoteAddress
  const host = request.headers.host
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address || '') ||
      !host || !/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host)) {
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

async function scheduleChange(request: IncomingMessage, origin: string): Promise<ScheduleChange> {
  if (request.headers.origin !== origin || !/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] || '')) {
    throw new MeegleError('排期修改必须从本机看板提交。', 403)
  }
  let body = ''
  request.setEncoding('utf8')
  for await (const chunk of request) {
    body += chunk
    if (body.length > 4096) throw new MeegleError('排期请求过大。', 413)
  }
  let requestBody: unknown
  try {
    requestBody = JSON.parse(body)
  } catch {
    throw new MeegleError('排期请求必须是 JSON。', 400)
  }
  const change = requestBody as Partial<ScheduleChange> | null
  if (!change || !validId(change.iterationId) || !validId(change.itemId) || !isSchedule(change.before) ||
      !validDay(change.after?.start) || !validDay(change.after?.end) || change.after.start > change.after.end) {
    throw new MeegleError('必须指定有效的工作项和起止日期。', 400)
  }
  return change as ScheduleChange
}

function install(middlewares: Connect.Server) {
  middlewares.use('/api/meegle', (request, response) => {
    void (async () => {
      const origin = localOrigin(request)
      const url = new URL(request.url || '/', origin)
      if (request.method === 'GET' && url.pathname === '/iterations') {
        send(response, 200, await listIterations())
      } else if (request.method === 'GET' && url.pathname === '/board') {
        const id = url.searchParams.get('iteration')
        if (!validId(id)) throw new MeegleError('请选择有效的迭代。', 400)
        send(response, 200, await readBoard(id, url.searchParams.get('refresh') === '1'))
      } else if (request.method === 'POST' && url.pathname === '/schedule') {
        send(response, 200, await updateSchedule(await scheduleChange(request, origin)))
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

export function meegleBridge(): Plugin {
  return {
    name: 'sprint-kanban-meegle-bridge',
    configureServer(server) { install(server.middlewares) },
    configurePreviewServer(server) { install(server.middlewares) },
  }
}
