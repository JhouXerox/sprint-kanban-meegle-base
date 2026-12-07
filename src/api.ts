import type { Board, Iteration, Schedule, ScheduleChange } from './model'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch('/api/meegle' + path, init)
  const payload: unknown = await response.json()
  if (!response.ok) {
    const error = (payload as { error?: string }).error
    throw new Error(error || '读取飞书项目失败。')
  }
  return payload as T
}

export function fetchIterations(signal: AbortSignal) {
  return request<Iteration[]>('/iterations', { signal })
}

export function fetchBoard(iteration: string, signal: AbortSignal, refresh: boolean) {
  const url = new URLSearchParams({ iteration, ...(refresh ? { refresh: '1' } : {}) })
  return request<Board>('/board?' + url.toString(), { signal })
}

export function saveSchedule(change: ScheduleChange) {
  return request<Schedule>('/schedule', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change),
  })
}
