import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { AlignLeft, ArrowUpRight, CalendarRange, ChevronRight, CircleAlert, CodeXml, Columns3, ExternalLink, FlaskConical, Info, Layers, LayoutDashboard, List, NotebookText, PanelLeft, RefreshCw, Search, TriangleAlert, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { fetchBoard, fetchStartup, saveSchedules, submitWorkItemAction } from './api'
import { Gantt } from './features/gantt'
import { AgileView } from './features/agile'
import { IterationProgress, Kanban, People, RiskQueue } from './features/views'
import { WorkItemOperations } from './features/work-item-actions'
import { dayAtShanghai, getRisks, sameSchedule, shortDate } from './model'
import type { Board, Iteration, Kind, RequiredSchedule, ScheduleChange, WorkItem, WorkItemAction } from './model'
import './App.css'
import './features/agile.css'

const views = [
  { id: 'project', title: '项目总览', icon: LayoutDashboard },
  { id: 'development', title: '开发任务', icon: CodeXml },
  { id: 'testing', title: '测试与缺陷', icon: FlaskConical },
  { id: 'requirements', title: '需求交付', icon: NotebookText },
  { id: 'iteration', title: '迭代计划', icon: CalendarRange },
  { id: 'board', title: '站会看板', icon: Columns3 },
  { id: 'gantt', title: '迭代甘特图', icon: AlignLeft },
  { id: 'progress', title: '迭代跟踪', icon: List },
  { id: 'risk', title: '风险队列', icon: CircleAlert },
] as const

type ViewId = typeof views[number]['id']
type Filter = Kind | '全部'
const filters: Filter[] = ['全部', '需求', '任务', '缺陷']
const dateTime = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })

