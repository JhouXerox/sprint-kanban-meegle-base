import type { Board, Iteration, ScheduleChange, ScheduleWriteResult, WorkItemAction, WorkItemActions } from './model'
import type { DetailEdit, DetailResults } from './item-detail'

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch('/api/meegle' + path, init)
  const payload: unknown = await response.json()
  if (!response.ok) {
    const error = (payload as { error?: string }).error
    throw new Error(error || '读取飞书项目失败。')
  }
  return payload as T
}

export function fetchStartup(signal: AbortSignal, iteration: string | null) {
  const query = iteration ? '?' + new URLSearchParams({ iteration }) : ''
  return request<{ iterations: Iteration[]; board?: Board }>('/startup' + query, { signal })
}

export function fetchBoard(iteration: string, signal: AbortSignal, refresh: boolean) {
  const url = new URLSearchParams({ iteration, ...(refresh ? { refresh: '1' } : {}) })
  return request<Board>('/board?' + url.toString(), { signal })
}

export function saveSchedules(changes: ScheduleChange[]) {
  return request<ScheduleWriteResult[]>('/schedules', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(changes),
  })
}

export function fetchWorkItemActions(iteration: string, item: string, signal: AbortSignal) {
  const query = new URLSearchParams({ iteration, item })
  return request<WorkItemActions>('/work-item-actions?' + query.toString(), { signal })
}

export function submitWorkItemAction(iterationId: string, itemId: string, action: WorkItemAction) {
  return request<{ message: string }>('/work-item-actions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ iterationId, itemId, action: action.kind === 'delete-task' ? { ...action, confirmed: true } : action }),
  })
}

export interface ItemRef { iteration: string; item: string }

export function fetchDetails<K extends keyof DetailResults>(ref: ItemRef, section: K, signal: AbortSignal, key = '', page = 1) {
  const query = new URLSearchParams({ ...ref, section, key, page: String(page) })
  return request<DetailResults[K]>('/work-item-detail?' + query, { signal })
}

export function editDetails(ref: ItemRef, edit: DetailEdit) {
  const query = new URLSearchParams({ ...ref })
  return request<{ message: string }>('/work-item-detail?' + query, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(edit),
  })
}
