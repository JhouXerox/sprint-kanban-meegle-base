import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowRightLeft, Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { fetchWorkItemActions } from '../api'
import type { WorkItem, WorkItemAction, WorkItemActions } from '../model'

type Mode = 'flow' | 'create' | 'delete'

export function WorkItemOperations({ item, iterationId, revision, busy, submit }: {
  item: WorkItem
  iterationId: string
  revision: number
  busy: boolean
  submit: (action: WorkItemAction) => Promise<void>
}) {
  const [loaded, setLoaded] = useState<{ revision: number; retry: number; actions: WorkItemActions }>()
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [mode, setMode] = useState<Mode>()
  const [picked, setPicked] = useState('')
  const actions = loaded?.revision === revision && loaded.retry === retry ? loaded.actions : undefined
  const selectedFlow = actions?.transitions.length === 1 ? actions.transitions[0]
    : picked ? actions?.transitions[Number(picked)] : undefined
  const selectedNode = picked || (actions?.taskNodes.length === 1 ? actions.taskNodes[0].key : '')

  useEffect(() => {
    const controller = new AbortController()
    fetchWorkItemActions(iterationId, item.id, controller.signal).then(result => {
      if (!controller.signal.aborted) {
        setLoaded({ revision, retry, actions: result })
        setLoadError('')
      }
    }).catch((failure: Error) => {
      if (!controller.signal.aborted) setLoadError(failure.message)
    })
    return () => controller.abort()
  }, [item.id, iterationId, revision, retry])

  function open(next?: Mode) {
    setMode(next)
    setPicked('')
    setError('')
  }

  async function execute(action: WorkItemAction) {
    setError('')
    try {
      await submit(action)
      open()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '工作项操作失败。')
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const reason = String(form.get('reason') || '').trim() || undefined
    if (mode === 'create') {
      const name = String(form.get('name') || '').trim()
      if (!name || !selectedNode) { setError('请填写任务名称并选择流程节点。'); return }
      void execute({ kind: 'create-task', name, nodeKey: selectedNode })
    } else if (mode === 'delete') {
      void execute({ kind: 'delete-task', reason })
    } else if (mode === 'flow' && selectedFlow) {
      if (selectedFlow.action === 'change-state') {
        const { transitionId, from, to } = selectedFlow
        void execute({ kind: 'change-state', transitionId, from, to })
        return
      }
      if (selectedFlow.nodeKey && selectedFlow.action === 'rollback' && !reason) {
        setError('请填写节点回滚原因。')
        return
      }
      void execute({ kind: 'transition', action: selectedFlow.action, nodeKey: selectedFlow.nodeKey, reason })
    }
  }

  const transitions = actions?.transitions ?? []
  const taskNodes = actions?.taskNodes ?? []
  const flowLabel = item.kind === '任务' ? transitions[0]?.label : '状态流转'
  return <section className="drawer-operation" aria-label="工作项操作">
    <h3>工作项操作</h3>
    {loadError ? <div className="drawer-operation-status" role="alert">
      <span>{loadError}</span>
      <Button className="btn-secondary" variant="outline" onClick={() => { setLoadError(''); setRetry(value => value + 1) }}>重试</Button>
    </div> : !actions ? <p className="drawer-operation-status" role="status">正在读取飞书项目操作…</p> : <>
      <div className="drawer-operation-actions">
        {transitions.length ? <Button className="btn-secondary" variant="outline" onClick={() => open('flow')} disabled={busy}>
          <ArrowRightLeft size={14} />{flowLabel}
        </Button> : null}
        {taskNodes.length ? <Button className="btn-secondary" variant="outline" onClick={() => open('create')} disabled={busy}>
          <Plus size={14} />新建任务
        </Button> : null}
        {actions.deleteTask ? <Button className="btn-secondary drawer-danger" variant="outline" onClick={() => open('delete')} disabled={busy}>
          <Trash2 size={14} />删除任务
        </Button> : null}
      </div>
      {actions.planNotice ? <div className="drawer-operation-status">
        <span>{actions.planNotice}</span>
        <Button variant="outline" onClick={() => setRetry(value => value + 1)}>重试</Button>
      </div> : null}
      {mode ? <form key={mode} className="drawer-operation-form" onSubmit={onSubmit}>
        {mode === 'flow' ? <>
          {transitions.length > 1 ? <div className="drawer-operation-field">
            <label htmlFor="drawer-flow-choice">流转动作</label>
            <Select value={picked} onValueChange={setPicked} disabled={busy}>
              <SelectTrigger id="drawer-flow-choice" className="select-input"><SelectValue placeholder="请选择流转动作" /></SelectTrigger>
              <SelectContent>{transitions.map((entry, index) =>
                <SelectItem key={entry.label + index} value={String(index)}>{entry.label}</SelectItem>)}</SelectContent>
            </Select>
          </div> : <p>{selectedFlow?.label}</p>}
          {selectedFlow?.action === 'rollback' && selectedFlow.nodeKey ?
            <label className="drawer-operation-field">回滚原因<Input className="select-input" name="reason" required disabled={busy} /></label> : null}
        </> : mode === 'create' ? <>
          <label className="drawer-operation-field">任务名称<Input className="select-input" name="name" required disabled={busy} /></label>
          <div className="drawer-operation-field"><label htmlFor="drawer-task-node">流程节点</label>
            <Select value={selectedNode} onValueChange={setPicked} disabled={busy}>
              <SelectTrigger id="drawer-task-node" className="select-input"><SelectValue placeholder="请选择流程节点" /></SelectTrigger>
              <SelectContent>{taskNodes.map(node => <SelectItem key={node.key} value={node.key}>{node.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </> : <>
          <p className="drawer-delete-prompt">确认从飞书项目删除「{item.title}」？</p>
          <label className="drawer-operation-field">删除原因（选填）<Input className="select-input" name="reason" disabled={busy} /></label>
        </>}
        <div className="drawer-operation-actions">
          <Button type="button" className="btn-secondary" variant="outline" disabled={busy} onClick={() => open()}>取消</Button>
          <Button type="submit" className={mode === 'delete' ? 'btn-primary drawer-delete-submit' : 'btn-primary'}
            disabled={busy || (mode === 'create' && !selectedNode) || (mode === 'flow' && !selectedFlow)}>
            {busy ? '正在提交…' : mode === 'delete' ? '确认删除' : mode === 'create' ? '创建任务' : '确认流转'}
          </Button>
        </div>
      </form> : null}
      {error ? <p className="drawer-action-error" role="alert">{error}</p> : null}
      {!transitions.length && !taskNodes.length && !actions.deleteTask && !actions.planNotice ?
        <p className="drawer-operation-status">当前没有可用的看板操作。</p> : null}
    </>}
  </section>
}
