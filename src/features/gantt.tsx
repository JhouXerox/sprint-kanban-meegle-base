import { useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { ArrowDown, ArrowUp, CalendarDays, Check, ChevronDown, ChevronsDownUp, ChevronsUpDown, Copy, ListFilter, Play, TriangleAlert, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getRisks, hasDates, needsSchedule, sameSchedule, shortDate, workInProgress } from '../model'
import type { Owner, RequirementRole, RequiredSchedule, Schedule, WorkItem } from '../model'
import { GanttColumnWidth } from './gantt-column-width'
import { copyGanttImage } from './gantt-screenshot'
import { People } from './views'
import { StageBadge, UnscheduledBadge } from './work-status'

const msPerDay = 86_400_000
const weekdays = ['日', '一', '二', '三', '四', '五', '六']
const iterationPaddingDays = 15
const dragThresholdPx = 4
const titleOrder = new Intl.Collator('zh-CN', { numeric: true })
const displayedPoints = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 6 })
const preferenceKey = 'sprint-kanban:gantt-review-v1'
const reviewDays = 7
const orderOptions = [
  { value: 'name', label: '按名称' },
  { value: 'start', label: '按计划开始' },
  { value: 'end', label: '按计划结束' },
] as const
const checkOptions = [
  { value: 'all', label: '全部工作项' },
  { value: 'attention', label: '全部待点检' },
  { value: 'overdue', label: '已逾期' },
  { value: 'today', label: '今日到期' },
  { value: 'upcoming', label: '未来 7 天到期' },
] as const
const roleControls = [
  { role: 'backend', label: '后端人员' },
  { role: 'testing', label: '测试人员' },
] as const
type OrderKey = typeof orderOptions[number]['value']
type CheckScope = typeof checkOptions[number]['value']
type CheckStatus = Exclude<CheckScope, 'all' | 'attention'>
interface GanttPreferences {
  order: OrderKey
  descending: boolean
  check: CheckScope
  backend: string
  testing: string
}
type Edge = 'start' | 'end'
type DragMode = Edge | 'move'
const edgeName = { start: '开始', end: '结束' } as const

function byName(a: WorkItem, b: WorkItem) {
  return titleOrder.compare(a.title, b.title) || a.id.localeCompare(b.id)
}

function readPreferences(): GanttPreferences {
  const defaults: GanttPreferences = { order: 'name', descending: false, check: 'all', backend: 'all', testing: 'all' }
  try {
    const saved = JSON.parse(window.localStorage.getItem(preferenceKey) || 'null') as Partial<GanttPreferences> | null
    if (!saved) return defaults
    return {
      order: orderOptions.find(option => option.value === saved.order)?.value ?? defaults.order,
      descending: saved.descending === true,
      check: checkOptions.find(option => option.value === saved.check)?.value ?? defaults.check,
      backend: typeof saved.backend === 'string' ? saved.backend : defaults.backend,
      testing: typeof saved.testing === 'string' ? saved.testing : defaults.testing,
    }
  } catch {
    return defaults
  }
}

function requirementPeople(requirements: Iterable<WorkItem>, role: RequirementRole) {
  const people = new Map<string, Owner>()
  for (const requirement of requirements) {
    for (const member of requirement.requirementRoles?.[role] ?? []) people.set(member.id, member)
  }
  return [...people.values()].sort((a, b) => titleOrder.compare(a.name, b.name) || a.id.localeCompare(b.id))
}

function checkStatus(item: WorkItem, today: string, endOfReview: string): CheckStatus | undefined {
  const due = item.schedule.end
  if (item.kind !== '任务' || item.stage === '已完成' || item.stage === '已终止' || item.status === '已终止' || !due) return
  if (due < today) return 'overdue'
  if (due === today) return 'today'
  if (due <= endOfReview) return 'upcoming'
}

function compareDates(a: string | null, b: string | null, descending: boolean) {
  if (a === b) return 0
  if (!a) return 1
  if (!b) return -1
  return a.localeCompare(b) * (descending ? -1 : 1)
}

function addDays(day: string, count: number) {
  return new Date(Date.parse(day) + count * msPerDay).toISOString().slice(0, 10)
}

