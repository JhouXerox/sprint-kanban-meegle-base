import { useState } from 'react'
import type { CSSProperties, ReactNode } from 'react'
import { ArrowUpRight, CalendarClock, ChevronRight, CircleCheck, Clock3, CodeXml, FlaskConical, ListChecks, Milestone, NotebookText } from 'lucide-react'
import { getRisks, hasDates, needsSchedule, shortDate, workInProgress } from '../model'
import type { Board, Iteration, Owner, WorkItem } from '../model'
import { byDeadline, completion, dayDiff, dayMs, isOpen, rangeProgress, scopeFor, taskQueues, workGroups } from './iteration-scope'
import type { Dimension, Scope } from './iteration-scope'
import { People } from './views'
import { StageBadge, UnscheduledBadge } from './work-status'

interface Props {
  dimension: Dimension
  board: Board
  items: WorkItem[]
  all: WorkItem[]
  today: string
  iterations: Iteration[]
  selectIteration: (id: string) => void
  open: (item: WorkItem) => void
  navigate: (view: Dimension | 'gantt' | 'risk' | 'board') => void
  busy: boolean
}
type Open = Props['open']
type Navigate = Props['navigate']

function Panel({ title, action, children, className = '' }: {
  title: string; action?: ReactNode; children: ReactNode; className?: string
}) {
  return <section className={'ag-panel ' + className}>
    <header className="ag-panel-head"><h2>{title}</h2>{action}</header>
    {children}
  </section>
}

function GroupTabs({ groups, current, pick }: {
  groups: { title: string; items: WorkItem[] }[]
  current: number
  pick: (index: number) => void
}) {
  return <div className="ag-tabs" role="group" aria-label="范围">
    {groups.map((group, index) => <button type="button" key={group.title} aria-pressed={current === index} onClick={() => pick(index)}>
      {group.title}<span>{group.items.length}</span>
    </button>)}
  </div>
}

function Status({ item }: { item: WorkItem }) {
  return <StageBadge stage={item.stage} label={item.stage === '未映射' ? item.status : undefined} />
}

function Person({ owners }: { owners: Owner[] }) {
  const names = owners.map(person => person.name).join('、')
  if (!names) return <span className="ag-muted">未分配</span>
  const first = Array.from(names)[0]
  return <span className="ag-person" title={names}>
    <span aria-hidden className={'ag-face color-' + (first.codePointAt(0)! % 5)}>{first}</span>
    <span>{names}</span>
  </span>
}

function Meter({ rows }: { rows: WorkItem[] }) {
  const { count, done, percent } = completion(rows)
  return <div className="ag-meter" title={count ? '已完成 ' + done + ' / ' + count : '暂无任务'}>
    <span><i style={{ width: (percent ?? 0) + '%' }} /></span>
    <b>{count ? done + ' / ' + count : '—'}</b>
  </div>
}

function Deadline({ item, today }: { item: WorkItem; today: string }) {
  const end = item.schedule.end
  const delta = end ? dayDiff(end, today) : null
  const pending = needsSchedule(item)
  const due = isOpen(item) && delta !== null && delta <= 0
  return <span className="ag-deadline">
    {pending ? <UnscheduledBadge /> : null}
    {due ? <span className={delta < 0 ? 'ag-late' : 'ag-now'} title={end ?? ''}>{delta < 0 ? '逾期 ' + -delta + ' 天' : '今日到期'}</span>
      : end || !pending ? <span className="ag-muted">{shortDate(end)}</span> : null}
  </span>
}

function WorkRows({ rows, scope, open, today, compact = false }: {
  rows: WorkItem[]; scope: Scope; open: Open; today: string; compact?: boolean
}) {
  if (!rows.length) return <p className="ag-empty">当前范围没有工作项</p>
  return <div className={'ag-rows' + (compact ? ' is-compact' : '')}>
    {rows.map(row => {
      const parent = scope.parents.get(row.parentId ?? '')
      return <button className="ag-work" type="button" key={row.id} onClick={() => open(row)}>
        <span className="ag-work-title" title={parent?.title || row.title}>
          <strong>{parent?.title || row.title}</strong>
          <small title={row.title}>{parent ? row.title + ' · #' + row.id : [row.kind, row.priority, row.status].filter(Boolean).join(' · ')}</small>
        </span>
        {!compact ? <><Status item={row} /><span className="ag-points">{row.estimate ? row.estimate.points + ' 点' : '—'}</span></> : null}
        <Person owners={row.owners} /><Deadline item={row} today={today} /><ChevronRight size={14} aria-hidden />
      </button>
    })}
  </div>
}

