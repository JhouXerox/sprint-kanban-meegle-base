import { dayAtShanghai, sameSchedule } from '../src/model.ts'
import type { Board, Iteration, Owner, RequirementRoles, Schedule, ScheduleChange, ScheduleWriteResult, Stage, WorkItem } from '../src/model.ts'
import { cli, mapLimit, MeegleError, requireFeishuSession } from './cli.ts'
import { settings } from './settings.ts'

const scheduleKeys = { story: 'schedule', sub_task: 'sub_task_schedule' } as const

interface Member {
  key?: string
  user_key?: string
  name?: string
}

interface WorkItemRole {
  key?: string
  name?: string
  members?: Member[]
}

interface WorkItemResult {
  work_item_attribute: {
    work_item_id: string
    work_item_name: string
    work_item_mod?: string
    work_item_status?: { name?: string; key?: string }
    owned_project?: { name?: string; simple_name?: string; key?: string }
    work_item_type?: { key?: string }
    role_members?: WorkItemRole[]
  }
  work_item_current_node?: Array<{ name: string; owners?: Member[] }>
  work_item_fields?: Array<{ key: string; name?: string; value: unknown }>
}

interface Reference {
  id: string | number
  name: string
  project_key: string
  work_item_type_key: string
}

interface NodeTask {
  sub_task_id: string
  sub_task_name: string
  owner?: string
  estimate_start_date?: unknown
  estimate_end_date?: unknown
  is_finished?: boolean
  state?: string
  points?: number | string | null
}

export interface WorkflowNode {
  basic: { name: string; node_key: string; node_uuid?: string; status: string; pre_node_keys?: string[] }
  schedule?: { is_delayed?: boolean; points?: number | string | null; estimate_start_time?: number; estimate_finish_time?: number }
  assignees?: { owners?: Member[]; role_assignees?: Record<string, Member[]> }
  form_items?: Array<{ field_key: string; field_name: string; field_type: string; value: unknown; is_required?: boolean }>
  sub_tasks?: NodeTask[]
}

interface Page<T> {
  list?: T[] | null
  pagination: { total: number; has_more?: boolean }
}

interface MqlResult {
  list: Array<{ count: number; group_infos: Array<{ group_id: string }> }>
  data?: Record<string, Array<{
    moql_field_list: Array<{ key: string; value: {
      long_value?: number
      string_value?: string
      key_label_value_list?: Array<{ label: string }>
    } }>
  }>>
  session_id: string
}

interface WriteTarget {
  project: string
  id: string
  type: 'story' | 'sub_task'
  parentId?: string
  nodeKey?: string
  mode?: string
}

interface Snapshot {
  board: Board
  targets: Map<string, WriteTarget>
  issueProjects: Map<string, string>
}

const snapshotCache = new Map<string, { snapshot: Snapshot; expires: number }>()
const inFlight = new Map<string, Promise<Snapshot>>()
const pendingWrites = new Set<string>()

export function validId(value: unknown): value is string {
  return typeof value === 'string' && /^\d{1,18}$/.test(value)
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {}
}

export function asDay(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return dayAtShanghai(value)
  if (typeof value === 'string' && value) {
    if (/^\d{13}$/.test(value)) return dayAtShanghai(Number(value))
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
    if (/^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value))) return dayAtShanghai(Date.parse(value))
  }
  const fields = record(value)
  if (typeof fields.timestamp === 'number' || typeof fields.iso_time === 'string') {
    return asDay(fields.iso_time) ?? asDay(fields.timestamp)
  }
  return null
}

export function scheduleOf(value: unknown): Schedule {
  if (Array.isArray(value)) return { start: asDay(value[0]), end: asDay(value[1]) }
  const fields = record(value)
  return { start: asDay(fields.start_time), end: asDay(fields.end_time) }
}

function field(item: WorkItemResult, key: string) {
  return item.work_item_fields?.find(value => value.key === key)?.value
}

function numericPoints(value: unknown) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return undefined
  const points = Number(value)
  return Number.isFinite(points) ? points : undefined
}

function itemUrl(space: string, type: string, id: string) {
  return 'https://project.feishu.cn/' + encodeURIComponent(space) +
    '/' + encodeURIComponent(type) + '/detail/' + encodeURIComponent(id)
}

