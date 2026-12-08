import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { AlignLeft, ArrowLeft, ArrowRight, CircleAlert, Columns3, ExternalLink, List, RefreshCw, Search, TriangleAlert, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { fetchBoard, fetchIterations, saveSchedules, submitWorkItemAction } from './api'
import { Gantt } from './features/gantt'
import { IterationProgress, Kanban, People, RiskQueue } from './features/views'
import { WorkItemOperations } from './features/work-item-actions'
import { dayAtShanghai, getRisks, sameSchedule, shortDate } from './model'
import type { Board, Iteration, Kind, RequiredSchedule, ScheduleChange, WorkItem, WorkItemAction } from './model'
import './App.css'

const views = [
  { id: 'board', title: '站会看板', description: '按阶段查看工作项，找到今天要跟进的卡片。', icon: Columns3 },
  { id: 'progress', title: '迭代跟踪', description: '查看当前迭代的工作项和完成情况。', icon: List },
  { id: 'risk', title: '风险队列', description: '查找阻塞、逾期和缺少排期的工作项。', icon: CircleAlert },
  { id: 'gantt', title: '迭代甘特图', description: '展开需求查看所属任务、责任人和计划排期。', icon: AlignLeft },
] as const

type ViewId = typeof views[number]['id']
type Filter = Kind | '全部'
const filters: Filter[] = ['全部', '需求', '任务', '缺陷']
const dateTime = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })

function initialView() {
  const id = new URLSearchParams(window.location.search).get('view')
  return views.find(view => view.id === id)?.id ?? 'board'
}

function updateUrl(key: string, value: string) {
  const url = new URL(window.location.href)
  url.searchParams.set(key, value)
  window.history.replaceState(null, '', url)
}

function Drawer({ code, title, children, footer, close }: {
  code: string; title: string; children: ReactNode; footer?: ReactNode; close: () => void
}) {
  return <Dialog open onOpenChange={open => { if (!open) close() }}>
    <DialogContent className="drawer-panel top-0 right-0 left-auto translate-x-0 translate-y-0" showCloseButton={false}>
      <div className="drawer-header">
        <DialogDescription className="drawer-code">{code}</DialogDescription>
        <button className="drawer-close" type="button" aria-label="关闭详情" onClick={close}><X size={14} /></button>
      </div>
      <div className="drawer-body">
        <DialogTitle className="drawer-title">{title}</DialogTitle>
        {children}
      </div>
      <div className="drawer-footer">
        {footer ?? <span />}
        <Button className="btn-primary" onClick={close}>关闭</Button>
      </div>
    </DialogContent>
  </Dialog>
}

function Detail({ item, parent, tasks, today, busy, iterationId, revision, close, apply, jump, openTask, submit }: {
  item: WorkItem; parent?: WorkItem; tasks: WorkItem[]; today: string; busy: boolean
  iterationId: string; revision: number
  close: () => void; apply: (item: WorkItem, after: RequiredSchedule) => void
  jump: () => void; openTask: (id: string) => void; submit: (action: WorkItemAction) => Promise<void>
}) {
  const [dateError, setDateError] = useState('')
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const start = String(form.get('start') || '')
    const end = String(form.get('end') || '')
    if (!start || !end || start > end) {
      setDateError('计划结束日必须在开始日当日或之后。')
      return
    }
    apply(item, { start, end })
    close()
  }
  const risks = getRisks(item, today)
  return <Drawer code={item.kind + ' · #' + item.id} title={item.title} close={close}
    footer={<Button className="btn-secondary" variant="outline" onClick={jump}>在甘特图中查看</Button>}>
    {item.kind !== '缺陷' ? <WorkItemOperations item={item} iterationId={iterationId}
      revision={revision} busy={busy} submit={submit} /> : null}
    <dl className="drawer-grid">
      <dt className="drawer-label">责任人</dt><dd className="drawer-val"><People item={item} /></dd>
      <dt className="drawer-label">看板阶段</dt><dd className="drawer-val">{item.stage}</dd>
      <dt className="drawer-label">飞书状态</dt><dd className="drawer-val">{item.status || '—'}</dd>
      <dt className="drawer-label">流程节点</dt><dd className="drawer-val">{item.nodes.join('、') || '—'}</dd>
      {parent ? <><dt className="drawer-label">所属需求</dt><dd className="drawer-val">
        <button type="button" className="source-link" onClick={() => openTask(parent.id)}>{parent.title}</button>
      </dd></> : null}
      <dt className="drawer-label">计划日期</dt><dd className="drawer-val">{item.schedule.start || '—'} 至 {item.schedule.end || '—'}</dd>
      <dt className="drawer-label">风险</dt><dd className="drawer-val">{risks.join('、') || '—'}</dd>
    </dl>
    {tasks.length ? <div className="drawer-child-list">
      <h3>任务 · {tasks.length} 项</h3>
      {tasks.map(task => <button key={task.id} type="button" onClick={() => openTask(task.id)}>
        <span>{task.title}</span><span className="drawer-label">{task.status}</span>
      </button>)}
    </div> : null}
    {item.editable ? <form className="detail-form" onSubmit={save} onChange={() => setDateError('')}>
      <label>计划开始日<Input className="select-input" aria-label="计划开始日" name="start" type="date" required defaultValue={item.schedule.start ?? ''} /></label>
      <label>计划结束日<Input className="select-input" aria-label="计划结束日" name="end" type="date" required defaultValue={item.schedule.end ?? ''} /></label>
      {dateError ? <p className="form-message" role="alert">{dateError}</p> : null}
      <Button className="btn-primary" type="submit" disabled={busy}>应用到看板</Button>
    </form> : null}
    <a className="source-link" href={item.url} target="_blank" rel="noreferrer">
      {item.kind === '任务' ? '在飞书项目打开所属需求' : '在飞书项目打开工作项'}<ExternalLink size={14} />
    </a>
  </Drawer>
}

