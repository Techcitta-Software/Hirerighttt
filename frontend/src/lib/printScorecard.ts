const REPORT_ID = 'career-intelligence-dashboard'
const CAPTURE_WIDTH = 1080

const A4_WIDTH = 595.28
const A4_HEIGHT = 841.89
const PAGE_MARGIN = 36
const CONTENT_WIDTH = A4_WIDTH - PAGE_MARGIN * 2
const CONTENT_HEIGHT = A4_HEIGHT - PAGE_MARGIN * 2

function safeFileName(name: string): string {
  const base = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return `${base || 'hireright'}-career-report.pdf`
}

async function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not capture the report.'))),
      'image/png',
    )
  })
}

/**
 * Pack whole blocks onto pages of `pageContentPx`.
 * A block stays on the current page when it fits in the remaining height.
 * A block that fits on an empty page, but not in the remainder, starts a new page.
 * A block taller than one page is sliced onto its own pages (the index repeats).
 * The next block starts after that slice, even when the last slice still has room.
 */
export function planPdfPages(blockHeightsPx: number[], pageContentPx: number): number[][] {
  if (!(pageContentPx > 0)) return blockHeightsPx.map((_, index) => [index])

  const pages: number[][] = []
  let current: number[] = []
  let used = 0

  const commit = () => {
    if (current.length === 0) return
    pages.push(current)
    current = []
    used = 0
  }

  for (let index = 0; index < blockHeightsPx.length; index++) {
    const height = blockHeightsPx[index]!
    if (height > pageContentPx) {
      commit()
      const slices = Math.ceil(height / pageContentPx)
      for (let slice = 0; slice < slices; slice++) pages.push([index])
      continue
    }
    if (current.length > 0 && used + height > pageContentPx) commit()
    current.push(index)
    used += height
  }

  commit()
  return pages
}

/** html2canvas cannot paint gradient-clipped text or currentColor strokes/fills, so the logo and icons vanish. */
export function paintCloneForPdf(doc: Document): void {
  // Global `img { display: block }` (index.css) breaks html2canvas's inline <img> baseline probe,
  // shifting all rendered text downward by ~4px. Restore inline-block inside the cloned document.
  if (!doc.querySelector('[data-pdf-img-fix]')) {
    const style = doc.createElement('style')
    style.setAttribute('data-pdf-img-fix', 'true')
    style.textContent = 'img { display: inline-block !important; }'
    ;(doc.head || doc.documentElement).appendChild(style)
  }
  doc.querySelectorAll('.hr-logo__right').forEach((node) => {
    if (!(node instanceof HTMLElement)) return
    node.style.background = 'none'
    node.style.backgroundClip = 'border-box'
    node.style.setProperty('-webkit-text-fill-color', '#4f95ff')
    node.style.color = '#4f95ff'
  })
  doc.querySelectorAll('.hr-logo__hire').forEach((node) => {
    if (!(node instanceof HTMLElement)) return
    node.style.setProperty('-webkit-text-fill-color', '#141638')
    node.style.color = '#141638'
  })
  doc.querySelectorAll('svg').forEach((svg) => {
    const computed = doc.defaultView?.getComputedStyle(svg)
    const color = computed?.color
    const stroke = color && color !== 'transparent' ? color : '#141638'
    if (svg.getAttribute('stroke') === 'currentColor') svg.setAttribute('stroke', stroke)
    if (svg.getAttribute('fill') === 'currentColor') svg.setAttribute('fill', stroke)
    svg.querySelectorAll('[stroke="currentColor"]').forEach((node) => {
      node.setAttribute('stroke', stroke)
    })
    svg.querySelectorAll('[fill="currentColor"]').forEach((node) => {
      node.setAttribute('fill', stroke)
    })
    if (computed) {
      const w = parseFloat(computed.width)
      const h = parseFloat(computed.height)
      if (!svg.getAttribute('width') && Number.isFinite(w) && w > 0) {
        svg.setAttribute('width', String(Math.round(w)))
      }
      if (!svg.getAttribute('height') && Number.isFinite(h) && h > 0) {
        svg.setAttribute('height', String(Math.round(h)))
      }
    }
  })
}

