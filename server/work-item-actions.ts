import { setTimeout as delay } from 'node:timers/promises'
import type { WorkItemAction, WorkItemActions } from '../src/model.ts'
import { cli, MeegleError } from './cli.ts'
import { actionTarget, readWorkflow, withItemWrite } from './meegle.ts'
import type { WorkflowNode } from './meegle.ts'

interface PlanRow {
  meta: { uuid: string; parent_uuid?: string; type: string }
  base?: { name?: string }
}

interface PlanPage {
  instance_row_details?: PlanRow[] | null
  draft_row_details?: PlanRow[] | null
  pagination: { has_more: boolean }
}

interface OperationResult {
  operation_id?: string
  change_uuids?: string[]
}

interface PlanScope {
  project: string
  parentId: string
}

function scopeArgs(scope: PlanScope) {
  return ['--project-key', scope.project, '--work-item-id', scope.parentId]
}

async function rows(scope: PlanScope, mode: 'instance' | 'draft') {
  const collected: PlanRow[] = []
  for (let page = 1; ; page++) {
    const response = await cli<PlanPage>('wbs', 'list-' + mode + '-rows', ...scopeArgs(scope), '--params',
      JSON.stringify({ page_no: page, page_size: 50, row_field_list: ['meta.*', 'base.name'] }))
    const batch = mode === 'instance' ? response.instance_row_details : response.draft_row_details
    if (!response.pagination || !Object.hasOwn(response, mode + '_row_details')) {
      throw new MeegleError('飞书项目返回的计划表缺少行数据。')
    }
    collected.push(...(batch ?? []))
    if (!response.pagination.has_more) return collected
    if (!batch?.length) throw new MeegleError('飞书项目计划表分页结果不完整。')
  }
}

function missingDraft(error: unknown) {
  return error instanceof MeegleError && /ErrDraftNotFound|Draft Not Fount|No WBS draft/i.test(error.message)
}

async function waitForResult<T>(
  scope: PlanScope,
  type: 'create' | 'edit' | 'publish',
  operation: OperationResult | null,
  check: (completed: boolean) => Promise<T | undefined>,
): Promise<T> {
  for (let attempt = 0; attempt < 10; attempt++) {
    let completed = !operation?.operation_id
    if (operation?.operation_id) {
      const progress = await cli<{ status?: string; operation_status?: string; error_message?: string }>(
        'wbs', 'get-draft-progress', ...scopeArgs(scope), '--op-type', type, '--operation-id', operation.operation_id)
      const status = progress.status || progress.operation_status || ''
      if (/^(failed|failure|error|canceled)$/i.test(status)) {
        throw new MeegleError(progress.error_message || '飞书项目计划表操作失败。')
      }
      completed = /^(success|succeeded|finished|completed)$/i.test(status)
    }
    const result = await check(completed)
    if (result !== undefined) return result
    await delay(700)
  }
  throw new MeegleError('计划表操作已提交，暂未确认结果。请刷新飞书项目后再操作。', 409)
}

async function draftRows(scope: PlanScope) {
  try {
    return await rows(scope, 'draft')
  } catch (error) {
    if (!missingDraft(error)) throw error
    const operation = await cli<OperationResult>('wbs', 'create-draft', ...scopeArgs(scope))
    return waitForResult(scope, 'create', operation, async () => {
      try {
        return await rows(scope, 'draft')
      } catch (readError) {
        if (!missingDraft(readError)) throw readError
        return undefined
      }
    })
  }
}

function subtaskRow(list: PlanRow[], id: string, node: WorkflowNode) {
  return list.find(row => row.meta.type === 'sub_task' && row.meta.uuid === 'sub_task_' + id &&
    row.meta.parent_uuid === node.basic.node_uuid)
}

function subtaskIn(nodes: WorkflowNode[], id: string) {
  for (const node of nodes) {
    const task = node.sub_tasks?.find(candidate => String(candidate.sub_task_id) === id)
    if (task) return { node, task }
  }
  return undefined
}

type ActionTarget = Awaited<ReturnType<typeof actionTarget>>

async function issueActions(project: string, itemId: string): Promise<WorkItemActions> {
  const people = await cli<Array<{ user_key: string }>>('user', 'search', '--project-key', project,
    '--user-keys', '["current_login_user()"]')
  if (!people[0]?.user_key) throw new MeegleError('无法核对当前飞书用户。')
  const data = await cli<{
    state_key: string; state_name: string
    transition?: Array<{ id: string | number; state_key: string; state_name: string }>
  }>('workflow', 'list-state-transitions', '--project-key', project, '--work-item-id', itemId,
    '--work-item-type', 'issue', '--user-key', people[0].user_key)
  return {
    taskNodes: [], deleteTask: false,
    transitions: (data.transition ?? []).map(entry => ({
      action: 'change-state', transitionId: String(entry.id), from: data.state_key, to: entry.state_key,
      label: data.state_name + ' → ' + entry.state_name,
    })),
  }
}