export async function itemDetail(id: string, project: string, fields: string[]) {
  const result = await cli<WorkItemResult>('workitem', 'get', '--project-key', project, '--work-item-id', id, '--fields', JSON.stringify(fields),
    ...(fields.includes('_all') ? ['--auto-paginate'] : []))
  if (!result.work_item_attribute || String(result.work_item_attribute.work_item_id) !== id) {
    throw new MeegleError('工作项详情缺少预期的工作项 ID。')
  }
  return result
}

let iterationList: { items: Iteration[]; expires: number } | undefined
let listing: Promise<Iteration[]> | undefined

export async function listIterations(refresh = false): Promise<Iteration[]> {
  await requireFeishuSession()
  if (!refresh && iterationList && iterationList.expires > Date.now()) return iterationList.items
  listing ??= queryIterations().then(items => {
    iterationList = { items, expires: Date.now() + 60_000 }
    return items
  }).finally(() => { listing = undefined })
  return listing
}

async function queryIterations(): Promise<Iteration[]> {
  const { projectKey, iterationType, preferredIteration } = settings()
  const mql = 'SELECT `work_item_id`, `name`, `work_item_status` FROM `' + projectKey + '`.`' +
    iterationType + '` ORDER BY `work_item_id` DESC'
  const args = ['workitem', 'query', '--project-key', projectKey]
  const first = await cli<MqlResult>(...args, '--mql', mql)
  if (!first.list?.length) throw new MeegleError('迭代查询缺少分页信息。')
  const count = first.list[0].count
  const groupId = first.list[0].group_infos?.[0]?.group_id ?? '1'
  const rows = [...(first.data?.[groupId] ?? [])]
  for (let page = 2; page <= Math.ceil(count / 50); page++) {
    const response = await cli<MqlResult>(...args, '--session-id', first.session_id, '--group-pagination-list',
      JSON.stringify([{ group_id: groupId, page_num: page }]))
    rows.push(...(response.data?.[groupId] ?? []))
  }
  const unique = new Map<string, Iteration>()
  for (const row of rows) {
    const fields = new Map(row.moql_field_list.map(value => [value.key, value.value]))
    const id = String(fields.get('work_item_id')?.long_value)
    if (validId(id)) unique.set(id, {
      id,
      title: fields.get('name')?.string_value || id,
      status: fields.get('work_item_status')?.key_label_value_list?.[0]?.label || '',
    })
  }
  if (unique.size !== count) throw new MeegleError('迭代列表分页结果不完整。请重新加载。')
  const preferred = preferredIteration ? unique.get(preferredIteration) : undefined
  if (preferred) unique.delete(preferred.id)
  return preferred ? [preferred, ...unique.values()] : [...unique.values()]
}

async function related(id: string, kind: 'story' | 'issue') {
  const { projectKey, relationKeys } = settings()
  const relationId = projectKey + ':work_item_relation:' + relationKeys[kind]
  const entries = new Map<string, Reference>()
  let total = 0
  for (let page = 1; page === 1 || page <= Math.ceil(total / 50); page++) {
    const response = await cli<Page<Reference>>('relation', 'list', '--project-key', projectKey,
      '--work-item-id', id, '--relation-id', relationId, '--page-size', '50', '--page-num', String(page))
    if (!response.pagination) throw new MeegleError('迭代关系缺少分页信息。')
    total = response.pagination.total
    for (const item of response.list ?? []) entries.set(item.project_key + '/' + item.id, item)
  }
  if (entries.size !== total) throw new MeegleError('迭代关系分页结果不完整。请重新加载。')
  return [...entries.values()]
}

export async function readWorkflow(project: string, id: string | number) {
  const nodes: WorkflowNode[] = []
  for (let page = 1; ; page++) {
    const response = await cli<Page<WorkflowNode>>('workflow', 'get-node', '--project-key', project,
      '--work-item-id', String(id), '--need-sub-task', 'true', '--params', JSON.stringify({ page_num: page }))
    if (!response.pagination) throw new MeegleError('流程节点缺少分页信息。')
    nodes.push(...(response.list ?? []))
    if (!response.pagination.has_more) return nodes
  }
}

function terminated(label: string) {
  return /已终止|已取消|已拒绝|已废弃/.test(label)
}

function stageFrom(label: string, nodes: string[]): Stage {
  if (terminated(label)) return '已终止'
  if (/^(已完成|完成|已关闭|已结项|结束|已归档)$/.test(label)) return '已完成'
  for (const value of [...nodes, label]) {
    if (/待(验证|提测|测试|回归|验收)|已解决/.test(value)) return '待验证'
    if (/测试中|验证中|回归中|验收中|测试阶段/.test(value)) return '验证中'
    if (/开发|修复中|进行中|实施中|发布中/.test(value)) return '开发中'
    if (/待开始|未开始|待修复|待确认|新建|策划|评审|^开始$/.test(value)) return '待开始'
  }
  return '未映射'
}

