import { useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'

const preferenceKey = 'sprint-kanban:gantt-label-width'
const widthProperty = '--gantt-label-width'
const minWidth = 156
const keyboardStep = 24

interface ResizeDrag {
  pointer: number
  originX: number
  width: number
  previous: string
}

function storeWidth(width: number) {
  try {
    window.localStorage.setItem(preferenceKey, String(width))
  } catch {
    // The current view can still resize when storage is unavailable.
  }
}

export function GanttColumnWidth() {
  const handle = useRef<HTMLDivElement>(null)
  const drag = useRef<ResizeDrag | null>(null)
  const [width, setWidth] = useState<number>()
  const [maximum, setMaximum] = useState<number>()
  const [dragging, setDragging] = useState(false)

  useLayoutEffect(() => {
    const chart = handle.current?.closest<HTMLElement>('.gantt-viewport')
    const label = chart?.querySelector<HTMLElement>('.timeline-header .timeline-label')
    if (!chart || !label) return
    try {
      const saved = Number(window.localStorage.getItem(preferenceKey))
      if (Number.isFinite(saved) && saved >= minWidth) chart.style.setProperty(widthProperty, saved + 'px')
    } catch {
      // Use the responsive default width when storage is unavailable.
    }
    const update = () => {
      const cap = limit(chart)
      chart.style.setProperty('--gantt-label-limit', cap + 'px')
      setWidth(Math.round(label.getBoundingClientRect().width))
      setMaximum(cap)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(chart)
    observer.observe(label)
    return () => observer.disconnect()
  }, [])

  function labelWidth(chart: HTMLElement) {
    return chart.querySelector('.timeline-header .timeline-label')?.getBoundingClientRect().width ?? minWidth
  }

  function limit(chart: HTMLElement) {
    const day = chart.querySelector('.timeline-date')?.getBoundingClientRect().width ?? 56
    return Math.max(minWidth, Math.floor(chart.clientWidth - day * 2))
  }

  function apply(chart: HTMLElement, requested: number) {
    const value = Math.round(Math.max(minWidth, Math.min(limit(chart), requested)))
    chart.style.setProperty(widthProperty, value + 'px')
    setWidth(value)
    return value
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    const chart = event.currentTarget.closest<HTMLElement>('.gantt-viewport')
    if (!chart || event.button !== 0 || drag.current) return
    event.preventDefault()
    event.currentTarget.focus({ preventScroll: true })
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = {
      pointer: event.pointerId, originX: event.clientX,
      width: labelWidth(chart), previous: chart.style.getPropertyValue(widthProperty),
    }
    setDragging(true)
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const chart = event.currentTarget.closest<HTMLElement>('.gantt-viewport')
    const active = drag.current
    if (chart && active?.pointer === event.pointerId) apply(chart, active.width + event.clientX - active.originX)
  }

  function restore(chart: HTMLElement, active: ResizeDrag) {
    chart.style.setProperty(widthProperty, active.previous)
    setWidth(Math.round(labelWidth(chart)))
  }

  function end(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    const active = drag.current
    const chart = event.currentTarget.closest<HTMLElement>('.gantt-viewport')
    if (!chart || active?.pointer !== event.pointerId) return
    drag.current = null
    setDragging(false)
    if (commit && event.clientX !== active.originX) {
      const final = apply(chart, active.width + event.clientX - active.originX)
      storeWidth(final)
    } else {
      restore(chart, active)
    }
  }

  return <div ref={handle} role="separator" tabIndex={0} aria-label="调整工作项列宽" aria-orientation="vertical"
    aria-valuemin={minWidth} aria-valuemax={maximum} aria-valuenow={width}
    title="拖动调整工作项列宽" className="gantt-column-resizer" data-resizing={dragging}
    onPointerDown={start} onPointerMove={move} onPointerUp={event => end(event, true)}
    onPointerCancel={event => end(event, false)} onLostPointerCapture={event => end(event, false)}
    onKeyDown={event => {
      const chart = event.currentTarget.closest<HTMLElement>('.gantt-viewport')
      if (!chart) return
      const active = drag.current
      if (active && event.key === 'Escape') {
        event.preventDefault()
        drag.current = null
        setDragging(false)
        restore(chart, active)
        if (event.currentTarget.hasPointerCapture(active.pointer)) event.currentTarget.releasePointerCapture(active.pointer)
        return
      }
      if (active || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
      event.preventDefault()
      storeWidth(apply(chart, labelWidth(chart) + (event.key === 'ArrowLeft' ? -keyboardStep : keyboardStep)))
    }} />
}
