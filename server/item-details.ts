import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Activity, DetailEdit, Discussion, FieldOption, ItemField, ItemProperties, NodeInfo, RoleMembers } from '../src/item-detail.ts'
import type { Owner } from '../src/model.ts'
import { cli, MeegleError } from './cli.ts'
import { actionTarget, asDay, itemDetail, ownersFrom, readWorkflow, scheduleMilliseconds, scheduleOf, validId, withItemWrite } from './meegle.ts'

type Target = Awaited<ReturnType<typeof actionTarget>>
type Entry = Record<string, unknown>
interface Metadata {
  field_key: string
  field_name: string
  field_type: string
  option?: Array<{ option_id: string; option_name: string }>
}
interface Page<T> {
  list?: T[]
  pagination?: { has_more?: boolean; total?: number }
}
const supported = new Set(['_name', 'text', 'multi-text', 'multi-pure-text', 'number', 'bool', 'date', 'link',
  'select', 'radio', 'multi-select', 'tree-select', 'tree-multi-select', 'user', 'multi-user', 'signal',
  'workitem_related_select', 'workitem_related_multi_select'])
const ordinaryKeys = new Set(['name', 'description', 'priority', 'tags', 'wiki', 'watchers', 'note',
  'planning_sprint', 'planning_version', 'actual_online_version', 'severity', 'resolve_version', 'influence_version'])
const multi = new Set(['multi-select', 'tree-multi-select', 'multi-user', 'workitem_related_multi_select'])

function reject(message: string, status = 400): never {
  throw new MeegleError(message, status)
}
function version(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex')
}
function text(value: unknown) {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : ''
}
function object(value: unknown): Entry {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Entry : {}
}
function display(value: unknown): string {
  if (value == null || value === 'null') return ''
  if (Array.isArray(value)) return value.map(display).filter(Boolean).join('、')
  const data = object(value)
  return text(value) || text(data.label) || text(data.name) || text(data.iso_time) || text(data.value) ||
    text(data.title) || text(data.key) || text(data.id) || Object.values(data).map(text).filter(Boolean).join(' · ')
}
function args(target: Target) {
  return ['--project-key', target.project, '--work-item-id', target.id]
}
function forTask(target: Target) {
  if (target.type !== 'sub_task' || !target.parentId || !target.nodeKey) reject('此任务缺少所属节点。', 409)
  return ['--action', 'update', '--project-key', target.project, '--work-item-id', target.parentId,
    '--node-id', target.nodeKey, '--task-id', target.id]
}
async function people(project: string, keys: string[]): Promise<Owner[]> {
  const ids = [...new Set(keys.filter(Boolean))]
  const entries: Owner[] = []
  for (let index = 0; index < ids.length; index += 20) {
    const batch = await cli<Array<{ user_key: string; name_cn?: string; name_en?: string }>>(
      'user', 'search', '--project-key', project, '--user-keys', JSON.stringify(ids.slice(index, index + 20)))
    for (const user of batch) {
      if (user.user_key) entries.push({ id: user.user_key, name: user.name_cn || user.name_en || user.user_key })
    }
  }
  return entries
}

function fieldModel(meta: Metadata, raw: unknown, editable: boolean): ItemField {
  const type = meta.field_type
  const options = (meta.option ?? []).map(row => ({ id: String(row.option_id), name: row.option_name }))
  const values = Array.isArray(raw) ? raw : [raw]
  const value = values.map(entry => {
    if (entry == null || entry === 'null') return ''
    if (type === 'date') return asDay(entry) ?? ''
    const item = object(entry)
    return text(item.value) || text(item.key) || text(item.user_key) || text(item.id) || text(entry)
  }).filter(Boolean)
  const formatted = type === 'date' ? value.join('、') : display(raw)
  return {
    key: meta.field_key, name: meta.field_name, type, value, display: formatted, options,
    editable: editable && supported.has(type) && (!type.includes('select') || type.startsWith('workitem_') || options.length > 0)
      && (type !== 'radio' || options.length > 0),
    version: version(raw),
  }
}