export function applyCaptureStyles(cloned: HTMLElement, captureWidth: number): void {
  cloned.setAttribute('data-pdf-export', 'true')
  cloned.style.overflow = 'visible'
  cloned.style.maxHeight = 'none'
  cloned.style.height = 'auto'
  cloned.style.minHeight = '0'
  cloned.style.width = `${captureWidth}px`
  cloned.style.minWidth = `${captureWidth}px`
  cloned.style.maxWidth = `${captureWidth}px`
  cloned.style.position = 'relative'
  cloned.style.transform = 'none'
  let parent = cloned.parentElement
  while (parent) {
    if (parent.hasAttribute('data-pdf-host')) {
      parent = parent.parentElement
      continue
    }
    parent.style.overflow = 'visible'
    parent.style.maxHeight = 'none'
    parent.style.height = 'auto'
    parent.style.transform = 'none'
    parent.style.animation = 'none'
    if (parent !== parent.ownerDocument.body && parent !== parent.ownerDocument.documentElement) {
      parent.style.position = 'static'
    }
    parent = parent.parentElement
  }
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  })
}

/** One A4 content box in CSS pixels at the 1080px capture width. */
function pageContentCssPx(): number {
  return (CONTENT_HEIGHT * CAPTURE_WIDTH) / CONTENT_WIDTH
}

function canvasCssHeight(canvas: HTMLCanvasElement): number {
  if (!(canvas.width > 0)) return 0
  return (canvas.height * CAPTURE_WIDTH) / canvas.width
}

function relaxFlexItem(node: HTMLElement): () => void {
  const prev = {
    alignSelf: node.style.alignSelf,
    height: node.style.height,
    maxHeight: node.style.maxHeight,
    minHeight: node.style.minHeight,
  }
  node.style.alignSelf = 'flex-start'
  node.style.height = 'auto'
  node.style.maxHeight = 'none'
  node.style.minHeight = '0'
  return () => {
    node.style.alignSelf = prev.alignSelf
    node.style.height = prev.height
    node.style.maxHeight = prev.maxHeight
    node.style.minHeight = prev.minHeight
  }
}

function measureContentHeight(node: HTMLElement): number {
  const restore = relaxFlexItem(node)
  const height = Math.ceil(
    Math.max(node.scrollHeight, node.offsetHeight, node.getBoundingClientRect().height),
  )
  restore()
  return height
}

function hideExcluded(root: HTMLElement): () => void {
  const backups: { el: HTMLElement; display: string }[] = []
  root.querySelectorAll('[data-download-exclude]').forEach((node) => {
    if (!(node instanceof HTMLElement)) return
    backups.push({ el: node, display: node.style.display })
    node.style.display = 'none'
  })
  return () => {
    for (const backup of backups) backup.el.style.display = backup.display
  }
}

