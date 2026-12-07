import { useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { getRisks, hasDates, sameSchedule, shortDate } from '../model'
import type { RequiredSchedule, Schedule, WorkItem } from '../model'
import { People } from './views'

const msPerDay = 86_400_000
type Edge = 'start' | 'end'
const edgeName = { start: '开始', end: '结束' } as const

function addDays(day: string, count: number) {
  return new Date(Date.parse(day) + count * msPerDay).toISOString().slice(0, 10)
}

function calendar(items: WorkItem[], iteration: Schedule, today: string) {
  const dates = items.flatMap(item => [item.schedule.start, item.schedule.end])
    .concat(iteration.start, iteration.end).filter((date): date is string => Boolean(date)).sort()
  let start = dates[0] ?? today
  const end = dates.at(-1) ?? addDays(today, 6)
  if (Date.parse(end) - Date.parse(start) > msPerDay * 180 && iteration.start) start = iteration.start
  const count = Math.max(1, Math.min(181, Math.round((Date.parse(end) - Date.parse(start)) / msPerDay) + 1))
  return Array.from({ length: count }, (_, index) => addDays(start, index))
}

function updateEdge(plan: RequiredSchedule, edge: Edge, date: string): RequiredSchedule {
  if (edge === 'start') return { start: date <= plan.end ? date : plan.end, end: plan.end }
  return { start: plan.start, end: date >= plan.start ? date : plan.start }
}

interface Drag {
  edge: Edge
  pointer: number
  result: RequiredSchedule
  firstDay: HTMLElement
  viewport: HTMLElement
}

interface BarProps {
  item: WorkItem
  days: string[]
  today: string
  busy: boolean
  open: (item: WorkItem) => void
  apply: (item: WorkItem, next: RequiredSchedule) => void
}

function ScheduleBar({ item, days, today, busy, open, apply }: BarProps) {
  const drag = useRef<Drag | null>(null)
  const [preview, setPreview] = useState<RequiredSchedule | null>(null)
  if (!hasDates(item.schedule)) {
    return <button className="timeline-message" onClick={() => open(item)}>排期不完整</button>
  }

  const original = item.schedule
  const plan = preview ?? original
  const last = days.at(-1)!
  if (plan.end < days[0] || plan.start > last) {
    return <button className="timeline-message" onClick={() => open(item)}>排期在时间轴外</button>
  }

  const start = days.indexOf(plan.start < days[0] ? days[0] : plan.start)
  const end = days.indexOf(plan.end > last ? last : plan.end)
  const risks = getRisks(item, today)
  const kind = item.stage === '已终止' ? 'ended' : item.stage === '已完成' ? 'done'
    : risks.some(risk => risk === '阻塞' || risk === '逾期' || risk === '节点延期') ? 'risk' : 'planned'
  const editable = item.editable && !busy

  function begin(event: PointerEvent<HTMLButtonElement>, edge: Edge) {
    if (event.button !== 0 || drag.current) return
    const viewport = event.currentTarget.closest<HTMLElement>('.gantt-viewport')
    const firstDay = viewport?.querySelector<HTMLElement>('.timeline-date')
    if (!viewport || !firstDay) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    event.currentTarget.focus({ preventScroll: true })
    drag.current = { edge, pointer: event.pointerId, result: original, viewport, firstDay }
    setPreview(original)
  }

  function nextAt(active: Drag, clientX: number) {
    const { left, width } = active.firstDay.getBoundingClientRect()
    const index = Math.max(0, Math.min(days.length - 1, Math.floor((clientX - left) / width)))
    return updateEdge(original, active.edge, days[index])
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const active = drag.current
    if (!active || event.pointerId !== active.pointer) return
    const { left, right } = active.viewport.getBoundingClientRect()
    if (event.clientX > right - 20) active.viewport.scrollLeft += 24
    if (event.clientX < left + 28) active.viewport.scrollLeft -= 24
    const next = nextAt(active, event.clientX)
    if (!sameSchedule(active.result, next)) {
      active.result = next
      setPreview(next)
    }
  }

  function finish(event: PointerEvent<HTMLButtonElement>, commit: boolean) {
    const active = drag.current
    if (!active || active.pointer !== event.pointerId) return
    drag.current = null
    setPreview(null)
    if (commit) {
      const next = nextAt(active, event.clientX)
      if (!sameSchedule(original, next)) apply(item, next)
    }
  }

  function handleKey(event: KeyboardEvent<HTMLButtonElement>, edge: Edge) {
    if (event.key === 'Escape' && drag.current) {
      const pointer = drag.current.pointer
      drag.current = null
      setPreview(null)
      if (event.currentTarget.hasPointerCapture(pointer)) event.currentTarget.releasePointerCapture(pointer)
      return
    }
    if (drag.current || event.altKey || event.ctrlKey || event.metaKey ||
        (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
    event.preventDefault()
    const index = days.indexOf(original[edge]) + (event.key === 'ArrowLeft' ? -1 : 1)
    if (days[index]) {
      const next = updateEdge(original, edge, days[index])
      if (!sameSchedule(original, next)) apply(item, next)
    }
  }

  const grip = (edge: Edge) =>
    <button type="button" className="timeline-grip" data-edge={edge}
      aria-label={'调整 ' + item.title + ' 的计划' + edgeName[edge] + '日'}
      title={'拖动调整' + edgeName[edge] + '日'}
      onPointerDown={event => begin(event, edge)} onPointerMove={move}
      onPointerUp={event => finish(event, true)}
      onPointerCancel={event => finish(event, false)} onLostPointerCapture={event => finish(event, false)}
      onKeyDown={event => handleKey(event, edge)} />

  return <div className="timeline-bar" data-kind={kind} data-editable={editable}
    data-preview={Boolean(preview)} data-work-item={item.id} style={{ gridColumn: (start + 2) + ' / ' + (end + 3) }}>
    {editable && original.start >= days[0] ? grip('start') : null}
    <button type="button" className="timeline-bar-open" onClick={() => open(item)}
      aria-label={'查看 ' + item.title + '，计划 ' + plan.start + ' 至 ' + plan.end}>
      {shortDate(plan.start)}{plan.start !== plan.end ? '–' + shortDate(plan.end) : ''}
    </button>
    {editable && original.end <= last ? grip('end') : null}
  </div>
}

interface GanttProps {
  all: WorkItem[]
  items: WorkItem[]
  iteration: Schedule
  today: string
  busy: boolean
  drafts: number
  open: (item: WorkItem) => void
  apply: BarProps['apply']
  sync: () => void
  discard: () => void
}

export function Gantt({ all, items, iteration, today, busy, drafts, open, apply, sync, discard }: GanttProps) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const matched = new Set(items.map(item => item.id))
  const children = new Map<string, WorkItem[]>()
  for (const item of items) {
    if (item.kind !== '任务' || !item.parentId) continue
    const group = children.get(item.parentId) ?? []
    group.push(item)
    children.set(item.parentId, group)
  }
  const parents = all.filter(item => item.kind === '需求' && (matched.has(item.id) || children.has(item.id)))
  const seenParents = new Set(parents.map(item => item.id))
  const unlinked = items.filter(item => item.kind !== '需求' && (!item.parentId || !seenParents.has(item.parentId)))
  const scheduled = items.filter(item => hasDates(item.schedule)).length
  const days = calendar(all, iteration, today)
  const todayIndex = days.indexOf(today)
  const toggle = (id: string) => setCollapsed(before => {
    const next = new Set(before)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const toggles = parents.filter(item => children.has(item.id))
  const backgrounds = days.map((day, index) => {
    const weekday = new Date(day).getUTCDay()
    return <span key={day} className="timeline-cell" data-weekend={weekday === 0 || weekday === 6}
      style={{ gridColumn: index + 2 }} aria-hidden />
  })

  function row(item: WorkItem, level: string, childCount = 0) {
    const context = !matched.has(item.id)
    const isCollapsed = collapsed.has(item.id)
    return <div key={item.id} className="timeline-row" data-level={level} data-item={item.id}>
      <div className="timeline-label">
        {level === 'parent' ? childCount
          ? <Button type="button" variant="ghost" size="icon-xs" aria-expanded={!isCollapsed}
              aria-controls={'children-' + item.id} aria-label={item.title + '的子任务'} onClick={() => toggle(item.id)}>
              {isCollapsed ? <ChevronRight /> : <ChevronDown />}
            </Button> : <span className="tree-spacer" /> : null}
        <div className="min-w-0">
          <div className="timeline-meta"><span>{item.kind}</span><People item={item} />
            <span>{context ? '上级需求' : item.stage}</span>{childCount ? <span>{childCount} 项任务</span> : null}
          </div>
          <button className="timeline-title" type="button" onClick={() => open(item)}>{item.title}</button>
        </div>
      </div>
      {backgrounds}
      {todayIndex >= 0 ? <span className="timeline-now" style={{ gridColumn: todayIndex + 2 }} aria-hidden /> : null}
      {context ? null : <ScheduleBar item={item} days={days} today={today} busy={busy} open={open} apply={apply} />}
    </div>
  }

  return <Card className="gantt-card">
    <div className="gantt-heading">
      <div><h2>排期时间轴</h2><p className="caption">已排期 {scheduled} 项 · 排期不完整 {items.length - scheduled} 项</p></div>
      <div className="flex flex-wrap gap-2">
        {toggles.length ? <>
          <Button variant="outline" size="sm" onClick={() => setCollapsed(new Set())}>展开全部</Button>
          <Button variant="outline" size="sm" onClick={() => setCollapsed(new Set(toggles.map(item => item.id)))}>折叠全部</Button>
        </> : null}
        {drafts ? <>
          <Button variant="ghost" size="sm" onClick={discard} disabled={busy}>放弃本地调整</Button>
          <Button size="sm" onClick={sync} disabled={busy}>{busy ? '正在写回…' : '写回飞书 · ' + drafts + ' 项'}</Button>
        </> : null}
      </div>
    </div>
    <div className="gantt-description">
      <p>拖动需求或任务的时间条两端。松开后应用到看板。</p>
      <span><i className="legend-plan" />计划</span><span><i className="legend-done" />已完成</span>
      <span><i className="legend-risk" />风险</span><span><i className="legend-date" />快照日期</span>
    </div>
    {items.length ? <section className="gantt-viewport" aria-label="迭代排期时间轴" tabIndex={0}
      style={{ '--days': days.length } as CSSProperties}>
      <div className="timeline-row timeline-header">
        <span className="timeline-label">工作项 / 责任人</span>
        {days.map((day, index) => {
          const weekday = new Date(day).getUTCDay()
          return <span key={day} data-day={day} data-today={day === today} data-weekend={weekday === 0 || weekday === 6}
            style={{ gridColumn: index + 2 }} className="timeline-date">{shortDate(day)}</span>
        })}
      </div>
      {parents.map(item => {
        const group = children.get(item.id) ?? []
        return <section key={item.id} className="timeline-group" aria-label={item.title}>
          {row(item, 'parent', group.length)}
          {group.length ? <div id={'children-' + item.id} hidden={collapsed.has(item.id)}>
            {group.map(task => row(task, 'child'))}
          </div> : null}
        </section>
      })}
      {unlinked.map(item => row(item, 'standalone'))}
    </section> : <p className="empty">没有符合条件的工作项。</p>}
  </Card>
}
