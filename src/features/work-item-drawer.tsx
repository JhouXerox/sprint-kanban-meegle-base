import { useState } from 'react'
import type { FormEvent } from 'react'
import {
  AlignLeft, CalendarDays, ChevronLeft, ChevronRight, ClipboardList, Clock3, Copy, ExternalLink,
  GitBranch, History as HistoryIcon, ListTodo, MessageSquare, Network, RefreshCw, Users, X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { getRisks, hasDates, needsSchedule, sameSchedule, shortDate } from '../model'
import type { RequiredSchedule, WorkItem, WorkItemAction } from '../model'
import type { DetailEdit } from '../item-detail'
import { Comments, History, Hours, Links } from './detail-activity'
import { FieldRow, Members, NodeCard, Properties } from './detail-editors'
import { useSection } from './use-section'
import { WorkItemOperations } from './work-item-actions'
import { People } from './views'
import { StageBadge, UnscheduledBadge } from './work-status'
import { completion, dayDiff } from './iteration-scope'
import './work-item-drawer.css'

interface Props {
  item: WorkItem
  all: WorkItem[]
  today: string
  busy: boolean
  iterationId: string
  revision: number
  draft: boolean
  close: () => void
  apply: (item: WorkItem, dates: RequiredSchedule) => void
  saveDates: (dates: RequiredSchedule) => Promise<void>
  jump: () => void
  openTask: (id: string) => void
  submit: (action: WorkItemAction) => Promise<void>
  edit: (change: DetailEdit) => Promise<void>
}

const tabs = [
  { id: 'summary', name: '概览', icon: ClipboardList },
  { id: 'fields', name: '字段', icon: ListTodo },
  { id: 'members', name: '角色', icon: Users },
  { id: 'nodes', name: '流程', icon: GitBranch },
  { id: 'comments', name: '评论', icon: MessageSquare },
  { id: 'history', name: '动态', icon: HistoryIcon },
  { id: 'links', name: '关联', icon: Network },
  { id: 'hours', name: '工时', icon: Clock3 },
] as const

function ScheduleEditor({ item, draft, apply, saveDates, busy }: Pick<Props, 'item' | 'draft' | 'apply' | 'saveDates' | 'busy'>) {
  const [start, setStart] = useState(item.schedule.start ?? '')
  const [end, setEnd] = useState(item.schedule.end ?? '')
  const [error, setError] = useState('')
  const invalid = !start || !end || start > end
  const unchanged = sameSchedule({ start, end }, item.schedule)
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (invalid || busy) return
    setError('')
    try { await saveDates({ start, end }) } catch (failure) { setError((failure as Error).message) }
  }
  return <form className="wi-plan" onSubmit={submit} onChange={() => setError('')}>
    <div className="wi-between"><h3><CalendarDays size={15} />计划排期</h3>
      {invalid ? <small>日期未填完整</small> : <span>{draft ? '待写回 · ' : ''}{dayDiff(end, start) + 1} 天</span>}</div>
    <div className="wi-dates">
      <label>计划开始日<Input type="date" name="start" value={start} required disabled={busy} onChange={event => setStart(event.target.value)} /></label>
      <label>计划结束日<Input type="date" name="end" value={end} required disabled={busy} onChange={event => setEnd(event.target.value)} /></label>
    </div>
    {start && end && start > end ? <span className="wi-alert">结束日必须在开始日当天或之后。</span> : null}
    {error ? <p className="wi-alert" role="alert">{error}</p> : null}
    <div className="wi-save">
      <Button type="button" variant="outline" onClick={() => apply(item, { start, end })} disabled={busy || invalid || unchanged}>应用到看板</Button>
      <Button type="submit" className="btn-primary" disabled={busy || invalid || (unchanged && !draft)}>写回此项排期</Button>
    </div>
  </form>
}

function TaskList({ tasks, open }: { tasks: WorkItem[]; open: (id: string) => void }) {
  if (!tasks.length) return null
  const { done, count } = completion(tasks)
  return <div className="wi-tasks">
    <h3><ListTodo size={16} />子任务<span>{count ? done + ' / ' + count + ' 已完成' : tasks.length + ' 项已终止'}</span></h3>
    {tasks.map(task => <button className="wi-linked" key={task.id} type="button" onClick={() => open(task.id)}>
      <span>{task.title}<small><People item={task} />
        {hasDates(task.schedule) ? ' · ' + shortDate(task.schedule.start) + ' – ' + shortDate(task.schedule.end) : null}
        {task.estimate ? ' · ' + task.estimate.points + ' 点' : ''}</small></span>
      <span className="wi-task-status"><StageBadge stage={task.stage} />{needsSchedule(task) ? <UnscheduledBadge /> : null}</span>
      <ChevronRight size={15} />
    </button>)}
  </div>
}