async function loadProperties(target: Target, requested?: string[]): Promise<ItemProperties> {
  const result = await itemDetail(target.id, target.project, requested ?? ['_all'])
  const attr = result.work_item_attribute
  if (attr.work_item_type?.key !== target.type) reject('工作项类型已变化，请刷新。', 409)
  const fields = new Map((result.work_item_fields ?? []).map(field => [field.key, field]))
  const task = target.type === 'sub_task'
  const extraKeys = task ? ['name', 'note', 'points', 'current_status_operator'] : ['name', 'description', 'priority', 'watchers', 'tags']
  const keys = requested ?? [...new Set([...extraKeys, ...fields.keys()])]
  const typeArgs = ['--project-key', target.project, '--work-item-type', target.type]
  const [definitions, roles] = await Promise.all([
    cli<Page<Metadata>>('workitem', 'meta-fields', ...typeArgs, '--field-keys', JSON.stringify(keys)),
    task || requested ? undefined : cli<Page<{ role_id: string; role_name: string }>>('workitem', 'meta-roles', ...typeArgs),
  ])
  const metadata = new Map((definitions.list ?? []).map(definition => [definition.field_key, definition]))
  const resultFields: ItemField[] = []
  for (const key of keys) {
    if (['schedule', 'sub_task_schedule', 'group_type', 'work_item_type_key'].includes(key)) continue
    const row = fields.get(key)
    const definition = metadata.get(key)
    if (!definition && !row) continue
    const raw = key === 'name' ? attr.work_item_name : row?.value
    const edit = ordinaryKeys.has(key) || key.startsWith('field_') || (task && ['current_status_operator', 'points'].includes(key))
    const model = fieldModel(definition ?? { field_key: key, field_name: row?.name ?? key, field_type: 'readonly' }, raw, edit)
    if (key === 'name' && task) {
      const prefix = '[' + target.parentId + ']['
      const title = attr.work_item_name
      const name = title.startsWith(prefix) ? title.slice(title.lastIndexOf(']') + 1) || title : title
      model.display = name
      model.value = [name]
    }
    if (task && key === 'current_status_operator') model.name = '任务责任人'
    resultFields.push(model)
  }
  const roleMap = new Map<string, RoleMembers>()
  for (const role of roles?.list ?? []) roleMap.set(role.role_id, { key: role.role_id, name: role.role_name, members: [] })
  for (const role of attr.role_members ?? []) {
    if (role.key && role.name) roleMap.set(role.key, { key: role.key, name: role.name, members: ownersFrom(role.members ?? []) })
  }
  return { fields: resultFields, roles: [...roleMap.values()] }
}

async function workflow(target: Target): Promise<NodeInfo[]> {
  const parent = target.type === 'sub_task' ? target.parentId : target.id
  if (!parent || target.type === 'issue') return []
  const nodes = await readWorkflow(target.project, parent)
  const wanted = target.type === 'sub_task' ? nodes.filter(node =>
    node.sub_tasks?.some(task => String(task.sub_task_id) === target.id)) : nodes
  const members = wanted.flatMap(node => ownersFrom(node.assignees?.owners ?? []))
  const names = await people(target.project, members.filter(member => !member.name).map(member => member.id)).catch(() => [])
  const byKey = new Map(names.map(member => [member.id, member.name]))
  const fieldKeys = [...new Set(wanted.flatMap(node => (node.form_items ?? []).map(field => field.field_key).filter(Boolean)))]
  const metadata = fieldKeys.length ? await cli<Page<Metadata>>('workflow', 'meta-node-fields', '--project-key', target.project,
    '--work-item-type', 'story', '--field-keys', JSON.stringify(fieldKeys)).catch(() => ({ list: [] as Metadata[] })) : undefined
  // Meegle can return workflow nodes in a different order on each request.
  const sorted: typeof wanted = []
  const pending = new Map(wanted.map(node => [node.basic.node_key, node]))
  while (pending.size) {
    const ready = [...pending.values()].filter(node => !(node.basic.pre_node_keys ?? []).some(key => pending.has(key)))
    if (!ready.length) { sorted.push(...pending.values()); break }
    for (const node of ready.sort((a, b) => a.basic.name.localeCompare(b.basic.name, 'zh-CN'))) {
      sorted.push(node)
      pending.delete(node.basic.node_key)
    }
  }
  return sorted.map(node => {
    const plan = node.schedule
    const members = ownersFrom(node.assignees?.owners ?? []).map(owner => ({ id: owner.id, name: owner.name || byKey.get(owner.id) || owner.id }))
    const dates = { start: asDay(plan?.estimate_start_time), end: asDay(plan?.estimate_finish_time) }
    const points = plan?.points == null || !Number.isFinite(Number(plan.points)) ? null : Number(plan.points)
    const fields = (node.form_items ?? []).filter(field => field.field_key).map(field => {
      const def = metadata?.list?.find(entry => entry.field_key === field.field_key)
      return { ...fieldModel(def ?? field, field.value, Boolean(def)), required: field.is_required }
    })
    return {
      key: node.basic.node_key, name: node.basic.name, status: node.basic.status, owners: members, dates, points,
      delayed: Boolean(plan?.is_delayed), tasks: (node.sub_tasks ?? []).map(task => String(task.sub_task_id)), fields,
      version: version([dates, points, members.map(member => member.id).sort()]),
    }
  })
}

