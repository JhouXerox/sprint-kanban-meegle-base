export const stages = ['待开始', '开发中', '待验证', '验证中', '已完成'] as const
export type Stage = typeof stages[number] | '已终止' | '未映射'
export type Kind = '需求' | '任务' | '缺陷'
export type Risk = '阻塞' | '逾期' | '节点延期' | '排期不完整' | '未映射'

export interface Schedule {
  start: string | null
  end: string | null
}

export interface Owner {
  id: string
  name: string
}

export type RequirementRole = 'backend' | 'testing'
export type RequirementRoles = Record<RequirementRole, Owner[]>

export interface Iteration {
  id: string
  title: string
  status: string
}

export interface WorkItem {
  id: string
  title: string
  kind: Kind
  stage: Stage
  status: string
  owners: Owner[]
  requirementRoles?: RequirementRoles
  nodes: string[]
  priority: string | null
  estimate?: { points: number; source: 'task' | 'nodes' }
  schedule: Schedule
  parentId?: string
  blocked: boolean
  nodeDelayed: boolean
  editable: boolean
  url: string
}

export interface Board {
  project: string
  revalidate?: boolean
  iteration: Iteration & { schedule: Schedule }
  items: WorkItem[]
  capturedAt: string
  warnings: string[]
}

export interface ScheduleChange {
  iterationId: string
  itemId: string
  parentId?: string
  before: Schedule
  after: RequiredSchedule
}

export interface RequiredSchedule {
  start: string
  end: string
}

export type ScheduleWriteResult = { itemId: string } & (
  { schedule: Schedule; error?: never } | { error: string; schedule?: never }
)

export type FlowAction = 'confirm' | 'rollback'

export interface WorkItemActions {
  transitions: Array<{ action: FlowAction; nodeKey?: string; label: string } |
    { action: 'change-state'; transitionId: string; from: string; to: string; label: string }>
  taskNodes: { key: string; name: string }[]
  deleteTask: boolean
  planNotice?: string
}

export type WorkItemAction =
  | { kind: 'transition'; action: FlowAction; nodeKey?: string; reason?: string }
  | { kind: 'change-state'; transitionId: string; from: string; to: string }
  | { kind: 'create-task'; nodeKey: string; name: string }
  | { kind: 'delete-task'; reason?: string }

export function dayAtShanghai(value: number | Date) {
  const timestamp = typeof value === 'number' ? value : value.getTime()
  return new Date(timestamp + 8 * 3_600_000).toISOString().slice(0, 10)
}

export function hasDates(schedule: Schedule): schedule is RequiredSchedule {
  return Boolean(schedule.start && schedule.end && schedule.start <= schedule.end)
}

export function needsSchedule(item: WorkItem) {
  return item.stage !== '已完成' && item.stage !== '已终止' && !hasDates(item.schedule)
}

export function sameSchedule(a: Schedule, b: Schedule) {
  return a.start === b.start && a.end === b.end
}

export function workInProgress(item: WorkItem) {
  return item.stage === '开发中' || item.stage === '待验证' || item.stage === '验证中'
}

export function getRisks(item: WorkItem, snapshotDay: string): Risk[] {
  if (item.stage === '已完成' || item.stage === '已终止') return []
  const risks: Risk[] = []
  if (item.blocked) risks.push('阻塞')
  if (item.schedule.end && item.schedule.end < snapshotDay) risks.push('逾期')
  if (item.nodeDelayed) risks.push('节点延期')
  if (!hasDates(item.schedule)) risks.push('排期不完整')
  if (item.stage === '未映射') risks.push('未映射')
  return risks
}

export function shortDate(date: string | null) {
  return date ? date.slice(5).replace('-', '/') : '—'
}