async function captureElementCanvas(root: HTMLElement): Promise<HTMLCanvasElement> {
  const { default: html2canvas } = await import('html2canvas')

  if (document.fonts?.ready) {
    await document.fonts.ready.catch(() => undefined)
  }

  // Render an off-screen clone at CAPTURE_WIDTH so the live visible report never resizes, flashes, or jumps.
  const host = document.createElement('div')
  host.setAttribute('aria-hidden', 'true')
  host.setAttribute('data-pdf-host', 'true')
  host.style.position = 'fixed'
  host.style.left = '-100000px'
  host.style.top = '0'
  host.style.width = `${CAPTURE_WIDTH}px`
  host.style.opacity = '0'
  host.style.pointerEvents = 'none'
  host.style.zIndex = '-1'
  host.style.overflow = 'visible'

  const clone = root.cloneNode(true) as HTMLElement
  clone.removeAttribute('id')
  clone.setAttribute('data-pdf-export', 'true')
  clone.setAttribute('data-pdf-capture', 'true')
  applyCaptureStyles(clone, CAPTURE_WIDTH)
  clone.querySelectorAll('[data-download-exclude]').forEach((node) => {
    if (node instanceof HTMLElement) node.style.display = 'none'
  })
  host.appendChild(clone)
  document.body.appendChild(host)

  const prevBodyCssText = document.body.style.cssText
  const prevHtmlCssText = document.documentElement.style.cssText

  try {
    await nextFrame()

    const captureWidth = CAPTURE_WIDTH
    const captureHeight = Math.max(clone.scrollHeight, clone.offsetHeight, 1)
    const scale = Math.min(2, 2400 / captureWidth)

    return await html2canvas(clone, {
      backgroundColor: '#ffffff',
      scale,
      width: captureWidth,
      height: captureHeight,
      windowWidth: captureWidth,
      windowHeight: captureHeight,
      scrollX: 0,
      scrollY: 0,
      useCORS: true,
      logging: false,
      onclone: (doc) => {
        const cloned = doc.querySelector('[data-pdf-capture]')
        if (cloned instanceof HTMLElement) {
          cloned.style.opacity = '1'
          applyCaptureStyles(cloned, captureWidth)
        }
        doc.querySelectorAll('[data-download-exclude]').forEach((node) => {
          ;(node as HTMLElement).style.display = 'none'
        })
        paintCloneForPdf(doc)
        doc.body.style.overflow = 'visible'
        doc.body.style.height = 'auto'
        doc.documentElement.style.overflow = 'visible'
      },
    })
  } finally {
    document.body.style.cssText = prevBodyCssText
    document.documentElement.style.cssText = prevHtmlCssText
    host.remove()
  }
}

function blockHasSize(node: HTMLElement): boolean {
  return Math.max(node.scrollHeight, node.offsetHeight) > 0 && Math.max(node.scrollWidth, node.offsetWidth) > 0
}

/** A row that is laid out side by side (flex row or multi-column grid) must be captured as one picture. */
export function keepsItsColumns(node: HTMLElement): boolean {
  const style = getComputedStyle(node)
  const display = style.display
  if (display === 'grid' || display === 'inline-grid') {
    const tracks = style.gridTemplateColumns.trim()
    if (!tracks || tracks === 'none') return false
    return tracks.split(/\s+/).length > 1
  }
  if (display !== 'flex' && display !== 'inline-flex') return false
  const direction = style.flexDirection
  return direction === 'row' || direction === 'row-reverse'
}

function splittableChildren(node: HTMLElement): HTMLElement[] {
  const children: HTMLElement[] = []
  for (const child of Array.from(node.children)) {
    if (!(child instanceof HTMLElement)) continue
    if (child.hasAttribute('data-download-exclude')) continue
    if (!blockHasSize(child)) continue
    children.push(child)
  }
  return children
}

/**
 * Capture one section. When it fits on a page, keep it whole so side-by-side
 * columns stay side by side. When it is taller than a page and has more than
 * one child, capture those children in order instead of cropping the bitmap.
 * Pixel-slicing is left to planPdfPages only for a child that is itself taller
 * than one page (or a section that cannot be split).
 */
async function captureSectionBlocks(
  node: HTMLElement,
  pageCssPx: number,
  depth = 0,
): Promise<HTMLCanvasElement[]> {
  const children = splittableChildren(node)
  const canSplit = depth < 8 && children.length > 1 && !keepsItsColumns(node)

  if (canSplit && measureContentHeight(node) > pageCssPx) {
    const parts = await captureChildBlocks(children, pageCssPx, depth + 1)
    if (parts.length > 0) return parts
  }

  const canvas = await captureElementCanvas(node)
  if (!(canvas.width > 0 && canvas.height > 0)) return []
  if (canSplit && canvasCssHeight(canvas) > pageCssPx) {
    const parts = await captureChildBlocks(children, pageCssPx, depth + 1)
    if (parts.length > 0) return parts
  }
  return [canvas]
}

async function captureChildBlocks(
  children: HTMLElement[],
  pageCssPx: number,
  depth: number,
): Promise<HTMLCanvasElement[]> {
  const parts: HTMLCanvasElement[] = []
  for (const child of children) {
    parts.push(...(await captureSectionBlocks(child, pageCssPx, depth)))
  }
  return parts
}