interface CommentRow { comment_id: string; content: string; created_at: string; creator: string; file_url?: string }
function commentPage(target: Target, page: number) {
  return cli<{ comments?: CommentRow[]; pagination?: { total_pages?: number } }>(
    'comment', 'list', ...args(target), '--params', JSON.stringify({ page_num: page }))
}

async function discussion(target: Target, page: number) {
  const data = await commentPage(target, page)
  const authors = (data.comments ?? []).map(comment => comment.creator).filter(id => /^\d+$/.test(id))
  const users = await people(target.project, authors).catch(() => [])
  const names = new Map(users.map(user => [user.id, user.name]))
  const entries: Discussion[] = (data.comments ?? []).map(entry => ({
    id: String(entry.comment_id), author: names.get(entry.creator) ?? entry.creator, at: entry.created_at, body: entry.content || '',
    attachment: Boolean(entry.file_url), version: version(entry.content),
  }))
  return { entries, more: (data.pagination?.total_pages ?? 0) > page }
}

export async function commentFile(iteration: string, item: string, page: number, id: string) {
  if (!/^\d{1,32}$/.test(id) || !Number.isSafeInteger(page) || page < 1 || page > 10000) reject('无效评论。')
  const target = await actionTarget(iteration, item, true)
  const data = await commentPage(target, page)
  const entry = data.comments?.find(row => String(row.comment_id) === id)
  if (!entry?.file_url || entry.file_url.startsWith('-')) reject('未找到此评论的附件。', 404)
  const dir = await mkdtemp(join(tmpdir(), 'kanban-comment-'))
  try {
    const path = join(dir, 'download')
    const file = await cli<{ file_name?: string; name?: string }>('attachment', '+download', entry.file_url, ...args(target), '--output', path)
    return { name: file?.file_name || file?.name || '评论附件-' + id, content: await readFile(path) }
  } finally { await rm(dir, { recursive: true, force: true }) }
}

async function uploadFile(target: Target, file: { name: string; content: string }) {
  if (typeof file.name !== 'string' || !file.name || file.name.length > 255 || /[/\\\r\n\0]/.test(file.name) ||
      file.name === '.' || file.name === '..' || file.name.startsWith('-') || typeof file.content !== 'string') reject('无效附件。')
  const bytes = Buffer.from(file.content, 'base64')
  if (!bytes.length || bytes.length > 8 * 1024 * 1024) reject('请选择 8 MB 以内的非空附件。')
  const dir = await mkdtemp(join(tmpdir(), 'kanban-upload-'))
  try {
    const path = join(dir, file.name)
    await writeFile(path, bytes, { mode: 0o600 })
    const result = await cli<{ file_token?: string }>('attachment', '+upload', path, ...args(target), '--resource-type', '13')
    if (!result.file_token) reject('上传失败，未获得附件标识。', 502)
    return result.file_token
  } finally { await rm(dir, { recursive: true, force: true }) }
}

const operations: Record<string, string> = { create: '创建', modify: '修改', delete: '删除', complete: '完成',
  add: '添加', remove: '移除', terminate: '终止', restore: '恢复', rollback: '回滚' }
const modules: Record<string, string> = { work_item_mod: '工作项', node_mod: '节点', sub_task_mod: '子任务',
  field_mod: '字段', role_and_user_mod: '角色或成员', baseline_mod: '基线' }