function Review({ scope, today, open }: { scope: Scope; today: string; open: Open }) {
  const groups = taskQueues(scope.tasks, today)
  const [choice, setChoice] = useState<number>()
  const first = groups.findIndex(group => group.items.length)
  const current = choice ?? Math.max(0, first)
  return <Panel title="任务点检" className="ag-review" action={<span className="ag-muted">{shortDate(today)}</span>}>
    <GroupTabs groups={groups} current={current} pick={setChoice} />
    <div className="ag-review-list"><WorkRows compact rows={groups[current].items} scope={scope} open={open} today={today} /></div>
  </Panel>
}

function RiskSummary({ items, scope, today, navigate, open }: {
  items: WorkItem[]; scope: Scope; today: string; navigate: Navigate; open: Open
}) {
  const [selection, setSelection] = useState('')
  const queues = taskQueues(scope.tasks, today)
  const groups = [
    { name: '任务逾期', icon: Clock3, rows: queues[0].items },
    { name: '任务排期不完整', icon: CalendarClock, rows: queues[3].items },
    { name: '缺陷未关闭', icon: ListChecks, rows: scope.issues.filter(isOpen) },
    { name: '有风险的工作项', icon: CircleCheck, rows: items.filter(row => getRisks(row, today).length) },
  ]
  return <Panel title="交付风险" action={<button className="ag-link" onClick={() => navigate('risk')}>查看风险 <ArrowUpRight size={14} /></button>}>
    <div className="ag-hazards">{groups.map(({ name, icon: Icon, rows }) =>
      <div key={name}>
        <button className="ag-risk-toggle" aria-expanded={selection === name} onClick={() => setSelection(selection === name ? '' : name)}>
          <Icon /><span>{name}</span><b>{rows.length}</b><ChevronRight size={14} />
        </button>
        {selection === name ? <div className="ag-review-list"><WorkRows compact rows={rows} scope={scope} today={today} open={open} /></div> : null}
      </div>,
    )}</div>
  </Panel>
}

function Rhythm({ board, scope, today, open }: { board: Board; scope: Scope; today: string; open: Open }) {
  const [selected, setSelected] = useState('')
  const plan = board.iteration.schedule
  const progress = rangeProgress(plan, today)
  const tasks = scope.tasks
  if (!progress || !hasDates(plan)) return <Panel title="交付日历"><p className="ag-empty">当前迭代缺少起止日期</p></Panel>
  const step = Math.ceil(progress.days / 35)
  const slots = Array.from({ length: Math.ceil(progress.days / step) }, (_, index) => {
    const dateAt = (offset: number) => new Date(Date.parse(plan.start) + offset * dayMs).toISOString().slice(0, 10)
    const start = dateAt(index * step)
    const end = dateAt(Math.min(progress.days, (index + 1) * step) - 1)
    const rows = tasks.filter(task => task.schedule.end && task.schedule.end >= start && task.schedule.end <= end)
    return { start, end, rows, done: completion(rows).done }
  })
  const max = Math.max(1, ...slots.map(slot => slot.rows.length))
  const active = slots.find(slot => slot.start === selected)
  const outside = tasks.filter(task => task.schedule.end && (task.schedule.end < plan.start || task.schedule.end > plan.end))
  const unscheduled = tasks.filter(task => !task.schedule.end)
  const selectedRows = selected === 'outside' ? outside : selected === 'unplanned' ? unscheduled : active?.rows
  return <Panel title="交付日历" className="ag-rhythm" action={<span className="ag-muted">按任务计划结束日</span>}>
    <div className="ag-chart" role="group" aria-label="计划到期任务数">
      {slots.map(({ start, end, rows, done }, i) => {
        const count = rows.length
        const label = shortDate(start) + (start === end ? '' : '–' + shortDate(end))
        const isToday = start <= today && end >= today
        const caption = label + ' 到期 ' + count + ' 项，已完成 ' + done + ' 项'
        return <button type="button" key={start} title={caption} aria-label={caption} disabled={!count}
          onClick={() => setSelected(start === selected ? '' : start)} aria-pressed={selected === start}
          className={'ag-day' + (isToday ? ' is-today' : '')}>
          <span className="ag-stick" style={{ height: Math.max(2, count / max * 81) + '%' }}>
            {count ? <b>{count}</b> : null}
            <i style={{ height: (count ? done / count * 100 : 0) + '%' }} />
          </span>
          <span className="ag-axis">{isToday ? '今' : i === 0 || i === slots.length - 1 || i % Math.ceil(slots.length / 7) === 0 ? shortDate(start) : ''}</span>
        </button>
      })}
    </div>
    <div className="ag-key"><span>未完成</span><span>已完成</span>
      {outside.length ? <button onClick={() => setSelected(selected === 'outside' ? '' : 'outside')}>迭代外 {outside.length}</button> : null}
      {unscheduled.length ? <button onClick={() => setSelected(selected === 'unplanned' ? '' : 'unplanned')}>缺结束日 {unscheduled.length}</button> : null}
    </div>
    {selectedRows ? <div className="ag-drill">
      <header>{active ? shortDate(active.start) + (active.start !== active.end ? ' – ' + shortDate(active.end) : '') : selected === 'outside' ? '迭代外' : '缺结束日'} · {selectedRows.length} 项
        <button onClick={() => setSelected('')}>收起</button></header>
      <WorkRows compact rows={selectedRows} scope={scope} open={open} today={today} />
    </div> : null}
  </Panel>
}