/** Each top-level section of the career report, skipping empty nodes. */
export async function captureReportBlocks(root: HTMLElement): Promise<HTMLCanvasElement[]> {
  root.setAttribute('data-pdf-export', 'true')
  const restoreExcluded = hideExcluded(root)
  root.scrollTop = 0
  window.scrollTo(0, 0)
  await nextFrame()

  try {
    const pageCssPx = pageContentCssPx()
    const canvases: HTMLCanvasElement[] = []
    for (const node of Array.from(root.children)) {
      if (!(node instanceof HTMLElement) || node.hasAttribute('data-download-exclude')) continue
      if (!blockHasSize(node)) continue
      canvases.push(...(await captureSectionBlocks(node, pageCssPx)))
    }
    if (canvases.length === 0) throw new Error('Could not capture the report.')
    return canvases
  } finally {
    restoreExcluded()
    root.removeAttribute('data-pdf-export')
  }
}

async function buildPdfFromBlockCanvases(
  canvases: HTMLCanvasElement[],
  title: string,
): Promise<Uint8Array> {
  if (canvases.length === 0) throw new Error('Could not capture the report.')

  const { PDFDocument } = await import('pdf-lib')
  const pdf = await PDFDocument.create()
  pdf.setTitle(title)
  pdf.setAuthor('HireRight')

  const refWidth = canvases[0]!.width
  const pxToPt = CONTENT_WIDTH / refWidth
  const pageContentPx = Math.max(1, Math.floor(CONTENT_HEIGHT / pxToPt))
  const heights = canvases.map((canvas) =>
    Math.max(0, Math.round((canvas.height * refWidth) / Math.max(1, canvas.width))),
  )
  const groups = planPdfPages(heights, pageContentPx)
  const consumed = heights.map(() => 0)

  for (const group of groups) {
    const page = pdf.addPage([A4_WIDTH, A4_HEIGHT])
    let usedPx = 0
    for (const index of group) {
      const canvas = canvases[index]!
      const remaining = heights[index]! - consumed[index]!
      const chunkRef = Math.min(remaining, pageContentPx - usedPx)
      if (chunkRef <= 0) continue

      const scaleToRef = refWidth / Math.max(1, canvas.width)
      const offsetY = Math.min(canvas.height, Math.round(consumed[index]! / scaleToRef))
      const chunkHeight = Math.min(canvas.height - offsetY, Math.max(1, Math.round(chunkRef / scaleToRef)))
      if (chunkHeight <= 0) continue

      const slice = document.createElement('canvas')
      slice.width = canvas.width
      slice.height = chunkHeight
      const ctx = slice.getContext('2d')
      if (!ctx) throw new Error('Could not render report page.')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, slice.width, slice.height)
      ctx.drawImage(canvas, 0, offsetY, canvas.width, chunkHeight, 0, 0, canvas.width, chunkHeight)

      const pngBytes = new Uint8Array(await (await canvasToBlob(slice)).arrayBuffer())
      const image = await pdf.embedPng(pngBytes)
      const drawHeight = chunkHeight * (CONTENT_WIDTH / canvas.width)
      page.drawImage(image, {
        x: PAGE_MARGIN,
        y: A4_HEIGHT - PAGE_MARGIN - usedPx * pxToPt - drawHeight,
        width: CONTENT_WIDTH,
        height: drawHeight,
      })

      consumed[index] = consumed[index]! + chunkRef
      usedPx += chunkRef
    }
  }

  return pdf.save()
}