async function history(target: Target, cursor: string) {
  const data = await cli<{ op_records?: Entry[]; has_more?: boolean; start_from?: string }>(
    'workitem', 'list-op-records', ...args(target), ...(cursor ? ['--start-from', cursor] : []))
  const records = data.op_records ?? []
  const users = await people(target.project, records.map(row => text(row.operator)).filter(id => /^\d+$/.test(id))).catch(() => [])
  const names = new Map(users.map(owner => [owner.id, owner.name]))
  const entries: Activity[] = records.map(row => {
    const operator = text(row.operator)
    const contents = Array.isArray(row.record_contents) ? row.record_contents : []
    const summary = contents.map((part: Entry) => {
      const key = display(object(part.object).object_value)
      const before = display(part.old) || display(part.delete)
      const after = display(part.new) || display(part.add)
      return [key, [before, after].filter(Boolean).join(' → ')].filter(Boolean).join(' · ')
    }).join('、')
    return {
      at: text(row.operation_time), author: names.get(operator) || operator || '系统',
      title: (operations[text(row.operation_type)] || text(row.operation_type)) + (modules[text(row.op_record_module)] || '工作项'),
      summary,
    }
  })
  return { entries, cursor: data.has_more ? data.start_from ?? '' : '' }
}

async function relationTypes(target: Target): Promise<FieldOption[]> {
  const data = await cli<Page<{ disabled?: boolean; id: string; name: string }>>(
    'relation', 'meta-definitions', '--project-key', target.project, '--work-item-type', target.type)
  return (data.list ?? []).filter(row => !row.disabled && row.id).map(row => ({ id: row.id, name: row.name }))
}

export async function readDetails(iteration: string, item: string, params: URLSearchParams) {
  const target = await actionTarget(iteration, item, true)
  const page = Number(params.get('page') ?? '1')
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) reject('页码无效。')
  const key = params.get('key') ?? ''
  if (key.length > 512 || key.startsWith('-')) reject('查询参数无效。')
  switch (params.get('section')) {
    case 'fields': return loadProperties(target)
    case 'discover': {
      if (!key.trim()) return []
      const data = await cli<Page<Metadata>>('workitem', 'meta-fields', '--project-key', target.project,
        '--work-item-type', target.type, '--field-query', key.trim())
      const keys = (data.list ?? []).map(field => field.field_key).filter(field => field.startsWith('field_') || ordinaryKeys.has(field))
      return keys.length ? (await loadProperties(target, keys)).fields : []
    }
    case 'nodes': return workflow(target)
    case 'people': return key.trim() ? people(target.project, [key.trim()]) : []
    case 'comments': return discussion(target, page)
    case 'history': return history(target, key)
    case 'hours': {
      const data = await cli<string | { list?: Entry[]; records?: Entry[]; work_hour_records?: Entry[]; pagination?: { has_more?: boolean } }>(
        'workhour', 'list-records', ...args(target), '--params', JSON.stringify({ page_num: page }))
      if (typeof data === 'string') return { entries: [], more: false, message: data.includes('not enabled') ? '当前工作项类型未启用工时登记。' : data }
      const entries = data.list ?? data.records ?? data.work_hour_records ?? []
      return { entries: entries.map(entry => Object.values(entry).map(display).filter(Boolean).join(' · ')), more: !!data.pagination?.has_more, message: '' }
    }
    case 'relations': return relationTypes(target)
    case 'related': {
      if (!(await relationTypes(target)).some(row => row.id === key)) reject('请选择当前工作项的关联关系。')
      const data = await cli<Page<{ id: number | string; name: string }>>('relation', 'list', ...args(target),
        '--relation-id', key, '--page-size', '50', '--page-num', String(page))
      return { entries: (data.list ?? []).map(row => ({ id: String(row.id), name: row.name })), more: (data.pagination?.total ?? 0) > page * 50 }
    }
    case 'required': {
      if (!key || !/^[\w -]{1,128}$/.test(key)) reject('请选择有效流程节点。')
      const result = await cli<Entry>('workflow', 'list-state-required', ...args(target), '--state-key', key, '--mode', 'unfinished')
      return Object.values(result).flat().map(display).filter(Boolean)
    }
    default: return reject('不支持的详情类型。')
  }
}

function stringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 100 && value.every(entry => typeof entry === 'string' && !entry.includes('\0'))
}