function initialView() {
  const id = new URLSearchParams(window.location.search).get('view')
  return views.find(view => view.id === id)?.id ?? 'project'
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
    <WorkItemOperations item={item} iterationId={iterationId}
      revision={revision} busy={busy} submit={submit} />
    <dl className="drawer-grid">
      <dt className="drawer-label">责任人</dt><dd className="drawer-val"><People item={item} /></dd>
      {(item.requirementRoles ?? parent?.requirementRoles) ? <>
        <dt className="drawer-label">后端人员</dt><dd className="drawer-val">{(item.requirementRoles ?? parent?.requirementRoles)?.backend.map(owner => owner.name).join('、') || '未分配'}</dd>
        <dt className="drawer-label">测试人员</dt><dd className="drawer-val">{(item.requirementRoles ?? parent?.requirementRoles)?.testing.map(owner => owner.name).join('、') || '未分配'}</dd>
      </> : null}
      {item.estimate ? <><dt className="drawer-label">{item.estimate.source === 'nodes' ? '节点估分合计' : '任务估分'}</dt>
        <dd className="drawer-val">{item.estimate.points} 点</dd></> : null}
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
        <span>{task.title}<small><People item={task} /> · {shortDate(task.schedule.end)}</small></span><span className="drawer-label">{task.status}</span>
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
  const [sidebarHidden, setSidebarHidden] = useState(false)
  const [ganttFocus, setGanttFocus] = useState<{ id: string; sequence: number }>()
  const [drafts, setDrafts] = useState<Record<string, ScheduleChange>>({})
  const [feedback, setFeedback] = useState('')
  const [syncErrors, setSyncErrors] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const writing = useRef(false)
  const initialBoard = useRef<Board | undefined>(undefined)
  const selectedView = views.find(view => view.id === viewId) ?? views[0]

  useEffect(() => {
    const controller = new AbortController()
    const fromUrl = new URLSearchParams(window.location.search).get('iteration')
    fetchStartup(controller.signal, fromUrl).then(({ iterations: data, board: cached }) => {
      if (controller.signal.aborted) return
      setIterations(data)
      const chosen = data.find(item => item.id === fromUrl) ?? data[0]
      if (chosen) {
        initialBoard.current = cached
        if (cached) setSnapshot(cached)
        setIterationId(chosen.id)
        setBoardPending(!cached || !!cached.revalidate)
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
    const cached = initialBoard.current
    initialBoard.current = undefined
    if (cached?.iteration.id === iterationId && !cached.revalidate) return
    const controller = new AbortController()
    fetchBoard(iterationId, controller.signal, boardRefresh > 0 || !!cached?.revalidate).then(async data => {
      if (controller.signal.aborted) return
      setSnapshot(data)
      if (data.revalidate) {
        const latest = await fetchBoard(iterationId, controller.signal, true)
        if (!controller.signal.aborted) setSnapshot(latest)
      }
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
  const matches = (item: WorkItem) => item.title.toLowerCase().includes(query) || item.id.includes(query) ||
    item.owners.some(person => person.name.toLowerCase().includes(query)) ||
    [...(item.requirementRoles?.backend ?? []), ...(item.requirementRoles?.testing ?? [])].some(person => person.name.toLowerCase().includes(query))
  const matchingParents = new Set(query ? all.filter(item => item.kind === '需求' && matches(item)).map(item => item.id) : [])
  const visible = all.filter(item => (kind === '全部' || item.kind === kind) &&
    (owner === 'all' || (owner === 'unassigned' ? item.owners.length === 0 : item.owners.some(person => person.id === owner))) &&
    (!query || matches(item) || matchingParents.has(item.parentId ?? '')))
  const detail = all.find(item => item.id === detailId)
  const today = board ? dayAtShanghai(new Date(board.capturedAt)) : ''
  const riskCount = visible.filter(item => getRisks(item, today).length).length

  function chooseView(id: ViewId) {
    if (id !== 'board' && id !== 'gantt' && id !== 'risk' && id !== 'progress') setKind('全部')
    setViewId(id)
    setGanttFocus(undefined)
    updateUrl('view', id)
    window.scrollTo(0, 0)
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
    setBoardRefresh(0)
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

  const dimension = viewId === 'project' || viewId === 'development' || viewId === 'testing' ||
    viewId === 'requirements' || viewId === 'iteration' ? viewId : null
  const pending = busy || boardPending || listPending
  const filtered = Boolean(query || owner !== 'all' || kind !== '全部')
  const iteration = board?.iteration
  const recent = iterations.filter(entry => entry.id !== iterationId).slice(0, 3)

  return <div className="app-shell" data-collapsed={sidebarHidden}>
    <aside className="sidebar" aria-label="主导航">
      <div>
        <div className="brand-row"><div className="ag-brand"><Layers size={21} strokeWidth={2.15} /></div>
          <div><div className="brand-title">迭代工作台</div><div className="brand-sub">飞书项目</div></div>
        </div>
        {['工作视图', '协作工具'].map((group, index) => <section key={group}>
          <div className="nav-section-label">{group}</div>
          <nav className="nav-list" aria-label={group}>
            {(index ? views.slice(5) : views.slice(0, 5)).map(({ id, title, icon: Icon }) =>
              <button type="button" key={id} className={'nav-tab' + (id === viewId ? ' is-active' : '')}
                data-view={id} aria-label={title} aria-current={id === viewId ? 'page' : undefined} onClick={() => chooseView(id)}>
                <Icon strokeWidth={1.8} aria-hidden /><span>{title}</span>
                {id === 'risk' && board ? <span className="nav-badge" aria-hidden>{riskCount}</span> : null}
                {id === 'gantt' && activeDrafts.length ? <span className="nav-badge">{activeDrafts.length}</span> : null}
              </button>,
            )}
          </nav>
        </section>)}
        {recent.length ? <div className="ag-recent"><div className="nav-section-label">其他迭代</div>
          {recent.map(entry => <button key={entry.id} title={entry.title} disabled={busy} onClick={() => chooseIteration(entry.id)}>
            <CalendarRange size={14} /><span>{entry.title}</span>
          </button>)}</div> : null}
      </div>
      <div className="sidebar-footer">
        <button className="sidebar-btn" type="button" onClick={() => setShowDataSpec(true)}><Info size={15} />数据口径</button>
        <div className="ag-source" data-ready={!!board && !boardError}><i />Meegle CLI</div>
      </div>
    </aside>
    <main className="main-area">
      <header className="ag-topbar">
        <div className="ag-path">
          <select className="ag-mobile-view" aria-label="选择工作视图" value={viewId} onChange={event => chooseView(event.target.value as ViewId)}>
            {views.map(entry => <option key={entry.id} value={entry.id}>{entry.title}</option>)}
          </select>
          <button aria-label={sidebarHidden ? '展开侧栏' : '收起侧栏'} className="ag-sidebar-toggle" onClick={() => setSidebarHidden(value => !value)}>
            <PanelLeft size={17} /></button>
          <span>{board?.project || '飞书项目'}</span><ChevronRight size={13} />
          <div className="iteration-control">
            <Select value={iterationId} onValueChange={chooseIteration} disabled={!iterations.length || busy}>
              <SelectTrigger id="iteration-select" aria-label="迭代范围" className="select-input iteration-select">
                <SelectValue placeholder={listPending ? '正在读取迭代…' : '选择迭代'} />
              </SelectTrigger>
              <SelectContent>{iterations.map(entry => <SelectItem value={entry.id} key={entry.id}>{entry.title}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </div>
        <div className="ag-sync">
          <span>{boardPending || listPending ? '正在读取飞书项目…' : board ? '更新于 ' + dateTime.format(new Date(board.capturedAt)) : ''}</span>
          <button type="button" className="chart-refresh" aria-label="刷新飞书数据" title="刷新飞书数据" onClick={refresh} disabled={pending}>
            <RefreshCw size={15} className={listPending || boardPending ? 'animate-spin' : ''} />
          </button>
        </div>
      </header>
      <div className="ag-body">
        <div className="ag-heading">
          <div><h1 className="page-title">{selectedView.title}</h1>
            {iteration ? <p className="ag-subtitle"><CalendarRange size={14} />{iteration.title}
              <span>{shortDate(iteration.schedule.start)} – {shortDate(iteration.schedule.end)}</span>
              {iteration.status ? <span className="ag-phase">{iteration.status}</span> : null}
            </p> : null}
          </div>
          {board && viewId !== 'gantt' ? <div className="ag-heading-actions">
            {activeDrafts.length ? <Button variant="outline" className="btn-secondary" disabled={pending} onClick={() => void sync()}>
              写回飞书 · {activeDrafts.length}
            </Button> : null}
            <Button className="btn-primary" onClick={() => chooseView('gantt')}><AlignLeft size={16} />甘特排期<ArrowUpRight size={14} /></Button>
          </div> : null}
        </div>
      {listError || boardError ? <div role="alert" className="notice error"><TriangleAlert size={16} /><span>{listError || boardError}</span>
        <Button size="sm" className="btn-secondary" variant="outline" onClick={refresh}>重试</Button></div> : null}
      {board ? <>
        <section className="filter-toolbar" aria-label="筛选工具栏">
          <div className="toolbar-left">
            {!dimension ? <div className="filter-types chip-group" role="group" aria-label="类型筛选">
              {filters.map(filter =>
                <button key={filter} type="button" className={'chip-btn' + (kind === filter ? ' is-active' : '')}
                  aria-pressed={kind === filter} onClick={() => { setGanttFocus(undefined); setKind(filter) }}>{filter}</button>,
              )}
            </div> : null}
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
              <Input className="search-input" type="search" aria-label="搜索标题或编号" placeholder="搜索工作项、编号或人员"
                value={search} onChange={event => { setGanttFocus(undefined); setSearch(event.target.value) }} />
            </div>
            {filtered ? <button type="button" className="btn-ghost" onClick={() => { setGanttFocus(undefined); setKind('全部'); setOwner('all'); setSearch('') }}>清除筛选</button> : null}
          </div>
        </section>
        {activeDrafts.length && viewId !== 'gantt' ? <p className="ag-draft-note">含 {activeDrafts.length} 项本地排期调整，写回后同步到飞书。</p> : null}
        {board.warnings.length ? <details className="notice"><summary>{board.warnings.length} 条取数提示</summary>
          <ul>{board.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul></details> : null}
        {syncErrors.length ? <div className="notice error" role="alert"><ul>{syncErrors.map(error => <li key={error}>{error}</li>)}</ul></div> : null}
        {dimension ? <AgileView key={iterationId + ':' + dimension} dimension={dimension} board={board} items={visible} all={all}
          today={today} iterations={iterations} selectIteration={chooseIteration} open={item => setDetailId(item.id)} navigate={chooseView} busy={busy} /> : null}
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
      </div>
    </main>
    <p className={'toast' + (feedback ? ' is-visible' : '')} role="status" aria-live="polite">{feedback}</p>
    {detail ? <Detail key={detail.id} item={detail} parent={all.find(item => item.id === detail.parentId)}
      tasks={all.filter(item => item.parentId === detail.id)}
      today={today} busy={busy || boardPending} iterationId={iterationId} revision={boardRefresh}
      close={() => setDetailId(undefined)} apply={apply} jump={() => jumpToGantt(detail)} openTask={setDetailId}
      submit={action => submitAction(detail, action)} /> : null}
    {showDataSpec ? <Drawer code="飞书项目" title="数据口径" close={() => setShowDataSpec(false)}>
      <p className="drawer-desc">工作项来自本机 Meegle CLI 读取的迭代快照。任务沿所属需求展示，责任人取该工作项自己的名单。</p>
      <dl className="drawer-grid">
        <dt className="drawer-label">项目范围</dt><dd>空间迭代列表来自飞书。总览、交付日历和任务统计基于所选迭代与当前筛选。</dd>
        <dt className="drawer-label">完成率</dt><dd>完成任务数除以有效任务数。按任务计数，剔除已终止项。需求清单统计该需求全部子任务。</dd>
        <dt className="drawer-label">开发与测试</dt><dd>先看任务名称，再看流程节点，最后核对所属需求的后端或测试人员。无法确定的任务保留在总览和站会看板。</dd>
        <dt className="drawer-label">任务点检</dt><dd>按未完成任务的计划结束日计算，今天取飞书快照当天。估分只合计已有分数的任务。</dd>
        <dt className="drawer-label">在制</dt><dd className="drawer-val">开发中、待验证和验证中。</dd>
        <dt className="drawer-label">风险</dt><dd className="drawer-val">阻塞、逾期、节点延期、未映射或排期不完整。</dd>
        <dt className="drawer-label">时间轴</dt><dd className="drawer-val">按天显示。迭代前后各保留 15 天。</dd>
        <dt className="drawer-label">排期草稿</dt><dd className="drawer-val">松开后应用到看板。选择写回飞书后提交。</dd>
      </dl>
    </Drawer> : null}
  </div>
}

export default App