function triggerPdfDownload(pdfBytes: Uint8Array, downloadName: string): void {
  const file = new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' })
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = downloadName.endsWith('.pdf') ? downloadName : `${downloadName}.pdf`
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

/** Standard single A4 page fit with balanced margins: guarantees 1 structured A4 page when downloaded. */
export function fitSingleA4Box(
  imageWidth: number,
  imageHeight: number,
  margin = 24,
): {
  pageWidth: number
  pageHeight: number
  drawWidth: number
  drawHeight: number
  x: number
  y: number
} {
  const maxW = A4_WIDTH - margin * 2
  const maxH = A4_HEIGHT - margin * 2
  const safeW = Math.max(1, imageWidth)
  const safeH = Math.max(1, imageHeight)
  const scale = Math.min(maxW / safeW, maxH / safeH)
  const drawWidth = safeW * scale
  const drawHeight = safeH * scale
  return {
    pageWidth: A4_WIDTH,
    pageHeight: A4_HEIGHT,
    drawWidth,
    drawHeight,
    x: (A4_WIDTH - drawWidth) / 2,
    y: A4_HEIGHT - margin - drawHeight,
  }
}

/** One page, A4 width, tall enough for an unsplit capture when unconstrained. */
export function singlePageBox(imageWidth: number, imageHeight: number): {
  pageWidth: number
  pageHeight: number
  drawWidth: number
  drawHeight: number
} {
  const drawWidth = CONTENT_WIDTH
  const drawHeight = imageWidth > 0 ? (imageHeight * drawWidth) / imageWidth : CONTENT_HEIGHT
  return {
    pageWidth: A4_WIDTH,
    pageHeight: PAGE_MARGIN * 2 + drawHeight,
    drawWidth,
    drawHeight,
  }
}

async function buildSinglePagePdf(canvas: HTMLCanvasElement, title: string): Promise<Uint8Array> {
  if (!(canvas.width > 0 && canvas.height > 0)) throw new Error('Could not capture the report.')
  const { PDFDocument } = await import('pdf-lib')
  const pdf = await PDFDocument.create()
  pdf.setTitle(title)
  pdf.setAuthor('HireRight')
  const box = fitSingleA4Box(canvas.width, canvas.height)
  const page = pdf.addPage([box.pageWidth, box.pageHeight])
  const pngBytes = new Uint8Array(await (await canvasToBlob(canvas)).arrayBuffer())
  const image = await pdf.embedPng(pngBytes)
  page.drawImage(image, {
    x: box.x,
    y: box.y,
    width: box.drawWidth,
    height: box.drawHeight,
  })
  return pdf.save()
}

function resolveReportRoot(elementId: string): HTMLElement | null {
  if (elementId === REPORT_ID) {
    const dialogRoot = document.querySelector(`[role="dialog"] #${REPORT_ID}`)
    if (dialogRoot instanceof HTMLElement) return dialogRoot
  }
  const el = document.getElementById(elementId)
  return el instanceof HTMLElement ? el : null
}

/**
 * Download the career report as one structured A4 PDF page.
 */
export async function downloadElementAsPdf(
  elementId: string,
  downloadName: string,
  title = 'HireRight report',
): Promise<void> {
  const root = resolveReportRoot(elementId)
  if (!root) throw new Error('Report is not on the page.')

  const pdfBytes =
    elementId === REPORT_ID
      ? await buildSinglePagePdf(await captureElementCanvas(root), title)
      : await buildPdfFromBlockCanvases([await captureElementCanvas(root)], title)
  triggerPdfDownload(pdfBytes, downloadName)
}

export async function downloadScorecardPdf(candidateName = 'candidate'): Promise<void> {
  const root = resolveReportRoot(REPORT_ID)
  if (!root) throw new Error('Report is not on the page.')

  await downloadElementAsPdf(REPORT_ID, safeFileName(candidateName), 'HireRight interview report')
}

/** PDF bytes for S3 upload (s3.md §4 F). */
export async function buildScorecardPdfBase64(): Promise<string> {
  const root = resolveReportRoot(REPORT_ID)
  if (!root) throw new Error('Report is not on the page.')
  const pdfBytes = await buildSinglePagePdf(
    await captureElementCanvas(root),
    'HireRight interview report',
  )
  let binary = ''
  for (let i = 0; i < pdfBytes.length; i++) binary += String.fromCharCode(pdfBytes[i]!)
  return btoa(binary)
}