function validDay(day: string) {
  return typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day
}

async function checkedMembers(project: string, ids: string[]) {
  if (!stringList(ids) || ids.some(id => !/^[\w-]{1,100}$/.test(id))) reject('请选择有效成员。')
  const users = await people(project, ids)
  if (!ids.every(id => users.some(user => user.id === id))) reject('成员已失效，请重新搜索。', 409)
  return [...new Set(ids)]
}

async function encodedField(field: ItemField, values: string[], target: Target) {
  if (!field.editable || !stringList(values)) reject('该字段当前无法编辑。')
  const { type } = field
  const first = values[0] ?? ''
  if (!multi.has(type) && values.length !== 1) reject('请选择一个值。')
  if (field.key === 'name' && !first.trim()) reject('名称不能为空。')
  if (type === 'number' && (!first.trim() || !Number.isFinite(Number(first)))) reject('请输入有效数字。')
  if (type === 'date') {
    if (!validDay(first)) reject('请输入有效日期。')
    return String(Date.parse(first + 'T00:00:00+08:00'))
  }
  if (type === 'bool' && !['true', 'false'].includes(first)) reject('请选择是或否。')
  if (type === 'signal' && !['true', 'false', 'null'].includes(first)) reject('请选择有效信号。')
  if (type === 'link' && first && !/^https?:\/\/\S+$/i.test(first)) reject('请填写 HTTP 或 HTTPS 链接。')
  if (type === 'user' || type === 'multi-user') await checkedMembers(target.project, values)
  if (type.startsWith('workitem_related_')) {
    if (values.some(id => !validId(id) || id === target.id)) reject('请填写有效的关联工作项编号。')
  } else if (field.options.length && !['bool', 'signal'].includes(type) &&
    values.some(value => !field.options.some(option => option.id === value))) reject('字段选项已更新，请重新选择。', 409)
  if (type === 'multi-select') return JSON.stringify(values.map(option_id => ({ option_id })))
  return multi.has(type) ? JSON.stringify(values) : first
}

function sameValues(left: string[], right: string[]) {
  return JSON.stringify([...left].sort()) === JSON.stringify([...right].sort())
}

async function updateField(target: Target, change: Extract<DetailEdit, { type: 'field' }>) {
  if (!/^[\w-]{1,128}$/.test(change.key)) reject('无效字段。')
  const read = async () => {
    if (change.node) {
      if (target.type !== 'story') reject('节点字段需要从所属需求操作。')
      const node = (await workflow(target)).find(entry => entry.key === change.node)
      return node?.fields.find(field => field.key === change.key)
    }
    return (await loadProperties(target, [change.key])).fields.find(field => field.key === change.key)
  }
  const original = await read()
  if (!original || original.version !== change.version) reject('字段已发生变化，请刷新详情后再修改。', 409)
  const encoded = await encodedField(original, change.values, target)
  const fields = JSON.stringify([{ field_key: original.key, field_value: encoded }])
  if (change.node) {
    await cli('workflow', 'update-node', ...args(target), '--node-id', change.node, '--fields', fields)
  } else if (target.type === 'sub_task') {
    const base = forTask(target)
    if (change.key === 'points') {
      if (Number(encoded) < 0) reject('估分不能为负数。')
      const task = await itemDetail(target.id, target.project, ['sub_task_schedule', 'points'])
      const plan = scheduleOf(task.work_item_fields?.find(row => row.key === 'sub_task_schedule')?.value)
      if (version(task.work_item_fields?.find(row => row.key === 'points')?.value) !== change.version) reject('任务估分已变化。', 409)
      const schedule = {
        estimate_start_date: plan.start ? Date.parse(plan.start + 'T00:00:00+08:00') : undefined,
        estimate_end_date: plan.end ? Date.parse(plan.end + 'T23:59:59.999+08:00') : undefined,
        points: Number(encoded),
      }
      await cli('subtask', 'update', ...base, '--schedule', JSON.stringify(schedule))
    } else if (change.key === 'current_status_operator') {
      await cli('subtask', 'update', ...base, '--assignee', encoded)
    } else {
      await cli('subtask', 'update', ...base, '--fields', fields)
    }
  } else {
    await cli('workitem', 'update', ...args(target), '--fields', fields)
  }
  const saved = await read()
  const matches = saved && (original.type === 'number' ? Number(saved.value[0]) === Number(encoded) :
    sameValues(saved.value, change.values.filter(Boolean)))
  if (!matches) reject('写入后回读的「' + original.name + '」与提交值不一致，请刷新核对。', 409)
  return { message: original.name + '已更新。' }
}