function taskStage(parent: WorkItem, node: WorkflowNode, task: NodeTask): Stage {
  // The CLI keeps unfinished tasks on a terminated requirement's workflow.
  if (parent.stage === '已终止' || terminated(task.state ?? '')) return '已终止'
  if (task.is_finished) return '已完成'
  const stage = stageFrom('', [node.basic.name])
  return node.basic.status === 'doing' && stage !== '未映射' ? stage : '待开始'
}

export function ownersFrom(members: Member[]): Owner[] {
  const owners = new Map<string, Owner>()
  for (const member of members) {
    const id = member.key || member.user_key
    if (id) owners.set(id, { id, name: member.name || '' })
  }
  return [...owners.values()]
}

function requirementRoles(roles: WorkItemRole[]): RequirementRoles {
  const backend: Member[] = []
  const testing: Member[] = []
  for (const role of roles) {
    const name = role.name ?? ''
    if (/测试|QA/i.test(name)) testing.push(...(role.members ?? []))
    else if (/后端|服务端/.test(name)) backend.push(...(role.members ?? []))
  }
  return { backend: ownersFrom(backend), testing: ownersFrom(testing) }
}

function taskOwners(value: string | undefined): Owner[] {
  if (!value) return []
  try {
    const members = JSON.parse(value) as Array<{ username?: string }>
    return Array.isArray(members) ? ownersFrom(members.map(person => ({ key: person.username }))) : []
  } catch {
    return []
  }
}

async function resolveOwners(items: WorkItem[], warnings: string[]) {
  const { projectKey } = settings()
  const names = new Map<string, string>()
  const ids = new Set<string>()
  const people = items.flatMap(item => [
    ...item.owners,
    ...(item.requirementRoles?.backend ?? []),
    ...(item.requirementRoles?.testing ?? []),
  ])
  for (const owner of people) {
    if (owner.name) names.set(owner.id, owner.name)
    else if (/^\d{1,32}$/.test(owner.id)) ids.add(owner.id)
  }
  const missing = [...ids].filter(id => !names.has(id))
  const batches = Array.from({ length: Math.ceil(missing.length / 20) }, (_, index) => missing.slice(index * 20, (index + 1) * 20))
  const resolved = await mapLimit(batches, 2, keys => cli<Array<{ user_key: string; name_cn?: string; name_en?: string }>>(
    'user', 'search', '--project-key', projectKey, '--user-keys', JSON.stringify(keys), '--need-all-status', 'true').catch(() => []))
  for (const person of resolved.flat()) {
    const name = person.name_cn || person.name_en
    if (name) names.set(person.user_key, name)
  }
  const unresolved = new Set<string>()
  for (const owner of people) {
    owner.name ||= names.get(owner.id) || owner.id
    if (owner.name === owner.id) unresolved.add(owner.id)
  }
  if (unresolved.size) warnings.push(unresolved.size + ' 位人员的名称未读到。已显示标识。')
}

