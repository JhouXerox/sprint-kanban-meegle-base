import { execFile } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const executable = process.env.SPRINT_KANBAN_MEEGLE_BIN || 'meegle'

export class MeegleError extends Error {
  constructor(message: string, publicStatus = 502) {
    super(message)
    this.status = publicStatus
  }
  readonly status: number
}

interface CliError {
  stdout?: string
  stderr?: string
  killed?: boolean
  code?: number | string
}

async function executeCli<T>(args: string[]): Promise<T> {
  let stdout: string
  try {
    ({ stdout } = await execute(executable, [...args, '--format', 'json'], {
      encoding: 'utf8',
      timeout: 20_000,
      maxBuffer: 8 * 1024 * 1024,
      windowsHide: true,
    }))
  } catch (error) {
    const failure = error as CliError
    if (failure.code === 'ENOENT') throw new MeegleError('找不到本机 meegle CLI。请确认 npm 启动进程的 PATH。', 503)
    if (failure.killed) throw new MeegleError('meegle CLI 请求超时。请重新加载。', 504)
    let message = 'meegle CLI 请求失败。'
    try {
      const raw = JSON.parse(failure.stderr || failure.stdout || '{}') as { error?: { message?: string } }
      if (raw.error?.message) message = raw.error.message
    } catch {
      // CLI 的非 JSON 错误可能包含无关本地信息。
    }
    throw new MeegleError(message.slice(0, 380))
  }
  try {
    return JSON.parse(stdout) as T
  } catch {
    throw new MeegleError('meegle CLI 未返回 JSON。')
  }
}

const reads = new Set([
  'auth/status', 'workitem/query', 'workitem/get', 'relation/list', 'workflow/get-node', 'user/search',
  'wbs/list-instance-rows', 'wbs/list-draft-rows', 'wbs/get-draft-progress',
])

export async function cli<T>(...args: string[]): Promise<T> {
  try {
    return await executeCli<T>(args)
  } catch (error) {
    if (!reads.has(args.slice(0, 2).join('/')) || !(error instanceof MeegleError) ||
      !/超时|timed?\s*out|reset by peer|rate limit|too many requests/i.test(error.message)) throw error
    await delay(450)
    return executeCli<T>(args)
  }
}

async function checkSession() {
  const auth = await cli<{ authenticated?: boolean; host?: string }>('auth', 'status')
  if (!auth.authenticated || auth.host !== 'project.feishu.cn') {
    throw new MeegleError('请先使用 meegle auth login --host project.feishu.cn 登录飞书项目。', 401)
  }
}

let checkingSession: Promise<void> | undefined

export function requireFeishuSession() {
  checkingSession ??= checkSession().finally(() => { checkingSession = undefined })
  return checkingSession
}

export async function mapLimit<T, R>(values: T[], limit: number, fn: (value: T) => Promise<R>) {
  const results: R[] = new Array(values.length)
  let cursor = 0
  await Promise.all(Array.from({ length: Math.min(limit, values.length) }, async () => {
    while (cursor < values.length) {
      const index = cursor++
      results[index] = await fn(values[index])
    }
  }))
  return results
}
