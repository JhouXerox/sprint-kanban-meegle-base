const maxCanvasSide = 16_384
const maxCanvasPixels = 32_000_000
// Each date cell only needs the properties used to lay out and paint the chart.
const chartStyleProperties = [
  'display', 'position', 'box-sizing', 'top', 'right', 'bottom', 'left', 'z-index',
  'width', 'height', 'min-width', 'min-height', 'max-width', 'max-height',
  'overflow-x', 'overflow-y', 'opacity', 'visibility', 'content', 'transform', 'translate',
  'flex-direction', 'flex-wrap', 'flex-grow', 'flex-shrink', 'flex-basis',
  'align-content', 'align-items', 'align-self', 'justify-content', 'row-gap', 'column-gap',
  'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'background-color', 'background-image', 'background-size', 'background-position', 'background-repeat',
  'border-top', 'border-right', 'border-bottom', 'border-left', 'border-radius', 'box-shadow',
  'color', 'font-family', 'font-size', 'font-weight', 'font-style', 'font-variant-numeric', 'line-height',
  'letter-spacing', 'text-align', 'white-space', 'text-overflow', 'overflow-wrap',
  'word-break', 'vertical-align', 'text-decoration', 'appearance', 'fill', 'stroke', 'stroke-width',
]

async function renderGantt(panel: HTMLElement, iterationTitle: string) {
  const viewport = panel.querySelector<HTMLElement>('.gantt-viewport')
  const label = viewport?.querySelector<HTMLElement>('.timeline-header .timeline-label')
  if (!viewport || !label) throw new Error('当前没有可截图的工作项。')

  const clone = panel.cloneNode(true) as HTMLElement
  const expanded = clone.querySelector<HTMLElement>('.gantt-viewport')!
  const heading = clone.querySelector('.gantt-panel-title h2')
  if (heading) heading.textContent = iterationTitle + ' · 甘特图'
  clone.querySelectorAll('[hidden], .gantt-head-actions, .gantt-column-resizer, .gantt-copy-status, .gantt-legend-bar > span')
    .forEach(element => element.remove())
  clone.querySelectorAll('[id]').forEach(element => element.removeAttribute('id'))

  const columnWidth = label.getBoundingClientRect().width + 'px'
  expanded.style.setProperty('--gantt-label-width', columnWidth)
  expanded.style.setProperty('--gantt-label-limit', columnWidth)
  expanded.style.overflow = 'visible'
  expanded.style.maxHeight = 'none'
  clone.querySelectorAll<HTMLElement>('.timeline-label, .timeline-header').forEach(element => {
    element.style.position = 'relative'
    element.style.inset = 'auto'
  })

  const width = Math.ceil(Math.max(panel.offsetWidth, viewport.scrollWidth + panel.offsetWidth - panel.clientWidth))
  clone.style.width = width + 'px'
  clone.style.margin = '0'
  const workspace = document.createElement('div')
  workspace.setAttribute('aria-hidden', 'true')
  workspace.inert = true
  Object.assign(workspace.style, {
    position: 'fixed', top: '0', left: -(width + 16) + 'px', pointerEvents: 'none',
  })
  workspace.append(clone)
  document.body.append(workspace)

  try {
    await document.fonts.ready
    const height = Math.ceil(clone.getBoundingClientRect().height)
    const pixelRatio = Math.min(1, maxCanvasSide / width, maxCanvasSide / height,
      Math.sqrt(maxCanvasPixels / (width * height)))
    const { toBlob } = await import('html-to-image')
    const image = await toBlob(clone, {
      width, height, pixelRatio, backgroundColor: '#ffffff',
      includeStyleProperties: chartStyleProperties, preferredFontFormat: 'woff2',
    })
    if (!image) throw new Error('无法生成甘特图 PNG。')
    return image
  } finally {
    workspace.remove()
  }
}

function downloadImage(image: Blob, iterationTitle: string) {
  const url = URL.createObjectURL(image)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = (iterationTitle + ' 甘特图').replace(/[\\/:*?"<>|]/g, '-') + '.png'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export async function copyGanttImage(panel: HTMLElement, iterationTitle: string) {
  const png = renderGantt(panel, iterationTitle)
  if (navigator.clipboard?.write && typeof ClipboardItem === 'function') {
    try {
      // Submit the pending image while the copy button's activation is still active.
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
      return 'copied'
    } catch {
      // If the browser rejects clipboard access, use the same PNG for download.
    }
  }
  downloadImage(await png, iterationTitle)
  return 'downloaded'
}