async function readSnapshot(id: string): Promise<Snapshot> {
  const { projectKey, iterationDates, iterationType, issueDates } = settings()
  const [iteration, requirements, issues] = await Promise.all([
    itemDetail(id, projectKey, [iterationDates]), related(id, 'story'), related(id, 'issue'),
  ])
  const attribute = iteration.work_item_attribute
  if (attribute.work_item_type?.key !== iterationType) throw new MeegleError('所选工作项不是迭代。', 404)
  const warnings: string[] = []
  const targets = new Map<string, WriteTarget>()
  const issueProjects = new Map<string, string>()
  const members = await mapLimit([...requirements, ...issues], 5, async (reference): Promise<WorkItem[]> => {
    const itemId = String(reference.id)
    const type = reference.work_item_type_key
    if (type !== 'story' && type !== 'issue') {
      warnings.push('工作项 #' + itemId + ' 使用了未映射的类型 ' + type + '。')
      return []
    }
    const planKey = type === 'story' ? scheduleKeys.story : issueDates
    const [detail, workflow] = await Promise.all([
      itemDetail(itemId, reference.project_key, [planKey, 'priority', 'current_status_operator']),
      type === 'story' ? readWorkflow(reference.project_key, reference.id).catch(() => null) : null,
    ])
    const attr = detail.work_item_attribute
    const space = attr.owned_project?.simple_name || attribute.owned_project?.simple_name || reference.project_key
    const currentNodes = detail.work_item_current_node ?? []
    const names = currentNodes.map(node => node.name)
    const status = attr.work_item_status?.name || ''
    const currentOwners = field(detail, 'current_status_operator')
    const owners = Array.isArray(currentOwners) && currentOwners.length
      ? ownersFrom(currentOwners as Member[]) : ownersFrom(currentNodes.flatMap(node => node.owners ?? []))
    const parent: WorkItem = {
      id: itemId, title: attr.work_item_name || reference.name, kind: type === 'story' ? '需求' : '缺陷',
      stage: stageFrom(status, names), status, owners, nodes: names,
      priority: String(record(field(detail, 'priority')).label || '') || null,
      schedule: scheduleOf(field(detail, planKey)),
      blocked: [status, ...names].some(name => /阻塞/.test(name)), nodeDelayed: false,
      url: itemUrl(space, type, itemId), editable: type === 'story',
    }
    if (type === 'issue') {
      if (attr.work_item_mod === '状态流') issueProjects.set(itemId, reference.project_key)
      return [parent]
    }
    if (Array.isArray(attr.role_members)) parent.requirementRoles = requirementRoles(attr.role_members)
    targets.set(itemId, { project: reference.project_key, id: itemId, type, mode: attr.work_item_mod })
    if (attr.work_item_mod !== '节点流') return [parent]
    if (!workflow) {
      warnings.push('需求 #' + itemId + ' 的子任务读取失败。')
      return [parent]
    }
    const nodes = workflow
    parent.nodeDelayed = nodes.some(node => node.basic.status === 'doing' && node.schedule?.is_delayed === true)
    const nodePoints = nodes.map(node => numericPoints(node.schedule?.points)).filter(points => points !== undefined)
    if (nodePoints.length) parent.estimate = { points: nodePoints.reduce((sum, points) => sum + points, 0), source: 'nodes' }
    const children = new Map<string, WorkItem>()
    for (const node of nodes) {
      for (const task of node.sub_tasks ?? []) {
        const taskId = String(task.sub_task_id)
        const prefix = '[' + itemId + '][' + parent.title + ']'
        const title = task.sub_task_name.startsWith(prefix) ? task.sub_task_name.slice(prefix.length)
          : task.sub_task_name.startsWith('[' + itemId + '][') ? task.sub_task_name.slice(task.sub_task_name.lastIndexOf(']') + 1) || task.sub_task_name
          : task.sub_task_name
        const status = task.is_finished ? '已完成' : task.state || '未完成'
        const points = numericPoints(task.points)
        const stage = taskStage(parent, node, task)
        children.set(taskId, {
          id: taskId, title, kind: '任务', stage, status, owners: taskOwners(task.owner), nodes: [node.basic.name],
          priority: null, parentId: itemId, editable: Boolean(node.basic.node_key),
          estimate: points === undefined ? undefined : { points, source: 'task' },
          schedule: { start: asDay(task.estimate_start_date), end: asDay(task.estimate_end_date) },
          blocked: /阻塞/.test(status), nodeDelayed: false, url: parent.url,
        })
        targets.set(taskId, {
          project: reference.project_key, id: taskId, type: 'sub_task', parentId: itemId, nodeKey: node.basic.node_key,
        })
      }
    }
    return [parent, ...children.values()]
  })
  const items = [...new Map(members.flat().map(item => [item.id, item])).values()]
  await resolveOwners(items, warnings)
  return { targets, issueProjects, board: {
    project: attribute.owned_project?.name || attribute.owned_project?.simple_name || projectKey,
    iteration: {
      id, title: attribute.work_item_name, status: attribute.work_item_status?.name || '',
      schedule: scheduleOf(field(iteration, iterationDates)),
    },
    items, capturedAt: new Date().toISOString(), warnings: warnings.sort(),
  } }
}

async function getSnapshot(id: string, refresh = false) {
  await requireFeishuSession()
  const running = inFlight.get(id)
  if (running) return running
  const cached = snapshotCache.get(id)
  if (!refresh && cached && cached.expires > Date.now()) return cached.snapshot
  const pending = readSnapshot(id).then(snapshot => {
    if (inFlight.get(id) === pending) snapshotCache.set(id, { snapshot, expires: Date.now() + 30_000 })
    return snapshot
  }).finally(() => {
    if (inFlight.get(id) === pending) inFlight.delete(id)
  })
  inFlight.set(id, pending)
  return pending
}