export async function editDetails(iteration: string, item: string, change: DetailEdit) {
  const target = await actionTarget(iteration, item)
  const lock = target.type === 'sub_task' ? target.parentId ?? item : item
  return withItemWrite(iteration, lock, async () => {
    if (change.type === 'field') return updateField(target, change)
    if (change.type === 'role') {
      if (target.type === 'sub_task' || !['add', 'remove'].includes(change.operation)) reject('该操作需要从所属需求发起。')
      const read = async () => (await loadProperties(target)).roles.find(role => role.key === change.key)
      const role = await read()
      if (!role) reject('角色已变化，请刷新。', 409)
      const add = change.operation === 'add'
      if (role.members.some(owner => owner.id === change.member) === add) reject('人员已变更，请重新加载。', 409)
      if (add) await checkedMembers(target.project, [change.member])
      await cli('workitem', 'update', ...args(target), '--role-operate', JSON.stringify([
        { op: change.operation, role_key: role.key, user_keys: [change.member] },
      ]))
      if ((await read())?.members.some(owner => owner.id === change.member) !== add) reject('角色回读不一致，请刷新核对。', 409)
      return { message: '角色成员已更新。' }
    }
    if (change.type === 'node-plan' || change.type === 'node-owners') {
      if (target.type !== 'story') reject('请在所属需求中修改节点。')
      const read = async () => (await workflow(target)).find(node => node.key === change.node)
      const node = await read()
      if (!node || node.version !== change.version) reject('节点已变化，请刷新后重试。', 409)
      const base = [...args(target), '--node-id', node.key]
      if (change.type === 'node-owners') {
        const ids = await checkedMembers(target.project, change.owners)
        await cli('workflow', 'update-node', ...base, '--node-owners', JSON.stringify(ids))
        const saved = await read()
        if (!saved || !sameValues(saved.owners.map(owner => owner.id), ids)) reject('节点人员回读不一致。', 409)
      } else {
        if (!validDay(change.start) || !validDay(change.end) || change.start > change.end) reject('节点日期无效。')
        const points = change.points === '' ? node.points : Number(change.points)
        if (points !== null && (!Number.isFinite(points) || points < 0)) reject('请填写有效估分。')
        const [estimate_start_date, estimate_end_date] = scheduleMilliseconds(change)
        await cli('workflow', 'update-node', ...base, '--node-schedule',
          JSON.stringify({ estimate_start_date, estimate_end_date, points: points ?? undefined }))
        const saved = await read()
        if (saved?.dates.start !== change.start || saved?.dates.end !== change.end || (points !== null && saved.points !== points)) {
          reject('节点排期或估分回读不一致，请刷新核对。', 409)
        }
      }
      return { message: '节点已更新。' }
    }
    if (change.type === 'comment') {
      if (typeof change.content !== 'string' || !change.content.trim() || change.content.includes('\0')) reject('请填写评论内容。')
      const notify = await checkedMembers(target.project, change.notify)
      if (change.id) {
        if (!Number.isSafeInteger(change.page) || change.page < 1 || !/^\d{1,32}$/.test(change.id)) reject('评论编号无效。')
        const previous = (await discussion(target, change.page)).entries.find(entry => entry.id === change.id)
        if (!previous || previous.version !== change.version) reject('评论已变化，请刷新后重试。', 409)
      }
      if (change.content.length > 32000) reject('评论过长。')
      const fileToken = change.file ? await uploadFile(target, change.file) : undefined
      await cli('comment', 'add', ...args(target), '--params', JSON.stringify({
        action: change.id ? 'update' : 'create', comment_id: change.id, content: change.content,
        file_token: fileToken,
        notify_user_type: notify.length ? 'user_key' : undefined, notify_user_list: notify.length ? notify : undefined,
      }))
      return { message: change.id ? '评论已更新。' : '评论已发布。' }
    }
    return reject('请选择有效操作。')
  })
}