async function context(target: Exclude<ActionTarget, { type: 'issue' }>) {
  const scope = { project: target.project, parentId: target.parentId ?? target.id }
  const nodes = target.type === 'story' && target.mode !== '节点流' ? []
    : await readWorkflow(scope.project, scope.parentId)
  const found = target.type === 'sub_task' ? subtaskIn(nodes, target.id) : undefined
  if (target.type === 'sub_task' && !found) throw new MeegleError('该任务已移出所属需求。请刷新看板。', 409)
  return { scope, nodes, found }
}

export async function readWorkItemActions(iterationId: string, itemId: string): Promise<WorkItemActions> {
  const target = await actionTarget(iterationId, itemId)
  if (target.type === 'issue') return issueActions(target.project, itemId)
  const { scope, nodes, found } = await context(target)
  const transitions: WorkItemActions['transitions'] = found
    ? [{ action: found.task.is_finished ? 'rollback' : 'confirm', label: found.task.is_finished ? '重新打开任务' : '完成任务' }]
    : nodes.filter(node => node.basic.status === 'doing' || node.basic.status === 'finished')
      .map(({ basic }) => ({
        action: basic.status === 'doing' ? 'confirm' : 'rollback',
        nodeKey: basic.node_key,
        label: (basic.status === 'doing' ? '完成节点 · ' : '回滚节点 · ') + basic.name,
      }))
  const actions: WorkItemActions = { transitions, taskNodes: [], deleteTask: false }
  if (!nodes.length) return actions
  try {
    const published = await rows(scope, 'instance')
    if (found) actions.deleteTask = Boolean(subtaskRow(published, itemId, found.node))
    else {
      const nodeIds = new Set(published.filter(row => row.meta.type === 'node').map(row => row.meta.uuid))
      actions.taskNodes = nodes.filter(node => node.basic.node_uuid && nodeIds.has(node.basic.node_uuid))
        .map(node => ({ key: node.basic.node_key, name: node.basic.name }))
    }
  } catch (error) {
    if (!(error instanceof MeegleError)) throw error
    actions.planNotice = '计划表读取失败。请刷新操作，或在飞书项目中管理任务。'
  }
  return actions
}

function edit(scope: PlanScope, operation: object) {
  return cli<OperationResult>('wbs', 'edit-draft', ...scopeArgs(scope), '--operation', JSON.stringify(operation))
}

function publishRow(scope: PlanScope, uuid: string) {
  if (!/^sub_task_\d+$/.test(uuid)) throw new MeegleError('计划表返回的任务标识无效。', 409)
  return cli<OperationResult>('wbs', 'publish-draft', ...scopeArgs(scope), '--uuid-strings-list', JSON.stringify([uuid]))
}

async function createTask(scope: PlanScope, node: WorkflowNode, name: string) {
  const published = await rows(scope, 'instance')
  const parent = published.find(row => row.meta.type === 'node' && row.meta.uuid === node.basic.node_uuid)
  if (!parent) throw new MeegleError('计划表找不到该流程节点。', 409)
  const parentUuid = parent.meta.uuid
  const before = await draftRows(scope)
  if (!before.some(row => row.meta.uuid === parentUuid && row.meta.type === 'node')) {
    throw new MeegleError('该节点不在计划表草稿中。请在飞书项目中核对。', 409)
  }
  const seen = new Set(before.map(row => row.meta.uuid))
  const operation = await edit(scope, { operation_type: 'AddTaskRows', operation_value: {
    add_task_rows: { parent_uuid: parentUuid, pre_uuid: '', items: [{ name }] },
  } })
  const changed = new Set((operation?.change_uuids ?? []).filter(uuid => /^sub_task_\d+$/.test(uuid)))
  const created = await waitForResult(scope, 'edit', operation, async () => {
    const candidates = (await rows(scope, 'draft')).filter(row => row.meta.type === 'sub_task' &&
      row.meta.parent_uuid === parentUuid && row.base?.name === name && !seen.has(row.meta.uuid) &&
      (!changed.size || changed.has(row.meta.uuid)))
    if (candidates.length > 1) throw new MeegleError('草稿出现多条匹配任务。请在飞书项目中核对后发布。', 409)
    return candidates[0]?.meta.uuid
  })
  const publication = await publishRow(scope, created)
  await waitForResult(scope, 'publish', publication, async () => {
    const task = subtaskIn(await readWorkflow(scope.project, scope.parentId), created.slice('sub_task_'.length))
    return task?.node.basic.node_key === node.basic.node_key ? true : undefined
  })
}