function App() {
  const [viewId, setViewId] = useState<ViewId>(initialView)
  const [iterations, setIterations] = useState<Iteration[]>([])
  const [listError, setListError] = useState('')
  const [listPending, setListPending] = useState(true)
  const [listRefresh, setListRefresh] = useState(0)
  const [iterationId, setIterationId] = useState('')
  const [snapshot, setSnapshot] = useState<Board | null>(null)
  const [boardPending, setBoardPending] = useState(false)
  const [boardError, setBoardError] = useState('')
  const [boardRefresh, setBoardRefresh] = useState(0)
  const [kind, setKind] = useState<Filter>('全部')
  const [owner, setOwner] = useState('all')
  const [search, setSearch] = useState('')
  const [detailId, setDetailId] = useState<string>()
  const [showDataSpec, setShowDataSpec] = useState(false)
  const [ganttFocus, setGanttFocus] = useState<{ id: string; sequence: number }>()
  const [drafts, setDrafts] = useState<Record<string, ScheduleChange>>({})
  const [feedback, setFeedback] = useState('')
  const [syncErrors, setSyncErrors] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const writing = useRef(false)
  const selectedView = views.find(view => view.id === viewId) ?? views[0]

  useEffect(() => {
    const controller = new AbortController()
    fetchIterations(controller.signal).then(data => {
      setIterations(data)
      const fromUrl = new URLSearchParams(window.location.search).get('iteration')
      const chosen = data.find(item => item.id === fromUrl) ?? data[0]
      if (chosen) {
        setIterationId(chosen.id)
        setBoardPending(true)
      }
    }).catch((error: Error) => {
      if (!controller.signal.aborted) setListError(error.message)
    }).finally(() => {
      if (!controller.signal.aborted) setListPending(false)
    })
    return () => controller.abort()
  }, [listRefresh])

  useEffect(() => {
    if (!iterationId) return
    const controller = new AbortController()
    fetchBoard(iterationId, controller.signal, boardRefresh > 0).then(data => {
      if (!controller.signal.aborted) setSnapshot(data)
    }).catch((error: Error) => {
      if (!controller.signal.aborted) setBoardError(error.message)
    }).finally(() => {
      if (!controller.signal.aborted) setBoardPending(false)
    })
    return () => controller.abort()
  }, [iterationId, boardRefresh])

  useEffect(() => {
    if (!feedback) return
    const timeout = window.setTimeout(() => setFeedback(''), 2400)
    return () => window.clearTimeout(timeout)
  }, [feedback])

  const board = snapshot?.iteration.id === iterationId ? snapshot : null
  const draftKey = (id: string) => iterationId + ':' + id
  const activeDrafts = Object.values(drafts).filter(change => change.iterationId === iterationId)
  const draftIds = new Set(activeDrafts.map(change => change.itemId))
  const originalItems = board?.items ?? []
  const all = originalItems.map(item => {
    const draft = drafts[draftKey(item.id)]
    return draft ? { ...item, schedule: draft.after } : item
  })
  const people = [...new Map(all.flatMap(item => item.owners).map(person => [person.id, person])).values()]
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  const query = search.trim().toLowerCase()
  const visible = all.filter(item => (kind === '全部' || item.kind === kind) &&
    (owner === 'all' || (owner === 'unassigned' ? item.owners.length === 0 : item.owners.some(person => person.id === owner))) &&
    (!query || item.title.toLowerCase().includes(query) || item.id.includes(query)))
  const detail = all.find(item => item.id === detailId)
  const today = board ? dayAtShanghai(new Date(board.capturedAt)) : ''
  const riskCount = visible.filter(item => getRisks(item, today).length).length

  function chooseView(id: ViewId) {
    setViewId(id)
    setGanttFocus(undefined)
    updateUrl('view', id)
  }

  function stepView(offset: number) {
    const current = views.findIndex(view => view.id === viewId)
    chooseView(views[(current + offset + views.length) % views.length].id)
  }

  function jumpToGantt(item: WorkItem) {
    setKind('全部')
    setOwner('all')
    setSearch('')
    setDetailId(undefined)
    setViewId('gantt')
    updateUrl('view', 'gantt')
    setGanttFocus(current => ({ id: item.id, sequence: (current?.sequence ?? 0) + 1 }))
  }

  function chooseIteration(id: string) {
    if (id === iterationId) return
    setIterationId(id)
    setBoardPending(true)
    setBoardError('')
    setOwner('all')
    setDetailId(undefined)
    setGanttFocus(undefined)
    setFeedback('')
    setSyncErrors([])
    updateUrl('iteration', id)
  }

  function refresh() {
    if (!iterationId) {
      setListError('')
      setListPending(true)
      setListRefresh(counter => counter + 1)
    } else {
      setBoardError('')
      setBoardPending(true)
      setBoardRefresh(counter => counter + 1)
    }
  }

  function apply(item: WorkItem, after: RequiredSchedule) {
    if (writing.current) return
    const original = originalItems.find(value => value.id === item.id)
    if (!original) return
    const key = draftKey(item.id)
    setDrafts(current => {
      const next = { ...current }
      if (sameSchedule(original.schedule, after)) delete next[key]
      else next[key] = { iterationId, itemId: item.id, before: current[key]?.before ?? original.schedule, after }
      return next
    })
    setFeedback('已应用排期调整。写回飞书前，可以继续修改。')
    setSyncErrors([])
  }

  function discard() {
    setDrafts(current => Object.fromEntries(Object.entries(current).filter(([, value]) => value.iterationId !== iterationId)))
    setFeedback('已放弃此迭代的本地排期调整。')
    setSyncErrors([])
  }

  async function submitAction(item: WorkItem, action: WorkItemAction) {
    if (writing.current || boardPending) throw new Error('看板正在同步，请稍后操作。')
    writing.current = true
    setBusy(true)
    try {
      const result = await submitWorkItemAction(iterationId, item.id, action)
      if (action.kind === 'delete-task') {
        setDetailId(current => current === item.id ? undefined : current)
        setSnapshot(current => current?.iteration.id === iterationId
          ? { ...current, items: current.items.filter(row => row.id !== item.id) } : current)
        setDrafts(current => Object.fromEntries(Object.entries(current).filter(([, draft]) => draft.itemId !== item.id)))
      }
      setFeedback(result.message)
      refresh()
    } finally {
      writing.current = false
      setBusy(false)
    }
  }

  async function sync() {
    if (writing.current || !activeDrafts.length) return
    writing.current = true
    setBusy(true)
    setSyncErrors([])
    setFeedback('')
    try {
      const parents = new Map(originalItems.map(item => [item.id, item.parentId]))
      const results = await saveSchedules(activeDrafts.map(change => ({ ...change, parentId: parents.get(change.itemId) })))
      const saved = new Map(results.flatMap(row => row.schedule ? [[row.itemId, row.schedule] as const] : []))
      if (saved.size) {
        setSnapshot(current => current?.iteration.id === iterationId
          ? { ...current, items: current.items.map(item => {
            const schedule = saved.get(item.id)
            return schedule ? { ...item, schedule } : item
          }) } : current)
        setDrafts(current => Object.fromEntries(Object.entries(current).filter(([, draft]) =>
          draft.iterationId !== iterationId || !saved.has(draft.itemId))))
        setFeedback(saved.size + ' 项排期已写回飞书并通过回读核对。')
      }
      setSyncErrors(results.flatMap(row => row.error ? ['#' + row.itemId + ' · ' + row.error] : []))
    } catch (error) {
      setSyncErrors([error instanceof Error ? error.message : '写回飞书失败。'])
    } finally {
      writing.current = false
      setBusy(false)
    }
  }

  return <div className="app-shell">
    <aside className="sidebar" aria-label="主导航">
      <div>
        <div className="brand-row">
          <svg className="brand-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="4" />
            <path d="M8 15v-4m4 4V8m4 7v-5" />
          </svg>
          <div><div className="brand-title">敏捷看板</div><div className="brand-sub">飞书项目数据</div></div>
        </div>
        <div className="nav-section-label">工作视图</div>
        <nav className="nav-list" aria-label="工作视图">
          {views.map(({ id, title, icon: Icon }) =>
            <button type="button" key={id} className={'nav-tab' + (id === viewId ? ' is-active' : '')}
              data-view={id} aria-label={title} aria-current={id === viewId ? 'page' : undefined} onClick={() => chooseView(id)}>
              <Icon strokeWidth={1.75} aria-hidden /><span>{title}</span>
              {id === 'risk' && board ? <span className="nav-badge" aria-hidden>{riskCount}</span> : null}
            </button>,
          )}
        </nav>
      </div>
      <div className="sidebar-footer">
        <button className="sidebar-btn" type="button" onClick={() => setShowDataSpec(true)}>查看数据口径</button>
        <div className="sidebar-footnote">本机看板<span>通过 Meegle CLI 读取飞书项目</span></div>
      </div>
    </aside>
    <main className="main-area">
      <header className="page-header">
        <div>
          <div className="breadcrumb"><span className="breadcrumb-dot" />
            <span>飞书项目{board ? ' / 快照 ' + dateTime.format(new Date(board.capturedAt)) + ' UTC+8' : ''}</span>
            <button type="button" className="chart-refresh" aria-label="刷新飞书数据" title="刷新飞书数据"
              onClick={refresh} disabled={listPending || boardPending || busy}>
              <RefreshCw size={13} className={listPending || boardPending ? 'animate-spin' : ''} />
            </button>
          </div>
          <h1 className="page-title">{selectedView.title}</h1>
          <p className="page-subtitle">{selectedView.description}</p>
        </div>
        <div className="iteration-control">
          <label className="control-label" htmlFor="iteration-select">迭代范围</label>
          <div className="select-wrap">
            <Select value={iterationId} onValueChange={chooseIteration} disabled={!iterations.length || busy}>
              <SelectTrigger id="iteration-select" aria-label="迭代范围" className="select-input iteration-select">
                <SelectValue placeholder="选择迭代" />
              </SelectTrigger>
              <SelectContent>{iterations.map(item => <SelectItem value={item.id} key={item.id}>{item.title}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </div>
      </header>
      {listError || boardError ? <div role="alert" className="notice error"><TriangleAlert size={16} /><span>{listError || boardError}</span>
        <Button size="sm" className="btn-secondary" variant="outline" onClick={refresh}>重试</Button></div> : null}
      {board ? <>
        <section className="filter-toolbar" aria-label="筛选工具栏">
          <div className="toolbar-left">
            <div className="filter-types chip-group" role="group" aria-label="类型筛选">
              {filters.map(filter =>
                <button key={filter} type="button" className={'chip-btn' + (kind === filter ? ' is-active' : '')}
                  aria-pressed={kind === filter} onClick={() => { setGanttFocus(undefined); setKind(filter) }}>{filter}</button>,
              )}
            </div>
            <div className="select-wrap">
              <Select value={owner} onValueChange={value => { setGanttFocus(undefined); setOwner(value) }}>
                <SelectTrigger className="select-input" aria-label="责任人"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="all">全部责任人</SelectItem><SelectItem value="unassigned">未分配</SelectItem>
                  {people.map(person => <SelectItem key={person.id} value={person.id}>{person.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="toolbar-right">
            <div className="search-wrap"><Search className="search-icon" strokeWidth={1.75} aria-hidden />
              <Input className="search-input" type="search" aria-label="搜索标题或编号" placeholder="搜索标题或编号"
                value={search} onChange={event => { setGanttFocus(undefined); setSearch(event.target.value) }} />
            </div>
            <button type="button" className="btn-ghost" onClick={() => { setGanttFocus(undefined); setKind('全部'); setOwner('all'); setSearch('') }}>清除筛选</button>
          </div>
        </section>
        <div className={viewId === 'gantt' ? 'scope-line sr-only' : 'scope-line summary-line'}>
          <span>{board.iteration.title} · {shortDate(board.iteration.schedule.start)}–{shortDate(board.iteration.schedule.end)} · {visible.length} / {all.length} 项</span>
          {activeDrafts.length ? <Badge variant="secondary">{activeDrafts.length} 项本地调整</Badge> : null}
        </div>
        {board.warnings.length ? <details className="notice"><summary>{board.warnings.length} 条取数提示</summary>
          <ul>{board.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul></details> : null}
        {syncErrors.length ? <div className="notice error" role="alert"><ul>{syncErrors.map(error => <li key={error}>{error}</li>)}</ul></div> : null}
        {viewId === 'gantt' ? <Gantt key={iterationId + ':' + kind + ':' + owner + ':' + search + ':' + (ganttFocus?.sequence ?? 0)}
          all={all} items={visible} iteration={board.iteration.schedule} iterationTitle={board.iteration.title} today={today}
          open={item => setDetailId(item.id)}
          apply={apply} draftIds={draftIds} focusItem={ganttFocus?.id} busy={busy || boardPending} sync={() => void sync()} discard={discard} /> : null}
        {viewId === 'board' ? <Kanban key={iterationId} items={visible} today={today} open={item => setDetailId(item.id)} /> : null}
        {viewId === 'progress' ? <IterationProgress items={visible} today={today} open={item => setDetailId(item.id)} /> : null}
        {viewId === 'risk' ? <RiskQueue items={visible} today={today} open={item => setDetailId(item.id)} /> : null}
      </> : listPending || boardPending || (iterationId && !boardError)
        ? <div className="loading" role="status"><p>正在读取飞书项目…</p><Skeleton className="h-20" /><Skeleton className="h-64" /></div>
        : !listError && !boardError ? <p className="empty">当前账号没有可读的迭代。</p> : null}
    </main>
    <div className="switcher-pill" role="region" aria-label="视图切换">
      <button className="pill-arrow" type="button" aria-label="上一个视图" onClick={() => stepView(-1)}><ArrowLeft size={16} strokeWidth={1.75} /></button>
      <div className="pill-center"><div className="pill-title">{selectedView.title}</div><div className="pill-sub">切换工作视图</div></div>
      <button className="pill-arrow" type="button" aria-label="下一个视图" onClick={() => stepView(1)}><ArrowRight size={16} strokeWidth={1.75} /></button>
    </div>
    <p className={'toast' + (feedback ? ' is-visible' : '')} role="status" aria-live="polite">{feedback}</p>
    {detail ? <Detail key={detail.id} item={detail} parent={all.find(item => item.id === detail.parentId)}
      tasks={all.filter(item => item.parentId === detail.id)}
      today={today} busy={busy || boardPending} iterationId={iterationId} revision={boardRefresh}
      close={() => setDetailId(undefined)} apply={apply} jump={() => jumpToGantt(detail)} openTask={setDetailId}
      submit={action => submitAction(detail, action)} /> : null}
    {showDataSpec ? <Drawer code="飞书项目" title="数据口径" close={() => setShowDataSpec(false)}>
      <p className="drawer-desc">工作项来自本机 Meegle CLI 读取的迭代快照。任务沿所属需求展示，责任人取该工作项自己的名单。</p>
      <dl className="drawer-grid">
        <dt className="drawer-label">在制</dt><dd className="drawer-val">开发中、待验证和验证中。</dd>
        <dt className="drawer-label">风险</dt><dd className="drawer-val">阻塞、逾期、节点延期、未映射或排期不完整。</dd>
        <dt className="drawer-label">时间轴</dt><dd className="drawer-val">按天显示。迭代前后各保留 15 天。</dd>
        <dt className="drawer-label">排期草稿</dt><dd className="drawer-val">松开后应用到看板。选择写回飞书后提交。</dd>
      </dl>
    </Drawer> : null}
  </div>
}

export default App