function calendar(items: WorkItem[], iteration: Schedule, today: string) {
  if (hasDates(iteration)) {
    const start = addDays(iteration.start, -iterationPaddingDays)
    const end = addDays(iteration.end, iterationPaddingDays)
    const count = Math.round((Date.parse(end) - Date.parse(start)) / msPerDay) + 1
    return Array.from({ length: count }, (_, index) => addDays(start, index))
  }
  const dates = items.flatMap(item => [item.schedule.start, item.schedule.end])
    .concat(iteration.start, iteration.end).filter((date): date is string => Boolean(date)).sort()
  const start = dates[0] ?? today
  const end = dates.at(-1) ?? addDays(today, 6)
  const count = Math.max(1, Math.min(181, Math.round((Date.parse(end) - Date.parse(start)) / msPerDay) + 1))
  return Array.from({ length: count }, (_, index) => addDays(start, index))
}

function updateEdge(plan: RequiredSchedule, edge: Edge, date: string): RequiredSchedule {
  if (edge === 'start') return { start: date <= plan.end ? date : plan.end, end: plan.end }
  return { start: plan.start, end: date >= plan.start ? date : plan.start }
}

function moveLimits(plan: RequiredSchedule, days: string[]) {
  const distance = (to: string, from: string) => Math.round((Date.parse(to) - Date.parse(from)) / msPerDay)
  return {
    min: Math.min(0, distance(days[0], plan.start)),
    max: Math.max(0, distance(days.at(-1)!, plan.end)),
  }
}

function movePlan(plan: RequiredSchedule, offset: number, limits: ReturnType<typeof moveLimits>): RequiredSchedule {
  const shift = Math.max(limits.min, Math.min(limits.max, offset))
  return { start: addDays(plan.start, shift), end: addDays(plan.end, shift) }
}

function barStyle(start: number, end: number): CSSProperties {
  return {
    left: 'calc(' + start + ' * var(--gantt-day-width) + 3px)',
    width: 'calc(' + (end - start + 1) + ' * var(--gantt-day-width) - 6px)',
  }
}

interface Timeline {
  firstDay: HTMLElement
  viewport: HTMLElement
}

function timelineFor(element: HTMLElement): Timeline | null {
  const viewport = element.closest<HTMLElement>('.gantt-viewport')
  const firstDay = viewport?.querySelector<HTMLElement>('.timeline-date')
  return viewport && firstDay ? { viewport, firstDay } : null
}

function dayIndexAt(timeline: Timeline, clientX: number, count: number) {
  const { left, width } = timeline.firstDay.getBoundingClientRect()
  return Math.max(0, Math.min(count - 1, Math.floor((clientX - left) / width)))
}

function scrollDuringDrag(timeline: Timeline, clientX: number) {
  const { left, right } = timeline.viewport.getBoundingClientRect()
  const labelRight = timeline.viewport.querySelector('.timeline-header .timeline-label')?.getBoundingClientRect().right ?? left
  if (clientX > right - 20) timeline.viewport.scrollLeft += 24
  else if (clientX < labelRight + 12) timeline.viewport.scrollLeft -= 24
}

interface Drag {
  mode: DragMode
  pointer: number
  result: RequiredSchedule
  timeline: Timeline
  anchor: number
  originX: number
  timelineLeft: number
  moved: boolean
}

interface BarProps {
  item: WorkItem
  days: string[]
  today: string
  busy: boolean
  drafted: boolean
  open: (item: WorkItem) => void
  apply: (item: WorkItem, next: RequiredSchedule) => void
}

interface RangeDrag {
  pointer: number
  timeline: Timeline
  anchor: number
  originX: number
  moved: boolean
}

interface DragPoint { x: number; y: number; barOffset?: number }

function DragTooltip({ start, end, point }: RequiredSchedule & { point: DragPoint }) {
  const span = Math.round((Date.parse(end) - Date.parse(start)) / msPerDay) + 1
  return createPortal(<div aria-hidden className="drag-tooltip"
    style={{ display: 'block', left: 'min(' + (point.x + 14) + 'px, calc(100vw - 162px))', top: point.y + 12 }}>
    {shortDate(start)} – {shortDate(end)}（{span} 天）
  </div>, document.body)
}