async function deleteTask(scope: PlanScope, node: WorkflowNode, itemId: string, reason?: string) {
  const live = subtaskRow(await rows(scope, 'instance'), itemId, node)
  if (!live) throw new MeegleError('该任务没有匹配的计划表行。请在飞书项目中删除。', 409)
  const draft = subtaskRow(await draftRows(scope), itemId, node)
  if (!draft || draft.meta.uuid !== live.meta.uuid) {
    throw new MeegleError('任务在计划表草稿中已变化。请在飞书项目中核对。', 409)
  }
  const operation = await edit(scope, { operation_type: 'DeleteRows', operation_value: {
    delete_rows: { uuids: [draft.meta.uuid], delete_action_type: 'delete', ...(reason ? { reason } : {}) },
  } })
  await waitForResult(scope, 'edit', operation, async completed =>
    completed || !subtaskRow(await rows(scope, 'draft'), itemId, node) ? true : undefined)
  const publication = await publishRow(scope, draft.meta.uuid)
  await waitForResult(scope, 'publish', publication, async () =>
    subtaskIn(await readWorkflow(scope.project, scope.parentId), itemId) ? undefined : true)
}

export async function performWorkItemAction(iterationId: string, itemId: string, action: WorkItemAction) {
  const target = await actionTarget(iterationId, itemId)
  const lockId = target.type === 'issue' ? target.id : target.parentId ?? target.id
  return withItemWrite(iterationId, lockId, async () => {
    if (target.type === 'issue') {
      if (action.kind !== 'change-state') throw new MeegleError('请选择缺陷状态。', 400)
      const allowed = await issueActions(target.project, itemId)
      const next = allowed.transitions.find(entry => entry.action === 'change-state' &&
        entry.transitionId === action.transitionId && entry.from === action.from && entry.to === action.to)
      if (!next) throw new MeegleError('缺陷状态已变化。请刷新后重新选择。', 409)
      const args = ['--project-key', target.project, '--work-item-id', itemId]
      await cli('workflow', 'transition-state', ...args, '--transition-id', action.transitionId)
      const result = await cli<{ work_item_attribute?: { work_item_status?: { key: string } } }>('workitem', 'get', ...args)
      if (result.work_item_attribute?.work_item_status?.key !== action.to) {
        throw new MeegleError('飞书项目尚未确认缺陷状态。请刷新后核对。', 409)
      }
      return { message: '缺陷已流转，' + next.label }
    }
    if (action.kind === 'change-state') throw new MeegleError('请选择状态流缺陷。', 400)
    const { scope, nodes, found } = await context(target)
    if (action.kind === 'create-task') {
      const node = nodes.find(entry => entry.basic.node_key === action.nodeKey)
      if (target.type !== 'story' || !node) throw new MeegleError('请选择需求下的流程节点。', 400)
      await createTask(scope, node, action.name)
      return { message: '任务已创建。' }
    }
    if (action.kind === 'delete-task') {
      if (!found) throw new MeegleError('请选择要删除的任务。', 400)
      await deleteTask(scope, found.node, itemId, action.reason)
      return { message: '任务已删除。' }
    }
    const isComplete = action.action === 'confirm'
    if (found) {
      if (Boolean(found.task.is_finished) === isComplete) throw new MeegleError('任务状态已变化。请刷新操作。', 409)
      await cli('subtask', 'update', ...scopeArgs(scope), '--node-id', found.node.basic.node_key,
        '--task-id', itemId, '--action', action.action)
      const task = subtaskIn(await readWorkflow(scope.project, scope.parentId), itemId)?.task
      if (!task || Boolean(task.is_finished) !== isComplete) {
        throw new MeegleError('飞书项目未确认任务状态。请刷新后核对。', 409)
      }
      return { message: isComplete ? '任务已完成。' : '任务已重新打开。' }
    }
    const node = nodes.find(entry => entry.basic.node_key === action.nodeKey)
    if (!isComplete && !action.reason) throw new MeegleError('请填写节点回滚原因。', 400)
    if (!node || node.basic.status !== (isComplete ? 'doing' : 'finished')) {
      throw new MeegleError('节点状态已变化。请刷新后选择流转动作。', 409)
    }
    await cli('workflow', 'transition', ...scopeArgs(scope), '--node-id', node.basic.node_key,
      '--action', action.action, ...(action.reason ? ['--rollback-reason', action.reason] : []))
    const current = (await readWorkflow(scope.project, scope.parentId)).find(entry => entry.basic.node_key === node.basic.node_key)
    if (!current || (current.basic.status === 'finished') !== isComplete) {
      throw new MeegleError('飞书项目未确认节点流转。请刷新后核对。', 409)
    }
    return { message: isComplete ? '节点已完成。' : '节点已回滚。' }
  })
}