function SprintSummary({ board, scope, today, navigate }: {
  board: Board; scope: Scope; today: string; navigate: Navigate
}) {
  const progress = rangeProgress(board.iteration.schedule, today)
  const { count, done, percent } = completion(scope.tasks)
  const bars = [
    { name: '需求', icon: NotebookText, target: 'requirements', rows: scope.requirements },
    { name: '开发', icon: CodeXml, target: 'development', rows: scope.development },
    { name: '测试', icon: FlaskConical, target: 'testing', rows: scope.testing },
  ] as const
  return <Panel className="ag-health" title="迭代进度" action={<button className="ag-link" onClick={() => navigate('iteration')}>迭代详情<ArrowUpRight size={14} /></button>}>
    <div className="ag-health-body">
      <div className="ag-ring" style={{ '--percent': (percent ?? 0) + '%' } as CSSProperties}>
        <div><strong>{percent === null ? '—' : percent + '%'}</strong><span>任务完成率</span></div>
      </div>
      <div className="ag-progress-list">{bars.map(({ name, icon: Icon, target, rows }) =>
        <button type="button" key={name} onClick={() => navigate(target)}><Icon size={16} aria-hidden />{name}<Meter rows={rows} /></button>,
      )}</div>
    </div>
    <div className="ag-progress-foot">
      <span>已完成 {done} / {count} 个任务</span>
      <span>{progress ? '迭代已过 ' + progress.elapsed + ' / ' + progress.days + ' 天' : '迭代日期待补充'}</span>
    </div>
  </Panel>
}

function Requirements({ scope, open, today, preview, navigate }: {
  scope: Scope; open: Open; today: string; preview?: boolean; navigate: Navigate
}) {
  const [group, setGroup] = useState(0)
  const groups = workGroups(scope.requirements, today)
  const rows = [...groups[group].items].sort(byDeadline)
  return <Panel title={preview ? '需求交付' : '需求清单'} className="ag-requirements"
    action={preview ? <button className="ag-link" onClick={() => navigate('requirements')}>全部需求 <ArrowUpRight size={14} /></button>
      : <span className="ag-muted">{scope.requirements.length} 项</span>}>
    {!preview ? <GroupTabs groups={groups} current={group} pick={setGroup} /> : null}
    {rows.length ? <div className="ag-matrix">
      <div className="ag-requirement ag-labels"><span>需求名称</span><span>阶段</span><span>后端人员</span><span>测试人员</span><span>子任务完成</span><span>计划结束</span></div>
      {(preview ? rows.slice(0, 5) : rows).map(row => {
        const tasks = scope.children.get(row.id) ?? []
        return <button type="button" className="ag-requirement" key={row.id} onClick={() => open(row)}>
          <span className="ag-work-title"><strong>{row.title}</strong>
            <small>#{row.id} · <People item={row} />{row.priority ? ' · ' + row.priority : ''}</small></span>
          <Status item={row} /><Person owners={row.requirementRoles?.backend ?? []} />
          <Person owners={row.requirementRoles?.testing ?? []} /><Meter rows={tasks} /><Deadline item={row} today={today} />
        </button>
      })}
    </div> : <p className="ag-empty">当前范围没有需求</p>}
  </Panel>
}