function UnscheduledRange({ item, days, open, apply }: Pick<BarProps, 'item' | 'days' | 'open' | 'apply'>) {
  const drag = useRef<RangeDrag | null>(null)
  const suppressClick = useRef(false)
  const [range, setRange] = useState<{ start: number; end: number; point: DragPoint } | null>(null)

  function begin(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || drag.current) return
    const timeline = timelineFor(event.currentTarget)
    if (!timeline) return
    event.preventDefault()
    event.currentTarget.focus({ preventScroll: true })
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = {
      pointer: event.pointerId, timeline, anchor: dayIndexAt(timeline, event.clientX, days.length),
      originX: event.clientX, moved: false,
    }
    suppressClick.current = false
  }

  function rangeAt(active: RangeDrag, clientX: number) {
    const index = dayIndexAt(active.timeline, clientX, days.length)
    if (index !== active.anchor || Math.abs(clientX - active.originX) >= dragThresholdPx) active.moved = true
    return { start: Math.min(index, active.anchor), end: Math.max(index, active.anchor) }
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const active = drag.current
    if (!active) {
      const timeline = timelineFor(event.currentTarget)
      if (timeline) event.currentTarget.style.setProperty('--hover-day', String(dayIndexAt(timeline, event.clientX, days.length)))
      return
    }
    if (event.pointerId !== active.pointer) return
    scrollDuringDrag(active.timeline, event.clientX)
    const next = rangeAt(active, event.clientX)
    if (active.moved) setRange({ ...next, point: { x: event.clientX, y: event.clientY } })
  }

  function cancel() {
    drag.current = null
    suppressClick.current = true
    setRange(null)
  }

  function finish(event: PointerEvent<HTMLButtonElement>, commit: boolean) {
    const active = drag.current
    if (!active || active.pointer !== event.pointerId) return
    if (!commit) return cancel()
    const next = rangeAt(active, event.clientX)
    drag.current = null
    suppressClick.current = active.moved
    setRange(null)
    if (active.moved) apply(item, { start: days[next.start], end: days[next.end] })
  }

  return <>
    <button type="button" className="timeline-range-target" data-selecting={Boolean(range)}
      aria-label={'拖选 ' + item.title + ' 的排期。按回车打开详情'}
      onPointerDown={begin} onPointerMove={move} onPointerUp={event => finish(event, true)}
      onPointerCancel={event => finish(event, false)} onLostPointerCapture={event => finish(event, false)}
      onKeyDown={event => {
        const active = drag.current
        if (event.key !== 'Escape' || !active) return
        event.preventDefault()
        cancel()
        if (event.currentTarget.hasPointerCapture(active.pointer)) event.currentTarget.releasePointerCapture(active.pointer)
      }}
      onClick={event => {
        if (!suppressClick.current || event.detail === 0) open(item)
        suppressClick.current = false
      }} />
    {range ? <>
      <span className="timeline-bar gantt-bar timeline-range-preview is-preview" data-preview="true"
        style={barStyle(range.start, range.end)}>
        {shortDate(days[range.start])}{range.start === range.end ? '' : '–' + shortDate(days[range.end])}
      </span>
      <DragTooltip start={days[range.start]} end={days[range.end]} point={range.point} />
    </> : null}
  </>
}

