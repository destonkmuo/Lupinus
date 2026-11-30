import { useEffect, useRef, useState } from 'react'
import * as pdfjsLib from 'pdfjs-dist'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import workerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { PdfIcon } from './icons'

pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc

interface PdfNoteViewProps {
  file: string
  title: string
}

interface PdfPageProps {
  doc: PDFDocumentProxy
  pageNumber: number
  scale: number
}

/** A single page in the continuous stack. Pages render lazily as they near
 *  the viewport so long documents stay cheap to scroll. */
function PdfPage({ doc, pageNumber, scale }: PdfPageProps): React.JSX.Element {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const renderTaskRef = useRef<RenderTask | null>(null)
  const [inView, setInView] = useState(false)
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  const [renderedScale, setRenderedScale] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    // Prefetch ahead of the visible area by using the note's scroll container
    // as the root; the browser viewport would clip at the container edge.
    const root = el.closest('.note__scroll')
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (entry) setInView(entry.isIntersecting)
      },
      { root, rootMargin: '700px 0px' }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const page = await doc.getPage(pageNumber)
        if (cancelled) return
        const viewport = page.getViewport({ scale })
        setSize({ width: viewport.width, height: viewport.height })
        if (!inView) {
          // Release off-screen bitmaps so long documents do not accumulate
          // one full-resolution canvas per page.
          const offscreen = canvasRef.current
          if (offscreen && offscreen.width > 0) {
            offscreen.width = 0
            offscreen.height = 0
            setRenderedScale(null)
          }
          return
        }
        const canvas = canvasRef.current
        if (!canvas) return
        const dpr = Math.min(window.devicePixelRatio || 1, 2)
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr))
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr))
        const context = canvas.getContext('2d')
        if (!context) throw new Error('Could not create a canvas context.')
        renderTaskRef.current?.cancel()
        const task = page.render({
          canvasContext: context,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined
        })
        renderTaskRef.current = task
        await task.promise
        if (cancelled) return
        setRenderedScale(scale)
        setError(null)
      } catch (err) {
        if (cancelled) return
        const name = (err as { name?: string } | null)?.name
        if (name === 'RenderingCancelledException') return
        setError(err instanceof Error ? err.message : 'Could not render this page.')
      }
    })()
    return () => {
      cancelled = true
      renderTaskRef.current?.cancel()
    }
  }, [doc, pageNumber, scale, inView])

  const ready = renderedScale === scale && !error

  return (
    <div
      ref={wrapRef}
      className={`pdf-view__page${ready ? ' is-ready' : ''}${error ? ' is-error' : ''}`}
      style={size ? { width: `${size.width}px`, height: `${size.height}px` } : undefined}
      data-page={pageNumber}
      aria-label={`Page ${pageNumber}`}
    >
      <canvas ref={canvasRef} className="pdf-view__canvas" aria-hidden="true" />
      {!ready && !error && <span className="pdf-view__page-skeleton" aria-hidden="true" />}
      {error && <span className="pdf-view__page-error">{error}</span>}
    </div>
  )
}

/** Continuous PDF reader: every page is stacked down the note page, sharing
 *  the note's padding and type so the document reads as one long sheet. */
export default function PdfNoteView({ file, title }: PdfNoteViewProps): React.JSX.Element {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [numPages, setNumPages] = useState(0)
  const [baseWidth, setBaseWidth] = useState<number | null>(null)
  const [fit, setFit] = useState(true)
  const [zoom, setZoom] = useState(1)
  const [availableWidth, setAvailableWidth] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const docRef = useRef<PDFDocumentProxy | null>(null)
  const stageRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const data = await window.api.vault.readPdf(file)
        if (cancelled) return
        const next = await pdfjsLib.getDocument({ data }).promise
        if (cancelled) {
          void next.destroy()
          return
        }
        docRef.current = next
        const first = await next.getPage(1)
        if (cancelled) return
        setDoc(next)
        setNumPages(next.numPages)
        setBaseWidth(first.getViewport({ scale: 1 }).width)
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not open the PDF.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
      const current = docRef.current
      docRef.current = null
      if (current) void current.destroy()
    }
  }, [file])

  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    let frame = 0
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const width = el.clientWidth
        setAvailableWidth((current) => (Math.abs(current - width) >= 1 ? width : current))
      })
    })
    observer.observe(el)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [doc])

  const fitScale =
    baseWidth && availableWidth > 0
      ? Math.max(0.2, Math.min(3, (Math.max(240, availableWidth) - 2) / baseWidth))
      : 1
  const scale = fit ? fitScale : zoom

  const zoomBy = (factor: number): void => {
    setFit(false)
    setZoom(Math.max(0.25, Math.min(4, scale * factor)))
  }

  const pages = numPages > 0 ? Array.from({ length: numPages }, (_, index) => index + 1) : []

  return (
    <section className="pdf-view" aria-label={`PDF: ${title.trim() || 'Untitled'}`}>
      <div className="pdf-view__bar">
        <span className="pdf-view__badge">
          <PdfIcon size={14} />
          PDF
        </span>
        <span className="pdf-view__count">
          {numPages > 0 ? `${numPages} ${numPages === 1 ? 'page' : 'pages'}` : '—'}
        </span>
        <span className="pdf-view__divider" aria-hidden="true" />
        <button
          type="button"
          className="pdf-view__btn"
          title="Zoom out"
          aria-label="Zoom out"
          onClick={() => zoomBy(1 / 1.2)}
        >
          −
        </button>
        <span className="pdf-view__zoom">{Math.round(scale * 100)}%</span>
        <button
          type="button"
          className="pdf-view__btn"
          title="Zoom in"
          aria-label="Zoom in"
          onClick={() => zoomBy(1.2)}
        >
          +
        </button>
        <button
          type="button"
          className={`pdf-view__fit${fit ? ' is-active' : ''}`}
          title="Fit page width"
          aria-pressed={fit}
          onClick={() => setFit(true)}
        >
          Fit
        </button>
      </div>

      <div className="pdf-view__stage" ref={stageRef}>
        {loading && <p className="pdf-view__status">Opening PDF…</p>}
        {error && <p className="pdf-view__status is-error">{error}</p>}
        {doc && !loading && !error && (
          <div className="pdf-view__pages">
            {pages.map((pageNumber) => (
              <PdfPage key={pageNumber} doc={doc} pageNumber={pageNumber} scale={scale} />
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