function recentBoard(id: string) {
  const cached = snapshotCache.get(id)
  if (!cached || cached.expires + 270_000 <= Date.now()) return
  return cached.expires > Date.now() ? cached.snapshot.board : { ...cached.snapshot.board, revalidate: true }
}

export async function readBoard(id: string, refresh: boolean) {
  if (!refresh && recentBoard(id)) {
    await requireFeishuSession()
    const board = recentBoard(id)
    if (board) return board
  }
  return (await getSnapshot(id, refresh)).board
}

export async function readStartup(requested: string | null) {
  const preferred = settings().preferredIteration
  const candidate = requested && iterationList?.items.some(item => item.id === requested) ? requested : preferred
  if (candidate && validId(candidate) && !recentBoard(candidate) && (!requested || requested === candidate)) {
    void getSnapshot(candidate).catch(() => undefined)
  }
  const iterations = await listIterations()
  const selected = iterations.find(item => item.id === requested) ?? iterations[0]
  return { iterations, board: selected ? recentBoard(selected.id) : undefined }
}

// Prepare the configured iteration once, so the browser can join the same CLI work.
export function warmDashboard() {
  let preferred: string | undefined
  try {
    preferred = settings().preferredIteration
  } catch {
    // Surface missing project settings through the regular API when the page opens.
    return
  }
  if (preferred && validId(preferred)) void getSnapshot(preferred).catch(() => undefined)
  void listIterations().catch(() => undefined)
}

export async function actionTarget(iterationId: string, itemId: string, forDisplay = false) {
  if (forDisplay) await requireFeishuSession()
  const cached = forDisplay && recentBoard(iterationId) ? snapshotCache.get(iterationId) : undefined
  const snapshot = cached?.snapshot ?? await getSnapshot(iterationId)
  const project = snapshot.issueProjects.get(itemId)
  if (project) return { id: itemId, project, type: 'issue' as const }
  const item = snapshot.board.items.find(candidate => candidate.id === itemId)
  const target = snapshot.targets.get(itemId)
  if (!item || !target) throw new MeegleError('工作项不在此迭代可操作的范围内。', 404)
  return target
}

function invalidateSnapshot(iterationId: string) {
  snapshotCache.delete(iterationId)
  inFlight.delete(iterationId)
}

async function withParentWrite<T>(itemId: string, operation: () => Promise<T>) {
  if (pendingWrites.has(itemId)) throw new MeegleError('该需求正在同步，请稍后再试。', 409)
  pendingWrites.add(itemId)
  try {
    return await operation()
  } finally {
    pendingWrites.delete(itemId)
  }
}

export function withItemWrite<T>(iterationId: string, itemId: string, operation: () => Promise<T>) {
  return withParentWrite(itemId, async () => {
    try {
      return await operation()
    } finally {
      invalidateSnapshot(iterationId)
    }
  })
}

export function scheduleMilliseconds(schedule: ScheduleChange['after']) {
  return [
    Date.parse(schedule.start + 'T00:00:00+08:00'),
    Date.parse(schedule.end + 'T23:59:59.999+08:00'),
  ]
}

async function writeSchedule(target: WriteTarget, change: ScheduleChange) {
  const key = scheduleKeys[target.type]
  const args = ['--project-key', target.project]
  const read = async () => {
    const item = await itemDetail(target.id, target.project, target.type === 'story' ? [key] : [key, 'points'])
    return { schedule: scheduleOf(field(item, key)), points: numericPoints(field(item, 'points')) }
  }
  const current = await read()
  if (sameSchedule(current.schedule, change.after)) return current.schedule
  if (!sameSchedule(current.schedule, change.before)) {
    throw new MeegleError('飞书项目的排期已变化。请刷新后重新调整。', 409)
  }
  const [start, end] = scheduleMilliseconds(change.after)
  if (target.type === 'story') {
    await cli('workitem', 'update', ...args, '--work-item-id', target.id, '--fields',
      JSON.stringify([{ field_key: key, field_value: JSON.stringify([start, end]) }]))
  } else {
    if (!target.nodeKey || !target.parentId) throw new MeegleError('任务缺少所属流程节点。', 409)
    await cli('subtask', 'update', ...args, '--action', 'update', '--node-id', target.nodeKey,
      '--work-item-id', target.parentId, '--task-id', target.id, '--schedule',
      JSON.stringify({ estimate_start_date: start, estimate_end_date: end, points: current.points }))
  }
  const saved = await read()
  if (!sameSchedule(saved.schedule, change.after)) {
    throw new MeegleError('飞书项目回读的日期与提交日期不一致。请刷新核对。', 409)
  }
  return saved.schedule
}