function ScheduleBar({ item, days, today, busy, drafted, open, apply }: BarProps) {
  const drag = useRef<Drag | null>(null)
  const suppressClick = useRef(false)
  const [preview, setPreview] = useState<RequiredSchedule | null>(null)
  const [point, setPoint] = useState<DragPoint | null>(null)
  if (!hasDates(item.schedule)) {
    return item.editable && !busy
      ? <UnscheduledRange item={item} days={days} open={open} apply={apply} />
      : null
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
  const atRisk = risks.some(risk => risk === '阻塞' || risk === '逾期' || risk === '节点延期')
  const kind = item.stage === '已终止' ? 'dashed' : item.stage === '已完成' ? 'done'
    : atRisk ? 'risk' : workInProgress(item) ? 'active' : 'planned'
  const BarIcon = kind === 'done' ? Check : kind === 'active' ? Play : kind === 'risk' ? TriangleAlert : null
  const editable = item.editable && !busy
  const limits = moveLimits(original, days)
  const movable = editable && (limits.min < 0 || limits.max > 0)

  function begin(event: PointerEvent<HTMLButtonElement>, mode: DragMode) {
    if (event.button !== 0 || drag.current) return
    const timeline = timelineFor(event.currentTarget)
    if (!timeline) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    event.currentTarget.focus({ preventScroll: true })
    drag.current = {
      mode, pointer: event.pointerId, result: original, timeline,
      anchor: dayIndexAt(timeline, event.clientX, days.length), originX: event.clientX, moved: mode !== 'move',
      timelineLeft: timeline.firstDay.getBoundingClientRect().left,
    }
    if (mode === 'move') suppressClick.current = false
    else {
      setPreview(original)
      setPoint({ x: event.clientX, y: event.clientY })
    }
  }

  function nextAt(active: Drag, clientX: number) {
    const day = dayIndexAt(active.timeline, clientX, days.length)
    if (active.mode === 'move') return movePlan(original, day - active.anchor, limits)
    const from = days.indexOf(original[active.mode])
    const edge = Math.max(0, Math.min(days.length - 1, from + day - active.anchor))
    return updateEdge(original, active.mode, days[edge])
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const active = drag.current
    if (!active || event.pointerId !== active.pointer) return
    if (!active.moved && Math.abs(event.clientX - active.originX) < dragThresholdPx) return
    active.moved = true
    scrollDuringDrag(active.timeline, event.clientX)
    const next = nextAt(active, event.clientX)
    let barOffset = 0
    if (active.mode === 'move') {
      const { width, left } = active.timeline.firstDay.getBoundingClientRect()
      const rawMove = event.clientX - active.originX + active.timelineLeft - left
      const clamped = Math.max(limits.min * width, Math.min(limits.max * width, rawMove))
      const wholeDays = (Date.parse(next.start) - Date.parse(original.start)) / msPerDay
      barOffset = clamped - wholeDays * width
    }
    setPoint({ x: event.clientX, y: event.clientY, barOffset })
    if (active.result === original || !sameSchedule(active.result, next)) {
      active.result = next
      setPreview(next)
    }
  }

  function finish(event: PointerEvent<HTMLButtonElement>, commit: boolean) {
    const active = drag.current
    if (!active || active.pointer !== event.pointerId) return
    drag.current = null
    setPreview(null)
    if (commit && Math.abs(event.clientX - active.originX) >= dragThresholdPx) active.moved = true
    if (active.mode === 'move') suppressClick.current = active.moved || !commit
    if (commit && active.moved) {
      const next = nextAt(active, event.clientX)
      if (!sameSchedule(original, next)) apply(item, next)
    }
  }

  function handleKey(event: KeyboardEvent<HTMLButtonElement>, mode: DragMode) {
    if (event.key === 'Escape' && drag.current) {
      event.preventDefault()
      const pointer = drag.current.pointer
      if (drag.current.mode === 'move') suppressClick.current = true
      drag.current = null
      setPreview(null)
      if (event.currentTarget.hasPointerCapture(pointer)) event.currentTarget.releasePointerCapture(pointer)
      return
    }
    if (drag.current || event.altKey || event.ctrlKey || event.metaKey ||
        (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
    event.preventDefault()
    const offset = event.key === 'ArrowLeft' ? -1 : 1
    const date = mode === 'move' ? undefined : days[days.indexOf(original[mode]) + offset]
    const next = mode === 'move' ? movePlan(original, offset, limits)
      : date ? updateEdge(original, mode, date) : original
    if (!sameSchedule(original, next)) apply(item, next)
  }

  const grip = (edge: Edge) =>
    <button type="button" className={'timeline-grip bar-handle bar-handle-' + (edge === 'start' ? 'left' : 'right')} data-edge={edge}
      aria-label={'调整 ' + item.title + ' 的计划' + edgeName[edge] + '日'}
      title={'拖动调整' + edgeName[edge] + '日'}
      onPointerDown={event => begin(event, edge)} onPointerMove={move}
      onPointerUp={event => finish(event, true)}
      onPointerCancel={event => finish(event, false)} onLostPointerCapture={event => finish(event, false)}
      onKeyDown={event => handleKey(event, edge)} />

  const style = barStyle(start, end)
  if (preview && point?.barOffset) style.translate = point.barOffset + 'px'
  const duration = Math.round((Date.parse(plan.end) - Date.parse(plan.start)) / msPerDay) + 1
  const barText = duration <= 2 ? duration + ' 天' : shortDate(plan.start) + '–' + shortDate(plan.end)
  return <div className={'timeline-bar gantt-bar' + (drafted ? ' is-draft' : '') + (preview ? ' is-dragging' : '')}
    data-kind={kind} data-editable={editable} data-preview={Boolean(preview)} data-work-item={item.id} style={style}>
    {editable && original.start >= days[0] ? grip('start') : null}
    <button type="button" className="timeline-bar-open" data-movable={movable}
      title={plan.start + ' 至 ' + plan.end + (movable ? ' · 拖动平移，单击查看详情' : '')}
      aria-label={'查看 ' + item.title + '，' + item.stage + '，计划 ' + plan.start + ' 至 ' + plan.end + (movable ? '，可平移' : '')}
      onPointerDown={movable ? event => begin(event, 'move') : undefined}
      onPointerMove={movable ? move : undefined}
      onPointerUp={movable ? event => finish(event, true) : undefined}
      onPointerCancel={movable ? event => finish(event, false) : undefined}
      onLostPointerCapture={movable ? event => finish(event, false) : undefined}
      onKeyDown={movable ? event => handleKey(event, 'move') : undefined}
      onClick={event => {
        if (!suppressClick.current || event.detail === 0) open(item)
        suppressClick.current = false
      }}>
      {BarIcon && end > start ? <BarIcon size={13} strokeWidth={2.6} aria-hidden /> : null}
      <span>{barText}</span>
    </button>
    {editable && original.end <= last ? grip('end') : null}
    {preview && point ? <DragTooltip start={plan.start} end={plan.end} point={point} /> : null}
  </div>
}

interface GanttProps {
  all: WorkItem[]
  items: WorkItem[]
  iteration: Schedule
  iterationTitle: string
  today: string
  busy: boolean
  draftIds: ReadonlySet<string>
  focusItem?: string
  open: (item: WorkItem) => void
  apply: BarProps['apply']
  sync: () => void
  discard: () => void
}

export function Gantt({ all, items, iteration, iterationTitle, today, busy, draftIds, focusItem, open, apply, sync, discard }: GanttProps) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const [preferences, setPreferences] = useState(() => {
    const saved = readPreferences()
    return focusItem ? { ...saved, check: 'all' as const, backend: 'all', testing: 'all' } : saved
  })
  const [copying, setCopying] = useState(false)
  const [showFilters, setShowFilters] = useState(() =>
    preferences.check !== 'all' || preferences.backend !== 'all' || preferences.testing !== 'all')
  const [copyStatus, setCopyStatus] = useState('')
  const panel = useRef<HTMLElement>(null)
  const viewport = useRef<HTMLElement>(null)
  const editedRow = useRef<{ id: string; top: number } | null>(null)
  function applyRange(item: WorkItem, next: RequiredSchedule) {
    const row = viewport.current?.querySelector<HTMLElement>('[data-item="' + item.id + '"]')
    if (row && order !== 'name') editedRow.current = { id: item.id, top: row.getBoundingClientRect().top }
    apply(item, next)
  }
  const iterationStart = hasDates(iteration) ? iteration.start : null
  const afterIteration = hasDates(iteration) ? addDays(iteration.end, 1) : null
  function scrollToIteration() {
    const chart = viewport.current
    const label = chart?.querySelector('.timeline-header .timeline-label')
    const start = chart?.querySelector('[data-iteration-start="true"]')
    if (!chart || !label || !start) return
    chart.scrollLeft += start.getBoundingClientRect().left - label.getBoundingClientRect().right
  }
  function scrollToToday() {
    const chart = viewport.current
    const label = chart?.querySelector('.timeline-header .timeline-label')
    const date = chart?.querySelector('.timeline-date.is-today')
    if (!chart || !label || !date) return
    const bounds = date.getBoundingClientRect()
    const left = label.getBoundingClientRect().right
    const width = chart.getBoundingClientRect().right - left
    chart.scrollLeft += bounds.left - left - Math.max(0, (width - bounds.width) / 2)
  }
  function changePreferences(next: GanttPreferences) {
    setPreferences(next)
    setCopyStatus('')
    try {
      window.localStorage.setItem(preferenceKey, JSON.stringify(next))
    } catch {
      // The current view can still change its order and filters.
    }
  }

  const { order, descending, check } = preferences
  const requirements = new Map(all.filter(item => item.kind === '需求').map(item => [item.id, item]))
  const roleOptions = roleControls.map(control => {
    const people = requirementPeople(requirements.values(), control.role)
    const selected = preferences[control.role]
    return { ...control, people, selected: people.some(person => person.id === selected) ? selected : 'all' }
  })
  const activeRoles = roleOptions.filter(control => control.selected !== 'all')
  const roleScoped = activeRoles.length ? items.filter(item => {
    const requirement = item.kind === '需求' ? item : requirements.get(item.parentId ?? '')
    return activeRoles.every(({ role, selected }) => requirement?.requirementRoles?.[role].some(person => person.id === selected))
  }) : items
  const endOfReview = addDays(today, reviewDays)
  const reviewStatus = new Map<string, CheckStatus>()
  for (const item of roleScoped) {
    const status = checkStatus(item, today, endOfReview)
    if (status) reviewStatus.set(item.id, status)
  }
  const shown = check === 'all' ? roleScoped : roleScoped.filter(item => {
    const status = reviewStatus.get(item.id)
    return check === 'attention' ? Boolean(status) : status === check
  })
  const hasRows = shown.length > 0

  async function copyLongScreenshot() {
    if (!panel.current || copying || !hasRows) return
    setCopying(true)
    setCopyStatus('')
    try {
      const result = await copyGanttImage(panel.current, iterationTitle)
      setCopyStatus(result === 'copied' ? '长截图已复制，可直接粘贴。' : '剪贴板不可用，已下载 PNG。')
    } catch (error) {
      setCopyStatus(error instanceof Error ? error.message : '生成长截图失败。')
    } finally {
      setCopying(false)
    }
  }

  useLayoutEffect(() => {
    if (!hasRows) return
    scrollToIteration()
    if (!focusItem) return
    const row = [...(viewport.current?.querySelectorAll<HTMLElement>('[data-item]') ?? [])]
      .find(element => element.dataset.item === focusItem)
    const title = row?.querySelector<HTMLElement>('.gantt-item-title')
    const bar = row?.querySelector<HTMLElement>('.timeline-bar')
    const chart = viewport.current
    const label = row?.querySelector<HTMLElement>('.timeline-label')
    if (bar && chart && label) {
      const left = label.getBoundingClientRect().right
      const width = chart.getBoundingClientRect().right - left
      const bounds = bar.getBoundingClientRect()
      chart.scrollLeft += bounds.left - left - Math.max(0, (width - bounds.width) / 2)
    }
    title?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    title?.focus({ preventScroll: true })
  }, [iterationStart, focusItem, hasRows])
  useLayoutEffect(() => {
    const previous = editedRow.current
    const chart = viewport.current
    if (!previous || !chart) return
    editedRow.current = null
    const row = chart.querySelector<HTMLElement>('[data-item="' + previous.id + '"]')
    if (row) chart.scrollTop += row.getBoundingClientRect().top - previous.top
  }, [all])
  const matched = new Set(shown.map(item => item.id))
  const children = new Map<string, WorkItem[]>()
  for (const item of shown) {
    if (item.kind !== '任务' || !item.parentId) continue
    const group = children.get(item.parentId) ?? []
    group.push(item)
    children.set(item.parentId, group)
  }
  function itemOrder(a: WorkItem, b: WorkItem) {
    if (order === 'name') return byName(a, b) * (descending ? -1 : 1)
    return compareDates(a.schedule[order], b.schedule[order], descending) || byName(a, b)
  }
  const parents = [...requirements.values()].filter(item => matched.has(item.id) || children.has(item.id))
  const groupDates = new Map<string, string>()
  if (order !== 'name') {
    for (const parent of parents) {
      let first = matched.has(parent.id) ? parent.schedule[order] : null
      if (!first) {
        for (const child of children.get(parent.id) ?? []) {
          const day = child.schedule[order]
          if (day && (!first || day < first)) first = day
        }
      }
      if (first) groupDates.set(parent.id, first)
    }
  }
  const seenParents = new Set(parents.map(item => item.id))
  const unlinked = shown.filter(item => item.kind !== '需求' && (!item.parentId || !seenParents.has(item.parentId)))
  const topRows = [...parents, ...unlinked].sort((a, b) => {
    if (order === 'name') return itemOrder(a, b)
    const date = (item: WorkItem) => seenParents.has(item.id) ? groupDates.get(item.id) ?? null : item.schedule[order]
    return compareDates(date(a), date(b), descending) || byName(a, b)
  })
  const scheduledScope = shown.filter(item => item.stage !== '已终止')
  const scheduled = scheduledScope.filter(item => hasDates(item.schedule)).length
  const awaitingPlan = shown.filter(needsSchedule).length
  const days = calendar(all, iteration, today)
  const outsideIteration = (day: string) => Boolean(iterationStart && afterIteration && (day < iterationStart || day >= afterIteration))
  const dayStyle = (day: string) => {
    const weekday = new Date(day).getUTCDay()
    return (outsideIteration(day) ? ' is-outside' : '') + (weekday === 0 || weekday === 6 ? ' is-weekend' : '') +
      (day === today ? ' is-today' : '') + (day === iterationStart ? ' is-iter-start' : '') +
      (day === iteration.end ? ' is-iter-end' : '')
  }
  const toggle = (id: string) => setCollapsed(before => {
    const next = new Set(before)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const toggles = parents.filter(item => children.has(item.id))
  const allCollapsed = toggles.every(item => collapsed.has(item.id))
  const filterCount = activeRoles.length + Number(check !== 'all')
  const backgrounds = days.map(day => <span key={day} className={'gantt-day-cell' + dayStyle(day)} aria-hidden />)

  function row(item: WorkItem, level: string, childCount = 0) {
    const context = !matched.has(item.id)
    const isCollapsed = collapsed.has(item.id)
    const unscheduled = needsSchedule(item)
    const risks = getRisks(item, today).filter(risk => risk !== '排期不完整')
    const status = reviewStatus.get(item.id)
    const dueLabel = status === 'today' ? '今日到期' : status === 'upcoming' ? '计划结束 ' + shortDate(item.schedule.end) : null
    return <div key={item.id} className={'gantt-row timeline-row ' + (level === 'child' ? 'is-task' : 'is-req')} data-level={level} data-item={item.id}>
      <div className="gantt-sticky-col timeline-label">
        {level === 'parent' ? childCount
          ? <button type="button" className={'expand-btn' + (isCollapsed ? ' is-collapsed' : '')} aria-expanded={!isCollapsed}
              aria-controls={'children-' + item.id} aria-label={item.title + '的子任务'} onClick={() => toggle(item.id)}>
              <ChevronDown aria-hidden />
            </button> : <span className="expand-spacer" /> : null}
        <div className="gantt-item-info">
          <button className="gantt-item-title timeline-title" type="button" title={item.title} onClick={() => open(item)}>{item.title}</button>
          <div className="gantt-item-meta">
            {context ? <span>上级需求</span> : <StageBadge stage={item.stage} />}
            {!context && unscheduled ? <UnscheduledBadge /> : null}
            <span className="gantt-code">#{item.id}</span><span>{item.kind}</span>
            <span className="gantt-owner"><People item={item} /></span>
            {childCount ? <span>· {childCount} 项任务</span> : null}
            {item.estimate ? <span className="gantt-estimate" data-estimate-source={item.estimate.source}>
              {item.estimate.source === 'nodes' ? '节点估分合计' : '估分'} {displayedPoints.format(item.estimate.points)}
            </span> : null}
            {!context && risks.length ? <span className="gantt-risk">{risks.join('、')}</span> : null}
            {check !== 'all' && dueLabel ? <span className="gantt-due-label" data-check-status={status}>{dueLabel}</span> : null}
          </div>
        </div>
      </div>
      <div className="gantt-cells">
        {backgrounds}
        {!context && unscheduled ? <span className="gantt-unplanned-lane" aria-hidden /> : null}
        <ScheduleBar item={item} days={days} today={today} busy={busy} drafted={draftIds.has(item.id)} open={open} apply={applyRange} />
      </div>
    </div>
  }

  return <section ref={panel} className="gantt-panel">
    <div className="gantt-panel-header">
      <div className="gantt-head-left">
        <div className="gantt-panel-title"><h2>排期时间轴</h2>
          {draftIds.size ? <span className="draft-pill">本地草稿 {draftIds.size} 处调整</span> : null}
        </div>
        <p className="gantt-panel-sub">已排期 {scheduled} 项 · 待排期 {awaitingPlan} 项
          {shown.length > scheduledScope.length ? ' · 已终止 ' + (shown.length - scheduledScope.length) + ' 项' : ''}
          {iterationStart ? ' · 迭代前后各 15 天（' + shortDate(days[0]) + '–' + shortDate(days.at(-1)!) + '）' : ''}
        </p>
      </div>
      <div className="gantt-head-actions">
        {toggles.length ? <Button variant="outline" className="btn-secondary" aria-label={allCollapsed ? '展开全部' : '折叠全部'}
          title={allCollapsed ? '展开全部' : '折叠全部'} onClick={() => setCollapsed(allCollapsed ? new Set() : new Set(toggles.map(item => item.id)))}>
          {allCollapsed ? <ChevronsUpDown /> : <ChevronsDownUp />}
        </Button> : null}
        {days.includes(today) ? <Button variant="outline" className="btn-secondary" onClick={scrollToToday}><CalendarDays />今天</Button> : null}
        {iterationStart ? <Button variant="outline" className="btn-secondary" aria-label="回到迭代开始" onClick={scrollToIteration}>迭代开始</Button> : null}
        <Button className="btn-secondary" variant="outline" aria-expanded={showFilters} aria-controls="gantt-filters" onClick={() => setShowFilters(!showFilters)}>
          <ListFilter />排序与筛选{filterCount ? ' · ' + filterCount : ''}
        </Button>
        <Button type="button" variant="outline" className="btn-secondary" onClick={() => void copyLongScreenshot()} disabled={!hasRows || copying}>
          <Copy aria-hidden />{copying ? '正在生成长截图…' : '复制长截图'}
        </Button>
        {draftIds.size ? <Button variant="outline" className="btn-secondary" onClick={discard} disabled={busy}><Undo2 />放弃本地调整</Button> : null}
        <Button className="btn-primary" onClick={sync} disabled={busy || !draftIds.size}>
          {busy && draftIds.size ? '正在写回 ' + draftIds.size + ' 项…' : '写回飞书'}
        </Button>
      </div>
    </div>
    <p className="gantt-copy-status" role="status">{copyStatus}</p>
    <div className="gantt-view-tools" id="gantt-filters" hidden={!showFilters}>
      <label className="gantt-view-field">
        <span>排序</span>
        <Select value={order} onValueChange={value => changePreferences({ ...preferences, order: value as OrderKey })}>
          <SelectTrigger className="select-input" aria-label="排序方式"><SelectValue /></SelectTrigger>
          <SelectContent>{orderOptions.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
        </Select>
      </label>
      <Button type="button" variant="outline" className="btn-secondary gantt-direction" aria-label={'当前为' + (descending ? '降序' : '升序') + '，切换排序方向'}
        onClick={() => changePreferences({ ...preferences, descending: !descending })}>
        {descending ? <ArrowDown aria-hidden /> : <ArrowUp aria-hidden />}
        {descending ? '降序' : '升序'}
      </Button>
      <label className="gantt-view-field">
        <span>点检范围</span>
        <Select value={check} onValueChange={value => {
          changePreferences({ ...preferences, check: value as CheckScope })
          setCollapsed(new Set())
        }}>
          <SelectTrigger className="select-input" aria-label="点检范围"><SelectValue /></SelectTrigger>
          <SelectContent>{checkOptions.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
        </Select>
      </label>
      {roleOptions.map(({ role, label, people, selected }) => <label key={role} className="gantt-view-field">
        <span>{label}</span>
        <Select value={selected} disabled={!people.length} onValueChange={value => {
          changePreferences({ ...preferences, [role]: value })
          setCollapsed(new Set())
        }}>
          <SelectTrigger className="select-input" aria-label={label}><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部{label}</SelectItem>
            {people.map(person => <SelectItem key={person.id} value={person.id}>{person.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </label>)}
      {check !== 'all' ? <span className="gantt-review-count" role="status">{shown.length} 项任务</span> : null}
      {filterCount ? <Button variant="ghost" onClick={() => {
        changePreferences({ ...preferences, check: 'all', backend: 'all', testing: 'all' })
        setCollapsed(new Set())
      }}>清除甘特图筛选</Button> : null}
    </div>
    <div className="gantt-legend-bar">
      <div className="legend-items">
        <span className="legend-item"><span className="legend-swatch swatch-active"><Play size={10} aria-hidden /></span>进行中</span>
        <span className="legend-item"><span className="legend-swatch swatch-done"><Check size={12} strokeWidth={3} aria-hidden /></span>已完成</span>
        <span className="legend-item"><span className="legend-swatch swatch-unscheduled" />待排期</span>
        <span className="legend-item"><span className="legend-swatch swatch-plan" />待开始</span>
        <span className="legend-item"><span className="legend-swatch swatch-risk"><TriangleAlert size={11} strokeWidth={2.5} aria-hidden /></span>阻塞或逾期</span>
        {shown.some(item => item.stage === '已终止') ? <span className="legend-item"><span className="legend-swatch swatch-stopped" />已终止</span> : null}
        {iterationStart ? <span className="legend-item legend-iteration"><span className="legend-swatch swatch-iter" />
          迭代 {shortDate(iterationStart)}–{shortDate(iteration.end)}</span> : null}
      </div>
      <span>拖选空白行设置需求或任务排期，拖动时间条平移，两端调整天数</span>
    </div>
    {hasRows ? <section ref={viewport} className="gantt-scroll-wrap gantt-viewport" aria-label="迭代排期时间轴" tabIndex={0}>
      <div className="gantt-table">
        <div className="gantt-row is-header timeline-row timeline-header">
          <div className="gantt-sticky-col timeline-label">工作项 / 责任人 / 估分
            <GanttColumnWidth />
          </div>
          <div className="gantt-cells">
            {days.map(day => <div key={day} data-day={day} data-outside={outsideIteration(day)}
              data-boundary={day === iterationStart || day === afterIteration} data-iteration-start={day === iterationStart}
              className={'timeline-date gantt-day-head' + dayStyle(day)}><span>周{weekdays[new Date(day).getUTCDay()]}</span><strong>{shortDate(day)}</strong></div>)}
          </div>
        </div>
        {topRows.map(item => {
          if (!seenParents.has(item.id)) return row(item, 'standalone')
          const group = (children.get(item.id) ?? []).sort(itemOrder)
          return <section key={item.id} className="timeline-group" aria-label={item.title}>
            {row(item, 'parent', group.length)}
            {group.length ? <div id={'children-' + item.id} hidden={collapsed.has(item.id)}>
              {group.map(task => row(task, 'child'))}
            </div> : null}
          </section>
        })}
      </div>
    </section> : <p className="empty">{check === 'all' ? '没有符合条件的工作项。' : '没有符合点检范围的任务。'}</p>}
  </section>
}
