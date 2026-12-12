import { getRisks, hasDates, workInProgress } from '../model'
import type { Owner, Schedule, WorkItem } from '../model'

export type Discipline = 'development' | 'testing'
export type Dimension = 'project' | Discipline | 'requirements' | 'iteration'
export const dayMs = 86_400_000

export function dayDiff(later: string, earlier: string) {
  return Math.round((Date.parse(later) - Date.parse(earlier)) / dayMs)
}

export function rangeProgress(plan: Schedule, today: string) {
  if (!hasDates(plan)) return null
  const days = dayDiff(plan.end, plan.start) + 1
  const elapsed = Math.min(days, Math.max(0, dayDiff(today, plan.start) + 1))
  return { days, elapsed, percent: Math.round(elapsed * 100 / days) }
}

export function isOpen(item: WorkItem) {
  return item.stage !== '已完成' && item.stage !== '已终止'
}

export function byDeadline(a: WorkItem, b: WorkItem) {
  return Number(!isOpen(a)) - Number(!isOpen(b)) ||
    (a.schedule.end ?? '9999').localeCompare(b.schedule.end ?? '9999') ||
    a.title.localeCompare(b.title, 'zh-CN', { numeric: true }) || a.id.localeCompare(b.id)
}

export function taskDiscipline(task: WorkItem, parent?: WorkItem): Discipline | undefined {
  const testing = /测试|用例|回归|验收|验证|压测|质保|\bQA\b/i
  const development = /开发|联调|编码|实现|技术方案|修复|重构|前端|后端|服务端|研发/
  if (testing.test(task.title)) return 'testing'
  if (development.test(task.title)) return 'development'
  if (task.nodes.some(node => testing.test(node))) return 'testing'
  if (task.nodes.some(node => development.test(node))) return 'development'
  const roles = parent?.requirementRoles
  const assigned = (members?: Owner[]) => members?.some(member => task.owners.some(owner => owner.id === member.id))
  if (assigned(roles?.testing) && !assigned(roles?.backend)) return 'testing'
  if (assigned(roles?.backend) && !assigned(roles?.testing)) return 'development'
}

export function scopeFor(items: WorkItem[], all: WorkItem[]) {
  const parents = new Map(all.filter(item => item.kind === '需求').map(item => [item.id, item]))
  const children = new Map<string, WorkItem[]>()
  const tasks = items.filter(item => item.kind === '任务' && item.stage !== '已终止')
  const development: WorkItem[] = []
  const testing: WorkItem[] = []
  for (const item of all) {
    if (item.kind !== '任务' || !item.parentId || item.stage === '已终止') continue
    const rows = children.get(item.parentId) ?? []
    rows.push(item)
    children.set(item.parentId, rows)
  }
  for (const item of tasks) {
    const team = taskDiscipline(item, parents.get(item.parentId ?? ''))
    if (team === 'development') development.push(item)
    if (team === 'testing') testing.push(item)
  }
  return {
    parents, children, tasks, development, testing,
    requirements: items.filter(item => item.kind === '需求'),
    issues: items.filter(item => item.kind === '缺陷'),
  }
}

export type Scope = ReturnType<typeof scopeFor>

export function completion(rows: WorkItem[]) {
  const active = rows.filter(row => row.stage !== '已终止')
  const done = active.filter(row => row.stage === '已完成').length
  return { done, count: active.length, percent: active.length ? Math.round(done * 100 / active.length) : null }
}

export function taskQueues(tasks: WorkItem[], today: string) {
  const open = tasks.filter(isOpen).sort(byDeadline)
  return [
    { title: '已逾期', items: open.filter(row => row.schedule.end && row.schedule.end < today) },
    { title: '今日到期', items: open.filter(row => row.schedule.end === today) },
    { title: '未来 7 天', items: open.filter(row => row.schedule.end && row.schedule.end > today && dayDiff(row.schedule.end, today) <= 7) },
    { title: '待排期', items: open.filter(row => !hasDates(row.schedule)) },
  ]
}

export function workGroups(rows: WorkItem[], today: string) {
  return [
    { title: '全部', items: rows },
    { title: '进行中', items: rows.filter(workInProgress) },
    { title: '待开始', items: rows.filter(row => row.stage === '待开始') },
    { title: '有风险', items: rows.filter(row => getRisks(row, today).length) },
    { title: '已完成', items: rows.filter(row => row.stage === '已完成') },
  ]
}