export async function updateSchedule(change: ScheduleChange) {
  const target = (await getSnapshot(change.iterationId)).targets.get(change.itemId)
  if (!target) throw new MeegleError('该工作项不在可调整的迭代范围内。', 404)
  return withItemWrite(change.iterationId, target.parentId ?? target.id, () => writeSchedule(target, change))
}

async function scheduleTargets(iterationId: string, changes: ScheduleChange[]) {
  await requireFeishuSession()
  const cached = snapshotCache.get(iterationId)
  const errors = new Map<string, string>()
  if (cached && cached.expires > Date.now()) return { targets: cached.snapshot.targets, errors }

  const { projectKey, iterationType, iterationDates } = settings()
  const [iteration, references] = await Promise.all([
    itemDetail(iterationId, projectKey, [iterationDates]),
    related(iterationId, 'story'),
  ])
  if (iteration.work_item_attribute.work_item_type?.key !== iterationType) {
    throw new MeegleError('所选工作项不是迭代。', 404)
  }
  const stories = new Map(references.filter(item => item.work_item_type_key === 'story')
    .map(item => [String(item.id), item]))
  const targets = new Map<string, WriteTarget>()
  const requestedTasks = new Map<string, Set<string>>()
  const legacy: string[] = []

  for (const change of changes) {
    const story = stories.get(change.itemId)
    if (story) {
      targets.set(change.itemId, { id: change.itemId, project: story.project_key, type: 'story' })
      continue
    }
    // A parent ID locates a task. The iteration relation and workflow below verify it.
    const parentId = change.parentId ?? cached?.snapshot.targets.get(change.itemId)?.parentId
    if (!parentId) {
      legacy.push(change.itemId)
      continue
    }
    if (!stories.has(parentId)) continue
    const ids = requestedTasks.get(parentId) ?? new Set<string>()
    ids.add(change.itemId)
    requestedTasks.set(parentId, ids)
  }

  await mapLimit([...requestedTasks], 3, async ([parentId, ids]) => {
    const { project_key: project } = stories.get(parentId)!
    try {
      const nodes = await readWorkflow(project, parentId)
      for (const node of nodes) {
        for (const task of node.sub_tasks ?? []) {
          const id = String(task.sub_task_id)
          if (ids.has(id)) targets.set(id, { id, project, type: 'sub_task', parentId, nodeKey: node.basic.node_key })
        }
      }
    } catch (error) {
      const message = error instanceof MeegleError ? error.message : '读取所属需求的任务失败。'
      for (const id of ids) errors.set(id, message)
    }
  })

  if (legacy.length) {
    const previous = (await getSnapshot(iterationId)).targets
    for (const id of legacy) {
      const target = previous.get(id)
      if (target) targets.set(id, target)
    }
  }
  return { targets, errors }
}

export async function updateSchedules(iterationId: string, changes: ScheduleChange[]) {
  const { targets, errors } = await scheduleTargets(iterationId, changes)
  const groups = new Map<string, { target: WriteTarget; change: ScheduleChange }[]>()
  const results = new Map<string, ScheduleWriteResult>()
  for (const change of changes) {
    const target = targets.get(change.itemId)
    if (!target) {
      results.set(change.itemId, {
        itemId: change.itemId, error: errors.get(change.itemId) ?? '该工作项不在可调整的迭代范围内。',
      })
      continue
    }
    const parent = target.parentId ?? target.id
    const group = groups.get(parent) ?? []
    group.push({ target, change })
    groups.set(parent, group)
  }

  const fail = (itemId: string, error: unknown) => results.set(itemId, {
    itemId, error: error instanceof MeegleError ? error.message : '本机排期写回发生错误。',
  })
  try {
    await mapLimit([...groups], 3, async ([parent, group]) => {
      try {
        await withParentWrite(parent, async () => {
          for (const { target, change } of group) {
            try {
              results.set(change.itemId, { itemId: change.itemId, schedule: await writeSchedule(target, change) })
            } catch (error) {
              fail(change.itemId, error)
            }
          }
        })
      } catch (error) {
        for (const { change } of group) fail(change.itemId, error)
      }
    })
  } finally {
    invalidateSnapshot(iterationId)
  }
  return changes.map(change => results.get(change.itemId)!)
}