function DisciplinePanel({ scope, dimension, open, today }: {
  scope: Scope; dimension: 'development' | 'testing'; open: Open; today: string
}) {
  const [group, setGroup] = useState(0)
  const [person, setPerson] = useState('')
  const testing = dimension === 'testing'
  const tasks = scope[dimension]
  const label = testing ? '测试' : '开发'
  const roles = new Map<string, Owner>()
  for (const row of tasks) for (const member of row.owners) roles.set(member.id, member)
  const people = [...roles.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  const assigned = (owner: Owner) => tasks.filter(row => row.owners.some(member => member.id === owner.id))
  const choice = people.find(owner => owner.id === person)
  const groups = workGroups(choice ? assigned(choice) : tasks, today)
  if (testing) groups.push({ title: '缺陷', items: scope.issues })
  const current = groups[group] ?? groups[0]
  const rows = [...current.items].sort(byDeadline)
  const points = tasks.filter(row => row.estimate)
  const related = scope.requirements.filter(row => isOpen(row) && (testing
    ? row.stage === '待验证' || row.stage === '验证中' : row.stage === '开发中'))
  return <>
    <section className="ag-counters" aria-label={label + '概览'}>
      <div><span>{label}任务</span><strong>{tasks.length}</strong></div>
      <div><span>任务估分 · {points.length} 项已估</span><strong>{points.length ? Number(points.reduce((n, row) => n + row.estimate!.points, 0).toFixed(2)) : '—'}</strong></div>
      <div><span>进行中</span><strong>{tasks.filter(workInProgress).length}</strong></div>
      <div><span>{testing ? '未关闭缺陷' : '已逾期'}</span><strong>{testing ? scope.issues.filter(isOpen).length : taskQueues(tasks, today)[0].items.length}</strong></div>
    </section>
    <div className="ag-team">
      <Panel title={current.title === '缺陷' ? '迭代缺陷' : (choice ? choice.name + '的' : '') + label + '任务'}>
        <GroupTabs groups={groups} current={group} pick={setGroup} />
        <WorkRows rows={rows} scope={scope} today={today} open={open} />
      </Panel>
      <div className="ag-team-side">
        <Panel title={label + '人员'} action={choice ? <button className="ag-link" onClick={() => setPerson('')}>查看全部</button> : <span className="ag-muted">完成 / 总数</span>}>
          {people.map(owner => <button key={owner.id} className="ag-workload" aria-pressed={person === owner.id}
            onClick={() => { setPerson(person === owner.id ? '' : owner.id); setGroup(0) }}>
            <Person owners={[owner]} /><Meter rows={assigned(owner)} />
          </button>)}
          {!people.length ? <p className="ag-empty">暂无已分配任务</p> : null}
        </Panel>
        <Panel title={testing ? '待验证与验证中的需求' : '开发中的需求'}>
          {related.map(row => <button type="button" className="ag-related" key={row.id} onClick={() => open(row)}>
            <span>{row.title}</span><ChevronRight size={15} /></button>)}
          {!related.length ? <p className="ag-empty">暂无相关需求</p> : null}
        </Panel>
      </div>
    </div>
  </>
}

export function AgileView({ dimension, board, items, all, today, open, navigate, iterations, selectIteration, busy }: Props) {
  const scope = scopeFor(items, all)
  if (dimension === 'development' || dimension === 'testing') {
    return <DisciplinePanel key={dimension} dimension={dimension} scope={scope} open={open} today={today} />
  }
  if (dimension === 'requirements') return <Requirements scope={scope} open={open} today={today} navigate={navigate} />
  if (dimension === 'iteration') {
    return <>
      <div className="ag-pair">
        <Rhythm scope={scope} board={board} today={today} open={open} />
        <Review scope={scope} today={today} open={open} />
      </div>
      <Panel title="空间迭代" action={<span className="ag-muted">{iterations.length} 个迭代</span>}>
        <div className="ag-iterations">{iterations.map(iteration =>
          <button type="button" aria-pressed={iteration.id === board.iteration.id} key={iteration.id}
            disabled={busy} onClick={() => selectIteration(iteration.id)}>
            <Milestone size={17} aria-hidden /><strong>{iteration.title}</strong><span>{iteration.status || '未标记阶段'}</span>
          </button>)}</div>
      </Panel>
    </>
  }
  return <>
    <div className="ag-pair">
      <SprintSummary board={board} scope={scope} today={today} navigate={navigate} />
      <Rhythm scope={scope} board={board} today={today} open={open} />
    </div>
    <div className="ag-pair ag-second">
      <Review scope={scope} today={today} open={open} />
      <RiskSummary items={items} scope={scope} today={today} navigate={navigate} open={open} />
    </div>
    <Requirements preview scope={scope} open={open} today={today} navigate={navigate} />
  </>
}
