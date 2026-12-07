import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { CalendarDays, ChartNoAxesColumn, Columns3, ExternalLink, ListFilter, RefreshCw, TriangleAlert } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { fetchBoard, fetchIterations, saveSchedule } from './api'
import { Gantt } from './features/gantt'
import { IterationProgress, Kanban, People, RiskQueue } from './features/views'
import { dayAtShanghai, getRisks, sameSchedule, shortDate } from './model'
import type { Board, Iteration, Kind, RequiredSchedule, ScheduleChange, WorkItem } from './model'
import './App.css'

const views = [
  { id: 'board', title: '站会看板', description: '按阶段查看需求、任务和缺陷。', icon: Columns3 },
  { id: 'progress', title: '迭代跟踪', description: '查看当前迭代的工作项和完成情况。', icon: ChartNoAxesColumn },
  { id: 'risk', title: '风险队列', description: '查找阻塞、逾期和缺少排期的工作项。', icon: TriangleAlert },
  { id: 'gantt', title: '迭代甘特图', description: '展开需求查看子任务、责任人和排期。', icon: CalendarDays },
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

function Detail({ item, parent, today, busy, close, apply }: {
  item: WorkItem; parent?: WorkItem; today: string; busy: boolean
  close: () => void; apply: (item: WorkItem, after: RequiredSchedule) => void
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
  return <Dialog open onOpenChange={open => { if (!open) close() }}>
    <DialogContent className="work-detail">
      <DialogHeader>
        <DialogDescription>{item.kind} · #{item.id}</DialogDescription>
        <DialogTitle>{item.title}</DialogTitle>
      </DialogHeader>
      <dl className="detail-fields">
        <dt>责任人</dt><dd><People item={item} /></dd>
        <dt>看板阶段</dt><dd>{item.stage}</dd>
        <dt>飞书状态</dt><dd>{item.status || '—'}</dd>
        <dt>流程节点</dt><dd>{item.nodes.join('、') || '—'}</dd>
        {parent ? <><dt>所属需求</dt><dd>{parent.title}</dd></> : null}
        <dt>计划日期</dt><dd>{item.schedule.start || '—'} 至 {item.schedule.end || '—'}</dd>
        <dt>风险</dt><dd>{risks.join('、') || '—'}</dd>
      </dl>
      {item.editable ? <form className="detail-form" onSubmit={save} onChange={() => setDateError('')}>
        <label>计划开始日<Input aria-label="计划开始日" name="start" type="date" required defaultValue={item.schedule.start ?? ''} /></label>
        <label>计划结束日<Input aria-label="计划结束日" name="end" type="date" required defaultValue={item.schedule.end ?? ''} /></label>
        {dateError ? <p className="risk-text" role="alert">{dateError}</p> : null}
        <DialogFooter className="detail-actions">
          <Button type="submit" disabled={busy}>应用到看板</Button>
        </DialogFooter>
      </form> : null}
      <a className="source-link" href={item.url} target="_blank" rel="noreferrer">
        {item.kind === '任务' ? '在飞书项目打开所属需求' : '在飞书项目打开工作项'}<ExternalLink size={14} />
      </a>
    </DialogContent>
  </Dialog>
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

  const board = snapshot?.iteration.id === iterationId ? snapshot : null
  const draftKey = (id: string) => iterationId + ':' + id
  const activeDrafts = Object.values(drafts).filter(change => change.iterationId === iterationId)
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

  function chooseView(id: ViewId) {
    setViewId(id)
    updateUrl('view', id)
  }

  function chooseIteration(id: string) {
    if (id === iterationId) return
    setIterationId(id)
    setBoardPending(true)
    setBoardError('')
    setOwner('all')
    setDetailId(undefined)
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

  async function sync() {
    if (writing.current || !activeDrafts.length) return
    writing.current = true
    setBusy(true)
    setSyncErrors([])
    setFeedback('')
    let saved = 0
    const errors: string[] = []
    try {
      for (const change of activeDrafts) {
        try {
          const schedule = await saveSchedule(change)
          setSnapshot(current => current?.iteration.id === change.iterationId
            ? { ...current, items: current.items.map(item => item.id === change.itemId ? { ...item, schedule } : item) }
            : current)
          setDrafts(current => {
            const next = { ...current }
            delete next[change.iterationId + ':' + change.itemId]
            return next
          })
          saved++
        } catch (error) {
          errors.push('#' + change.itemId + ' · ' + (error instanceof Error ? error.message : '写回飞书失败。'))
        }
      }
      if (saved) setFeedback(saved + ' 项排期已写回飞书并通过回读核对。')
      setSyncErrors(errors)
    } finally {
      writing.current = false
      setBusy(false)
    }
  }

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark"><Columns3 size={18} /></span>
        <div><strong>敏捷看板</strong><small>飞书项目</small></div>
      </div>
      <nav className="view-nav" aria-label="工作视图">
        {views.map(({ id, title, icon: Icon }) =>
          <Button key={id} size="sm" variant="ghost" aria-current={id === viewId ? 'page' : undefined} onClick={() => chooseView(id)}>
            <Icon size={16} />{title}
          </Button>,
        )}
      </nav>
      <div className="sidebar-footer">飞书项目数据<br />本机 Meegle CLI</div>
    </aside>
    <main className="workspace">
      <div className="source-stamp"><i />飞书项目{board ? ' · 快照 ' + dateTime.format(new Date(board.capturedAt)) : ''}</div>
      <header className="work-header">
        <div><h1>{selectedView.title}</h1><p>{selectedView.description}</p></div>
        <div className="iteration-picker">
          <Select value={iterationId} onValueChange={chooseIteration} disabled={!iterations.length || busy}>
            <SelectTrigger aria-label="迭代范围" className="iteration-trigger"><SelectValue placeholder="选择迭代" /></SelectTrigger>
            <SelectContent>{iterations.map(item => <SelectItem value={item.id} key={item.id}>{item.title}</SelectItem>)}</SelectContent>
          </Select>
          <Button aria-label="刷新飞书数据" title="刷新飞书数据" variant="outline" size="icon" onClick={refresh} disabled={listPending || boardPending || busy}>
            <RefreshCw size={15} className={listPending || boardPending ? 'animate-spin' : ''} />
          </Button>
        </div>
      </header>
      {listError || boardError ? <div role="alert" className="notice error"><TriangleAlert size={16} /><span>{listError || boardError}</span>
        <Button size="sm" variant="outline" onClick={refresh}>重试</Button></div> : null}
      {board ? <>
        <section className="filters" aria-label="筛选工作项">
          <div className="filter-types">{filters.map(filter =>
            <Button key={filter} size="sm" variant={kind === filter ? 'default' : 'ghost'} aria-pressed={kind === filter} onClick={() => setKind(filter)}>{filter}</Button>,
          )}</div>
          <Select value={owner} onValueChange={setOwner}>
            <SelectTrigger className="owner-trigger" aria-label="责任人"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">全部责任人</SelectItem><SelectItem value="unassigned">未分配</SelectItem>
              {people.map(person => <SelectItem key={person.id} value={person.id}>{person.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <div className="search"><ListFilter size={15} /><Input aria-label="搜索标题或编号" placeholder="搜索标题或编号" value={search} onChange={event => setSearch(event.target.value)} /></div>
          <Button size="sm" variant="ghost" onClick={() => { setKind('全部'); setOwner('all'); setSearch('') }}>清除筛选</Button>
        </section>
        <div className="scope-line">
          <span>{board.iteration.title} · {shortDate(board.iteration.schedule.start)}–{shortDate(board.iteration.schedule.end)} · {visible.length} / {all.length} 项</span>
          {activeDrafts.length ? <Badge variant="secondary">{activeDrafts.length} 项本地调整</Badge> : null}
        </div>
        {board.warnings.length ? <details className="notice"><summary>{board.warnings.length} 条取数提示</summary>
          <ul>{board.warnings.map(warning => <li key={warning}>{warning}</li>)}</ul></details> : null}
        {feedback ? <p className="notice" role="status">{feedback}</p> : null}
        {syncErrors.length ? <div className="notice error" role="alert"><ul>{syncErrors.map(error => <li key={error}>{error}</li>)}</ul></div> : null}
        {viewId === 'gantt' ? <Gantt key={iterationId + ':' + kind + ':' + owner + ':' + search} all={all} items={visible}
          iteration={board.iteration.schedule} today={today} open={item => setDetailId(item.id)}
          apply={apply} drafts={activeDrafts.length} busy={busy || boardPending} sync={() => void sync()} discard={discard} /> : null}
        {viewId === 'board' ? <Kanban key={iterationId} items={visible} today={today} open={item => setDetailId(item.id)} /> : null}
        {viewId === 'progress' ? <IterationProgress items={visible} today={today} open={item => setDetailId(item.id)} /> : null}
        {viewId === 'risk' ? <RiskQueue items={visible} today={today} open={item => setDetailId(item.id)} /> : null}
      </> : listPending || boardPending || (iterationId && !boardError)
        ? <div className="loading" role="status"><p>正在读取飞书项目…</p><Skeleton className="h-20" /><Skeleton className="h-64" /></div>
        : !listError && !boardError ? <p className="empty">当前账号没有可读的迭代。</p> : null}
    </main>
    {detail ? <Detail key={detail.id} item={detail} parent={all.find(item => item.id === detail.parentId)}
      today={today} busy={busy} close={() => setDetailId(undefined)} apply={apply} /> : null}
  </div>
}

export default App