export function WorkItemDrawer({ item, all, today, busy, iterationId, revision, draft, close, apply, saveDates, jump, openTask, submit, edit }: Props) {
  const [tab, setTab] = useState<typeof tabs[number]['id']>('summary')
  const [reload, setReload] = useState(0)
  const [copied, setCopied] = useState('')
  const [commentVersion, setCommentVersion] = useState(0)
  const parent = all.find(candidate => candidate.id === item.parentId)
  const children = all.filter(child => child.parentId === item.id)
  const target = { iteration: iterationId, item: item.id }
  const version = revision + reload
  const fields = useSection(target, 'fields', version, '', 1, tab === 'summary' || tab === 'fields' || tab === 'members')
  const nodes = useSection(target, 'nodes', version, '', 1, tab === 'nodes')
  const risks = getRisks(item, today).filter(risk => risk !== '排期不完整')
  const save = async (operation: DetailEdit) => {
    await edit(operation)
    if (operation.type === 'comment') setCommentVersion(current => current + 1)
  }
  const editor = { target, busy, save }
  const primary = item.kind === '任务' ? ['current_status_operator', 'points', 'note'] : ['priority', 'description']
  const selectable = tabs.filter(entry => !(entry.id === 'nodes' && item.kind !== '需求') &&
    !(entry.id === 'members' && item.kind === '任务'))
  async function copyId() {
    try {
      await navigator.clipboard.writeText(item.id)
      setCopied('已复制编号')
    } catch { setCopied('编号 ' + item.id) }
  }
  return <Dialog open onOpenChange={value => { if (!value) close() }}>
    <DialogContent placement="right" className="drawer-panel wi-drawer" showCloseButton={false}>
      <header className="wi-header">
        <div className="wi-between">
          <DialogDescription className="wi-identity">{item.kind} <span>#{item.id}</span></DialogDescription>
          <div className="wi-inline">
            {copied ? <small role="status">{copied}</small> : null}
            <button type="button" className="wi-icon" title="复制编号" aria-label="复制编号" onClick={() => void copyId()}><Copy /></button>
            <button type="button" className="wi-icon" title="刷新详情" aria-label="刷新详情" disabled={busy} onClick={() => setReload(current => current + 1)}><RefreshCw /></button>
            <button type="button" className="wi-icon drawer-close" aria-label="关闭详情" onClick={close}><X /></button>
          </div>
        </div>
        {parent ? <button type="button" className="wi-parent" onClick={() => openTask(parent.id)}><ChevronLeft size={14} /><span>{parent.title}</span></button> : null}
        <DialogTitle className="drawer-title">{item.title}</DialogTitle>
        <div className="wi-state"><StageBadge stage={item.stage} label={parent?.stage === '已终止' ? '所属需求已终止' : undefined} />
          {needsSchedule(item) ? <UnscheduledBadge /> : null}
          {item.priority ? <span>{item.priority}</span> : null}<People item={item} />
          {item.estimate ? <span>{item.estimate.points} 点</span> : null}
          {risks.length ? <span className="wi-risk">{risks.join(' · ')}</span> : null}</div>
        <div role="group" className="wi-tabs" aria-label="工作项详情视图">{selectable.map(({ id, icon: Icon, name }) =>
          <button type="button" key={id} onClick={() => setTab(id)} aria-pressed={tab === id}><Icon size={14} />{name}</button>)}</div>
      </header>
      <div className="drawer-body wi-body" key={tab}>
        {tab === 'summary' ? <>
          <WorkItemOperations item={item} iterationId={iterationId} revision={version} busy={busy} submit={submit} />
          {item.editable ? <ScheduleEditor key={item.id + item.schedule.start + item.schedule.end} item={item}
            draft={draft} apply={apply} saveDates={saveDates} busy={busy} /> : null}
          <section className="wi-section">
            <div className="wi-between"><h3>工作项信息</h3><button className="wi-text" onClick={() => setTab('fields')}>更多字段<ChevronRight size={14} /></button></div>
            <div className="wi-list">
              <div className="wi-meta"><span>飞书状态</span><strong>{item.status || '—'}</strong></div>
              <div className="wi-meta"><span>流程节点</span><strong>{item.nodes.join('、') || '—'}</strong></div>
              {item.kind === '需求' ? <div className="wi-meta"><span>责任人</span><strong><People item={item} /></strong></div> : null}
              {fields.feedback}
              {fields.data?.fields.filter(field => primary.includes(field.key)).map(field =>
                <FieldRow key={field.key + field.version} {...editor} field={field} />)}
            </div>
          </section>
          {item.kind === '需求' ? <section className="wi-section">
            <div className="wi-between"><h3>协作成员</h3><button className="wi-text" onClick={() => setTab('members')}>管理角色<ChevronRight size={14} /></button></div>
            <div className="wi-list">{['backend', 'testing'].map(role => <div className="wi-meta" key={role}>
              <span>{role === 'backend' ? '后端人员' : '测试人员'}</span>
              <strong>{item.requirementRoles?.[role === 'backend' ? 'backend' : 'testing'].map(person => person.name).join('、') || '未分配'}</strong>
            </div>)}</div>
          </section> : null}
          <TaskList tasks={children} open={openTask} />
        </> : null}
        {tab === 'fields' ? fields.feedback ?? <Properties {...editor} fields={fields.data?.fields ?? []} /> : null}
        {tab === 'members' ? fields.feedback ?? <Members {...editor} roles={fields.data?.roles ?? []} /> : null}
        {tab === 'nodes' ? nodes.feedback ?? <div className="wi-section">
          {nodes.data?.map(node => <NodeCard {...editor} node={node} key={node.key + node.version}
            transition={(action, reason) => submit({ kind: 'transition', action, nodeKey: node.key, reason })}
            tasks={<TaskList tasks={children.filter(task => node.tasks.includes(task.id))} open={openTask} />} />)}
          {!nodes.data?.length ? <p className="wi-empty">没有可显示的流程节点</p> : null}
        </div> : null}
        {tab === 'comments' ? <Comments {...editor} revision={version + commentVersion} /> : null}
        {tab === 'history' ? <History target={target} revision={version + commentVersion} /> : null}
        {tab === 'links' ? <Links target={target} revision={version} all={all} open={openTask} /> : null}
        {tab === 'hours' ? <Hours target={target} revision={version} /> : null}
      </div>
      <footer className="drawer-footer wi-footer">
        <Button variant="outline" className="btn-secondary" onClick={jump}><AlignLeft />在甘特图中查看</Button>
        <a className="wi-text" href={item.url} target="_blank" rel="noreferrer">{parent ? '所属需求原文' : '工作项原文'}<ExternalLink size={13} /></a>
      </footer>
    </DialogContent>
  </Dialog>
}
