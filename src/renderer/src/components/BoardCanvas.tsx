import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent
} from 'react'
import {
  newCardId,
  parseStudyChild,
  serializeMindmap,
  type BoardAnchor,
  type BoardDrawItem,
  type BoardItem,
  type BoardLink,
  type BoardLinkStyle,
  type BoardShapeItem,
  type BoardShapeKind,
  type BoardTextItem,
  type MindmapChild
} from '../study'
import { splitHidden } from '../subpages'
import { useAppStore } from '../store/appStore'
import {
  ConnectorIcon,
  CopyIcon,
  CursorIcon,
  EraserIcon,
  FitIcon,
  GridIcon,
  HandIcon,
  LayersIcon,
  MagnetIcon,
  MindmapIcon,
  PenToolIcon,
  RedoIcon,
  ShapesIcon,
  TextToolIcon,
  TrashIcon,
  UndoIcon,
  XIcon
} from './icons'

type Tool = 'select' | 'hand' | 'text' | 'shape' | 'draw' | 'eraser' | 'connect'

/** Read the clock outside render so nudge coalescing stays out of the pure path. */
const timestamp = (): number => Date.now()

interface Point {
  x: number
  y: number
}

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

interface PanGesture {
  pointerId: number
  startX: number
  startY: number
  viewX: number
  viewY: number
  moved: boolean
}

interface ItemDragGesture {
  pointerId: number
  startX: number
  startY: number
  original: Map<string, { x: number; y: number }>
  moved: boolean
  snapshot: MindmapChild
}

interface ResizeGesture {
  pointerId: number
  itemId: string
  startX: number
  startY: number
  w: number
  h: number
  moved: boolean
  snapshot: MindmapChild
}

interface ConnectGesture {
  pointerId: number
  fromId: string
  fromSide: BoardAnchor
  start: Point
  pointer: Point
  hoverId: string | null
  snapshot: MindmapChild
}

interface DrawGesture {
  pointerId: number
  points: number[]
}

interface EraserGesture {
  pointerId: number
  erased: boolean
  snapshot: MindmapChild
}

interface MarqueeGesture {
  pointerId: number
  startX: number
  startY: number
  additive: boolean
}

interface ShapeGesture {
  pointerId: number
  startX: number
  startY: number
}

interface PinchGesture {
  dist: number
  mx: number
  my: number
  k: number
  x: number
  y: number
}

interface BoardContextMenu {
  x: number
  y: number
  itemId: string | null
  linkId: string | null
  boardX: number
  boardY: number
}

interface LinkGeometry {
  d: string
  start: Point
  end: Point
  startDir: Point
  endDir: Point
  mid: Point
}

const GRID = 20
const EDGE_HIT_PX = 12
const MIN_ZOOM = 0.2
const MAX_ZOOM = 3
const DEFAULT_TEXT_W = 280
const DEFAULT_TEXT_H = 150
const DEFAULT_SHAPE_W = 170
const DEFAULT_SHAPE_H = 110

const PALETTE: { name: string; value: string }[] = [
  { name: 'Slate', value: '#5b6478' },
  { name: 'Blue', value: '#4d8dff' },
  { name: 'Cyan', value: '#2fd0e0' },
  { name: 'Green', value: '#3ecf8e' },
  { name: 'Lime', value: '#a3e635' },
  { name: 'Yellow', value: '#f5c542' },
  { name: 'Orange', value: '#ff9f43' },
  { name: 'Red', value: '#ff6b6b' },
  { name: 'Pink', value: '#f472b6' },
  { name: 'Purple', value: '#a78bfa' },
  { name: 'White', value: '#e5e7ef' },
  { name: 'Ink', value: '#1c1f27' }
]

const SHAPE_LABELS: Record<BoardShapeKind, string> = {
  rect: 'Rectangle',
  round: 'Rounded box',
  ellipse: 'Ellipse',
  diamond: 'Diamond',
  triangle: 'Triangle',
  hexagon: 'Hexagon',
  parallelogram: 'Parallelogram'
}

const TOOLS: {
  id: Tool
  label: string
  shortcut: string
  icon: (props: { size?: number }) => React.JSX.Element
}[] = [
  { id: 'select', label: 'Select', shortcut: 'V', icon: CursorIcon },
  { id: 'hand', label: 'Pan', shortcut: 'H', icon: HandIcon },
  { id: 'text', label: 'Text box', shortcut: 'T', icon: TextToolIcon },
  { id: 'shape', label: 'Shape', shortcut: 'S', icon: ShapesIcon },
  { id: 'draw', label: 'Draw', shortcut: 'D', icon: PenToolIcon },
  { id: 'eraser', label: 'Eraser', shortcut: 'E', icon: EraserIcon },
  { id: 'connect', label: 'Connect', shortcut: 'C', icon: ConnectorIcon }
]

const HINTS: Record<Tool, string> = {
  select: 'Drag to marquee-select · Double-click to edit · Drag from an edge to connect',
  hand: 'Drag to pan the board',
  text: 'Click anywhere to add a text box',
  shape: 'Drag on the canvas to draw a shape',
  draw: 'Drag to draw freely — choose a colour in the dock',
  eraser: 'Drag over drawings to erase them',
  connect: 'Drag from one component to another to connect'
}

function writeBodyPreservingHidden(full: string, body: string): string {
  const split = splitHidden(full)
  if (!split.hidden) return body
  return `${body.trimEnd()}\n\n---\n## Hidden\n${split.hidden.raw}`
}

function useChildBody(noteId: string): string {
  const note = useAppStore((state) => state.notes.find((n) => n.id === noteId) ?? null)
  return splitHidden(note?.content ?? '').body
}

function fitInsetFor(dockOpen: boolean): {
  left: number
  top: number
  right: number
  bottom: number
} {
  const dockVisible = dockOpen && !window.matchMedia('(max-width: 900px)').matches
  return { left: dockVisible ? 248 : 28, top: 72, right: 28, bottom: 72 }
}

function fitTransformFor(
  items: BoardItem[],
  cw: number,
  ch: number,
  inset: { left: number; top: number; right: number; bottom: number } = {
    left: 0,
    top: 0,
    right: 0,
    bottom: 0
  }
): { x: number; y: number; k: number } {
  const availW = Math.max(1, cw - inset.left - inset.right)
  const availH = Math.max(1, ch - inset.top - inset.bottom)
  if (items.length === 0 || cw <= 0 || ch <= 0) {
    return { x: inset.left + availW / 2, y: inset.top + availH / 2, k: 1 }
  }
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const item of items) {
    minX = Math.min(minX, item.x)
    maxX = Math.max(maxX, item.x + item.w)
    minY = Math.min(minY, item.y)
    maxY = Math.max(maxY, item.y + item.h)
  }
  const bw = Math.max(maxX - minX, 1)
  const bh = Math.max(maxY - minY, 1)
  const pad = 56
  const k = Math.min(1.35, Math.max(MIN_ZOOM, Math.min((availW - pad) / bw, (availH - pad) / bh)))
  return {
    k,
    x: inset.left + (availW - bw * k) / 2 - minX * k,
    y: inset.top + (availH - bh * k) / 2 - minY * k
  }
}

function anchorOf(item: BoardItem, side: BoardAnchor): Point {
  const cx = item.x + item.w / 2
  const cy = item.y + item.h / 2
  if (side === 'left') return { x: item.x, y: cy }
  if (side === 'right') return { x: item.x + item.w, y: cy }
  if (side === 'top') return { x: cx, y: item.y }
  return { x: cx, y: item.y + item.h }
}

function normalOf(side: BoardAnchor): Point {
  if (side === 'left') return { x: -1, y: 0 }
  if (side === 'right') return { x: 1, y: 0 }
  if (side === 'top') return { x: 0, y: -1 }
  return { x: 0, y: 1 }
}

function normalize(point: Point): Point {
  const len = Math.hypot(point.x, point.y)
  return len > 0 ? { x: point.x / len, y: point.y / len } : { x: 0, y: 0 }
}

function nearestSide(item: BoardItem, x: number, y: number): BoardAnchor {
  const cx = item.x + item.w / 2
  const cy = item.y + item.h / 2
  const dx = (x - cx) / Math.max(item.w, 1)
  const dy = (y - cy) / Math.max(item.h, 1)
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? 'right' : 'left'
  return dy >= 0 ? 'bottom' : 'top'
}

/** Which edge the pointer is near while inside the component. */
function edgeHitAtPoint(item: BoardItem, x: number, y: number, margin: number): BoardAnchor | null {
  if (x < item.x || x > item.x + item.w || y < item.y || y > item.y + item.h) {
    return null
  }
  const distances: [BoardAnchor, number][] = [
    ['left', Math.abs(x - item.x)],
    ['right', Math.abs(item.x + item.w - x)],
    ['top', Math.abs(y - item.y)],
    ['bottom', Math.abs(item.y + item.h - y)]
  ]
  let side: BoardAnchor = 'left'
  let closest = Number.POSITIVE_INFINITY
  for (const [candidate, distance] of distances) {
    if (distance < closest) {
      closest = distance
      side = candidate
    }
  }
  return closest <= margin ? side : null
}

function autoSides(from: BoardItem, to: BoardItem): [BoardAnchor, BoardAnchor] {
  const fcx = from.x + from.w / 2
  const fcy = from.y + from.h / 2
  const tcx = to.x + to.w / 2
  const tcy = to.y + to.h / 2
  const dx = tcx - fcx
  const dy = tcy - fcy
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? ['right', 'left'] : ['left', 'right']
  }
  return dy >= 0 ? ['bottom', 'top'] : ['top', 'bottom']
}

function cubicPoint(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const mt = 1 - t
  const a = mt * mt * mt
  const b = 3 * mt * mt * t
  const c = 3 * mt * t * t
  const d = t * t * t
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y
  }
}

function buildLinkGeometry(
  from: BoardItem,
  to: BoardItem,
  fromSide?: BoardAnchor,
  toSide?: BoardAnchor,
  style: BoardLinkStyle = 'curve'
): LinkGeometry {
  const [autoFrom, autoTo] = autoSides(from, to)
  const fs = fromSide ?? autoFrom
  const ts = toSide ?? autoTo
  const start = anchorOf(from, fs)
  const end = anchorOf(to, ts)
  const n1 = normalOf(fs)
  const n2 = normalOf(ts)
  const dist = Math.hypot(end.x - start.x, end.y - start.y)

  if (style === 'straight') {
    return {
      d: `M ${start.x} ${start.y} L ${end.x} ${end.y}`,
      start,
      end,
      startDir: normalize({ x: start.x - end.x, y: start.y - end.y }),
      endDir: normalize({ x: end.x - start.x, y: end.y - start.y }),
      mid: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }
    }
  }

  if (style === 'elbow') {
    const stub = 28
    const s1 = { x: start.x + n1.x * stub, y: start.y + n1.y * stub }
    const e1 = { x: end.x + n2.x * stub, y: end.y + n2.y * stub }
    const horizontalStart = n1.x !== 0
    const horizontalEnd = n2.x !== 0
    let points: Point[]
    if (horizontalStart && horizontalEnd) {
      const midX = (s1.x + e1.x) / 2
      points = [start, s1, { x: midX, y: s1.y }, { x: midX, y: e1.y }, e1, end]
    } else if (!horizontalStart && !horizontalEnd) {
      const midY = (s1.y + e1.y) / 2
      points = [start, s1, { x: s1.x, y: midY }, { x: e1.x, y: midY }, e1, end]
    } else {
      points = [start, s1, e1, end]
    }
    return {
      d: points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' '),
      start,
      end,
      startDir: normalize({ x: start.x - s1.x, y: start.y - s1.y }),
      endDir: normalize({ x: end.x - e1.x, y: end.y - e1.y }),
      mid: points[Math.floor(points.length / 2)]
    }
  }

  const control = Math.max(40, Math.min(180, dist * 0.45))
  const c1 = { x: start.x + n1.x * control, y: start.y + n1.y * control }
  const c2 = { x: end.x + n2.x * control, y: end.y + n2.y * control }
  return {
    d: `M ${start.x} ${start.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${end.x} ${end.y}`,
    start,
    end,
    startDir: normalize({ x: start.x - c1.x, y: start.y - c1.y }),
    endDir: normalize({ x: end.x - c2.x, y: end.y - c2.y }),
    mid: cubicPoint(start, c1, c2, end, 0.5)
  }
}

function previewGeometry(start: Point, end: Point, side: BoardAnchor): LinkGeometry {
  const n = normalOf(side)
  const control = Math.max(40, Math.min(180, Math.hypot(end.x - start.x, end.y - start.y) * 0.45))
  const c1 = { x: start.x + n.x * control, y: start.y + n.y * control }
  return {
    d: `M ${start.x} ${start.y} C ${c1.x} ${c1.y}, ${end.x} ${end.y}, ${end.x} ${end.y}`,
    start,
    end,
    startDir: normalize({ x: start.x - c1.x, y: start.y - c1.y }),
    endDir: normalize({ x: end.x - c1.x, y: end.y - c1.y }),
    mid: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }
  }
}

function arrowPoints(tip: Point, dir: Point, size: number): string {
  const unit = normalize(dir)
  const baseX = tip.x - unit.x * size
  const baseY = tip.y - unit.y * size
  const perpX = -unit.y
  const perpY = unit.x
  const half = size * 0.55
  return `${tip.x},${tip.y} ${baseX + perpX * half},${baseY + perpY * half} ${
    baseX - perpX * half
  },${baseY - perpY * half}`
}

function drawPath(points: number[]): string {
  if (points.length < 2) return ''
  let d = `M ${points[0]} ${points[1]}`
  for (let i = 2; i < points.length; i += 2) {
    d += ` L ${points[i]} ${points[i + 1]}`
  }
  return d
}

function itemAtPoint(
  items: BoardItem[],
  x: number,
  y: number,
  excludeId?: string
): BoardItem | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]
    if (item.id === excludeId) continue
    if (x >= item.x && x <= item.x + item.w && y >= item.y && y <= item.y + item.h) {
      return item
    }
  }
  return null
}

function pointSegmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax
  const dy = by - ay
  const len2 = dx * dx + dy * dy
  if (len2 === 0) return Math.hypot(px - ax, py - ay)
  let t = ((px - ax) * dx + (py - ay) * dy) / len2
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

function drawHit(item: BoardDrawItem, x: number, y: number): boolean {
  const pts = item.points
  const threshold = item.width / 2 + 6
  for (let i = 0; i < pts.length - 2; i += 2) {
    const ax = item.x + pts[i] * item.w
    const ay = item.y + pts[i + 1] * item.h
    const bx = item.x + pts[i + 2] * item.w
    const by = item.y + pts[i + 3] * item.h
    if (pointSegmentDistance(x, y, ax, ay, bx, by) <= threshold) return true
  }
  return false
}

function isLightColor(hex: string): boolean {
  const match = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!match) return false
  const value = Number.parseInt(match[1], 16)
  const r = (value >> 16) & 255
  const g = (value >> 8) & 255
  const b = value & 255
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62
}

function cloneItem(item: BoardItem): BoardItem {
  return {
    ...item,
    ...(item.type === 'draw' ? { points: [...item.points] } : {})
  } as BoardItem
}

function makeCopies(
  sourceItems: BoardItem[],
  sourceLinks: BoardLink[],
  offset: number
): { items: BoardItem[]; links: BoardLink[] } {
  const idMap = new Map<string, string>()
  const items = sourceItems.map((item) => {
    const id = newCardId()
    idMap.set(item.id, id)
    return {
      ...cloneItem(item),
      id,
      x: item.x + offset,
      y: item.y + offset
    } as BoardItem
  })
  const links = sourceLinks
    .filter((link) => idMap.has(link.from) && idMap.has(link.to))
    .map((link) => ({
      ...link,
      id: newCardId(),
      from: idMap.get(link.from) as string,
      to: idMap.get(link.to) as string
    }))
  return { items, links }
}

function ShapeGraphic({ item }: { item: BoardShapeItem }): React.JSX.Element {
  const { w, h, fill, stroke, strokeWidth } = item
  const sw = Math.max(0.5, strokeWidth)
  const inset = sw / 2
  const common = {
    fill,
    fillOpacity: 0.22,
    stroke,
    strokeWidth: sw,
    strokeLinejoin: 'round' as const
  }
  if (item.shape === 'rect') {
    return (
      <rect
        x={inset}
        y={inset}
        width={Math.max(0, w - sw)}
        height={Math.max(0, h - sw)}
        rx={2}
        {...common}
      />
    )
  }
  if (item.shape === 'round') {
    return (
      <rect
        x={inset}
        y={inset}
        width={Math.max(0, w - sw)}
        height={Math.max(0, h - sw)}
        rx={Math.min(28, Math.min(w, h) / 4)}
        {...common}
      />
    )
  }
  if (item.shape === 'ellipse') {
    return (
      <ellipse
        cx={w / 2}
        cy={h / 2}
        rx={Math.max(0, (w - sw) / 2)}
        ry={Math.max(0, (h - sw) / 2)}
        {...common}
      />
    )
  }
  if (item.shape === 'diamond') {
    return (
      <polygon
        points={`${w / 2},${inset} ${w - inset},${h / 2} ${w / 2},${h - inset} ${inset},${h / 2}`}
        {...common}
      />
    )
  }
  if (item.shape === 'triangle') {
    return (
      <polygon
        points={`${w / 2},${inset} ${w - inset},${h - inset} ${inset},${h - inset}`}
        {...common}
      />
    )
  }
  if (item.shape === 'hexagon') {
    const x = w * 0.22
    return (
      <polygon
        points={`${x},${inset} ${w - x},${inset} ${w - inset},${h / 2} ${w - x},${h - inset} ${x},${
          h - inset
        } ${inset},${h / 2}`}
        {...common}
      />
    )
  }
  const skew = Math.min(w * 0.18, 42)
  return (
    <polygon
      points={`${skew + inset},${inset} ${w - inset},${inset} ${w - skew - inset},${h - inset} ${inset},${
        h - inset
      }`}
      {...common}
    />
  )
}

function ShapeGlyph({
  kind,
  size = 18
}: {
  kind: BoardShapeKind
  size?: number
}): React.JSX.Element {
  const common = {
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.6,
    strokeLinejoin: 'round' as const
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      {kind === 'rect' && <rect x="3" y="5" width="18" height="14" rx="1" {...common} />}
      {kind === 'round' && <rect x="3" y="5" width="18" height="14" rx="4" {...common} />}
      {kind === 'ellipse' && <ellipse cx="12" cy="12" rx="9" ry="7" {...common} />}
      {kind === 'diamond' && <polygon points="12,3 21,12 12,21 3,12" {...common} />}
      {kind === 'triangle' && <polygon points="12,3 21,20 3,20" {...common} />}
      {kind === 'hexagon' && <polygon points="6,4 18,4 22,12 18,20 6,20 2,12" {...common} />}
      {kind === 'parallelogram' && <polygon points="7,5 22,5 17,19 2,19" {...common} />}
    </svg>
  )
}

function Swatches({
  value,
  onChange,
  colors = PALETTE
}: {
  value: string
  onChange: (color: string) => void
  colors?: { name: string; value: string }[]
}): React.JSX.Element {
  return (
    <div className="board__swatches">
      {colors.map((color) => (
        <button
          key={color.value}
          type="button"
          className={`board__swatch${value === color.value ? ' is-active' : ''}`}
          style={{ background: color.value }}
          title={color.name}
          aria-label={color.name}
          onClick={() => onChange(color.value)}
        />
      ))}
    </div>
  )
}

function NumberField({
  label,
  value,
  onChange,
  onFocus,
  min,
  max,
  step
}: {
  label: string
  value: number
  onChange: (value: number) => void
  onFocus?: () => void
  min?: number
  max?: number
  step?: number
}): React.JSX.Element {
  return (
    <label className="board__field">
      <span className="board__field-label">{label}</span>
      <input
        className="board__input"
        type="number"
        value={Math.round(value * 100) / 100}
        min={min}
        max={max}
        step={step ?? 1}
        onFocus={onFocus}
        onChange={(event) => {
          const next = Number(event.target.value)
          if (Number.isFinite(next)) onChange(next)
        }}
      />
    </label>
  )
}

/** Arcweave-style board: text cards, shapes, ink, and draggable connectors. */
export function MindmapChildView({ noteId }: { noteId: string }): React.JSX.Element {
  const body = useChildBody(noteId)
  const data = useMemo(() => parseStudyChild(body), [body]) as MindmapChild | null
  const noteTitle = useAppStore((state) => state.notes.find((n) => n.id === noteId)?.title ?? '')
  const updateNote = useAppStore((state) => state.updateNote)

  const [view, setView] = useState({ x: 0, y: 0, k: 1 })
  const [tool, setTool] = useState<Tool>('select')
  const [shapeKind, setShapeKind] = useState<BoardShapeKind>('round')
  const [shapeFill, setShapeFill] = useState('#4d8dff')
  const [textAccent, setTextAccent] = useState('#4b5370')
  const [drawColor, setDrawColor] = useState('#6ab0ff')
  const [drawWidth, setDrawWidth] = useState(3)
  const [linkColor, setLinkColor] = useState('#a5b4fc')
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [selectedLinkId, setSelectedLinkId] = useState<string | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [hoverEdge, setHoverEdge] = useState<{ itemId: string; side: BoardAnchor } | null>(null)
  const [dockOpen, setDockOpen] = useState(true)
  const [panning, setPanning] = useState(false)
  const [spaceHeld, setSpaceHeld] = useState(false)
  const [fittedFor, setFittedFor] = useState<string | null>(null)
  const [draftDraw, setDraftDraw] = useState<number[] | null>(null)
  const [draftShape, setDraftShape] = useState<Rect | null>(null)
  const [marquee, setMarquee] = useState<Rect | null>(null)
  const [connectDraft, setConnectDraft] = useState<{
    fromId: string
    fromSide: BoardAnchor
    start: Point
    pointer: Point
    hoverId: string | null
  } | null>(null)
  const [contextMenu, setContextMenu] = useState<BoardContextMenu | null>(null)
  const [canUndo, setCanUndo] = useState(false)
  const [canRedo, setCanRedo] = useState(false)

  const canvasRef = useRef<HTMLDivElement | null>(null)
  const panRef = useRef<PanGesture | null>(null)
  const itemDragRef = useRef<ItemDragGesture | null>(null)
  const resizeRef = useRef<ResizeGesture | null>(null)
  const connectRef = useRef<ConnectGesture | null>(null)
  const drawRef = useRef<DrawGesture | null>(null)
  const eraserRef = useRef<EraserGesture | null>(null)
  const marqueeRef = useRef<MarqueeGesture | null>(null)
  const shapeRef = useRef<ShapeGesture | null>(null)
  const pinchRef = useRef<PinchGesture | null>(null)
  const touchesRef = useRef(new Map<number, { x: number; y: number }>())
  const spaceRef = useRef(false)
  const historyRef = useRef<MindmapChild[]>([])
  const futureRef = useRef<MindmapChild[]>([])
  const clipboardRef = useRef<{ items: BoardItem[]; links: BoardLink[] } | null>(null)
  const pasteCountRef = useRef(0)
  const lastNudgeRef = useRef(0)
  const keyRef = useRef<(event: KeyboardEvent) => void>(() => undefined)
  const keyUpRef = useRef<(event: KeyboardEvent) => void>(() => undefined)

  const items = useMemo(() => data?.items ?? [], [data])
  const links = useMemo(() => data?.links ?? [], [data])
  const grid = data?.grid !== false
  const snap = data?.snap !== false
  const canConnect = tool === 'select' || tool === 'connect'

  const itemMap = useMemo(() => new Map(items.map((item) => [item.id, item])), [items])
  const selectedItems = useMemo(
    () => items.filter((item) => selectedIds.has(item.id)),
    [items, selectedIds]
  )
  const singleItem = selectedItems.length === 1 ? selectedItems[0] : null
  const selectedLink = useMemo(
    () => (selectedLinkId ? (links.find((link) => link.id === selectedLinkId) ?? null) : null),
    [links, selectedLinkId]
  )

  const readBoard = (): MindmapChild | null => {
    const current = useAppStore.getState().notes.find((n) => n.id === noteId)
    if (!current) return null
    const parsed = parseStudyChild(splitHidden(current.content).body)
    return parsed?.type === 'mindmap' ? parsed : null
  }

  const writeBoard = (board: MindmapChild): void => {
    const state = useAppStore.getState()
    const current = state.notes.find((n) => n.id === noteId)
    if (!current) return
    state.updateNote(noteId, {
      content: writeBodyPreservingHidden(current.content, serializeMindmap(board))
    })
  }

  const pushHistory = (snapshot?: MindmapChild): void => {
    const board = snapshot ?? readBoard()
    if (!board) return
    const last = historyRef.current[historyRef.current.length - 1]
    if (last && JSON.stringify(last) === JSON.stringify(board)) return
    historyRef.current.push(board)
    if (historyRef.current.length > 80) historyRef.current.shift()
    futureRef.current = []
    setCanUndo(true)
    setCanRedo(false)
  }

  const applyBoard = (
    mutate: (board: MindmapChild) => MindmapChild,
    opts?: { history?: boolean; snapshot?: MindmapChild }
  ): void => {
    const board = readBoard()
    if (!board) return
    if (opts?.history !== false) pushHistory(opts?.snapshot ?? board)
    writeBoard(mutate(board))
  }

  const undo = (): void => {
    const previous = historyRef.current.pop()
    if (!previous) return
    const current = readBoard()
    if (current) futureRef.current.push(current)
    writeBoard(previous)
    setEditingId(null)
    setCanUndo(historyRef.current.length > 0)
    setCanRedo(true)
  }

  const redo = (): void => {
    const next = futureRef.current.pop()
    if (!next) return
    const current = readBoard()
    if (current) historyRef.current.push(current)
    writeBoard(next)
    setEditingId(null)
    setCanUndo(true)
    setCanRedo(futureRef.current.length > 0)
  }

  const patchItem = (
    id: string,
    patch: Record<string, unknown>,
    opts?: { history?: boolean }
  ): void => {
    applyBoard(
      (board) => ({
        ...board,
        items: board.items.map((item) =>
          item.id === id ? ({ ...item, ...patch } as BoardItem) : item
        )
      }),
      opts
    )
  }

  const updateLink = (
    id: string,
    patch: Partial<BoardLink>,
    opts?: { history?: boolean }
  ): void => {
    applyBoard(
      (board) => ({
        ...board,
        links: board.links.map((link) => (link.id === id ? { ...link, ...patch } : link))
      }),
      opts
    )
  }

  const toggleSetting = (key: 'grid' | 'snap'): void => {
    applyBoard((board) => ({ ...board, [key]: !(board[key] !== false) }))
  }

  const deleteSelection = (): void => {
    if (selectedLinkId) {
      applyBoard((board) => ({
        ...board,
        links: board.links.filter((link) => link.id !== selectedLinkId)
      }))
      setSelectedLinkId(null)
      return
    }
    if (selectedIds.size === 0) return
    applyBoard((board) => ({
      ...board,
      items: board.items.filter((item) => !selectedIds.has(item.id)),
      links: board.links.filter((link) => !selectedIds.has(link.from) && !selectedIds.has(link.to))
    }))
    setSelectedIds(new Set())
    setEditingId(null)
  }

  const duplicateSelection = (): void => {
    if (selectedIds.size === 0) return
    const board = readBoard()
    if (!board) return
    const sourceItems = board.items.filter((item) => selectedIds.has(item.id))
    const sourceLinks = board.links.filter(
      (link) => selectedIds.has(link.from) && selectedIds.has(link.to)
    )
    const copies = makeCopies(sourceItems, sourceLinks, 28)
    applyBoard((current) => ({
      ...current,
      items: [...current.items, ...copies.items],
      links: [...current.links, ...copies.links]
    }))
    setSelectedIds(new Set(copies.items.map((item) => item.id)))
    setSelectedLinkId(null)
  }

  const copySelection = (): void => {
    if (selectedIds.size === 0) return
    const board = readBoard()
    if (!board) return
    clipboardRef.current = {
      items: board.items.filter((item) => selectedIds.has(item.id)).map(cloneItem),
      links: board.links
        .filter((link) => selectedIds.has(link.from) && selectedIds.has(link.to))
        .map((link) => ({ ...link }))
    }
    pasteCountRef.current = 0
  }

  const pasteClipboard = (at?: Point): void => {
    const clip = clipboardRef.current
    if (!clip || clip.items.length === 0) return
    const offset = at ? 0 : 28 * (pasteCountRef.current + 1)
    const copies = makeCopies(clip.items, clip.links, offset)
    if (at) {
      const minX = Math.min(...clip.items.map((item) => item.x))
      const maxX = Math.max(...clip.items.map((item) => item.x + item.w))
      const minY = Math.min(...clip.items.map((item) => item.y))
      const maxY = Math.max(...clip.items.map((item) => item.y + item.h))
      const dx = at.x - (minX + maxX) / 2
      const dy = at.y - (minY + maxY) / 2
      for (const item of copies.items) {
        item.x += dx
        item.y += dy
      }
    }
    pasteCountRef.current += 1
    applyBoard((board) => ({
      ...board,
      items: [...board.items, ...copies.items],
      links: [...board.links, ...copies.links]
    }))
    setSelectedIds(new Set(copies.items.map((item) => item.id)))
    setSelectedLinkId(null)
  }

  const alignSelection = (
    mode: 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom'
  ): void => {
    if (selectedIds.size < 2) return
    const board = readBoard()
    if (!board) return
    const selected = board.items.filter((item) => selectedIds.has(item.id))
    if (selected.length < 2) return
    const minX = Math.min(...selected.map((item) => item.x))
    const maxX = Math.max(...selected.map((item) => item.x + item.w))
    const minY = Math.min(...selected.map((item) => item.y))
    const maxY = Math.max(...selected.map((item) => item.y + item.h))
    applyBoard((current) => ({
      ...current,
      items: current.items.map((item) => {
        if (!selectedIds.has(item.id)) return item
        if (mode === 'left') return { ...item, x: minX }
        if (mode === 'centerX') return { ...item, x: (minX + maxX) / 2 - item.w / 2 }
        if (mode === 'right') return { ...item, x: maxX - item.w }
        if (mode === 'top') return { ...item, y: minY }
        if (mode === 'centerY') return { ...item, y: (minY + maxY) / 2 - item.h / 2 }
        return { ...item, y: maxY - item.h }
      })
    }))
  }

  const nudgeSelection = (dx: number, dy: number): void => {
    if (selectedIds.size === 0) return
    const now = timestamp()
    const coalesce = now - lastNudgeRef.current < 450
    lastNudgeRef.current = now
    applyBoard(
      (board) => ({
        ...board,
        items: board.items.map((item) =>
          selectedIds.has(item.id) ? { ...item, x: item.x + dx, y: item.y + dy } : item
        )
      }),
      { history: !coalesce }
    )
  }

  const bringToFront = (id: string): void => {
    applyBoard((board) => {
      const item = board.items.find((entry) => entry.id === id)
      if (!item) return board
      return { ...board, items: [...board.items.filter((entry) => entry.id !== id), item] }
    })
  }

  const sendToBack = (id: string): void => {
    applyBoard((board) => {
      const item = board.items.find((entry) => entry.id === id)
      if (!item) return board
      return { ...board, items: [item, ...board.items.filter((entry) => entry.id !== id)] }
    })
  }

  const removeLink = (id: string): void => {
    applyBoard((board) => ({ ...board, links: board.links.filter((link) => link.id !== id) }))
    setSelectedLinkId(null)
  }

  const fitView = (): void => {
    const el = canvasRef.current
    const board = readBoard()
    if (!el || !board) return
    setView(fitTransformFor(board.items, el.clientWidth, el.clientHeight, fitInsetFor(dockOpen)))
  }

  const zoomStep = (dir: 1 | -1): void => {
    const el = canvasRef.current
    if (!el) return
    const mx = el.clientWidth / 2
    const my = el.clientHeight / 2
    setView((current) => {
      const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, current.k * (dir === 1 ? 1.25 : 0.8)))
      const s = k / current.k
      return { k, x: mx - (mx - current.x) * s, y: my - (my - current.y) * s }
    })
  }

  const boardPoint = (clientX: number, clientY: number): Point => {
    const el = canvasRef.current
    if (!el) return { x: 0, y: 0 }
    const rect = el.getBoundingClientRect()
    return {
      x: (clientX - rect.left - view.x) / view.k,
      y: (clientY - rect.top - view.y) / view.k
    }
  }

  const viewCenter = (): Point => {
    const el = canvasRef.current
    if (!el) return { x: 0, y: 0 }
    const inset = fitInsetFor(dockOpen)
    const cx = inset.left + (el.clientWidth - inset.left - inset.right) / 2
    const cy = inset.top + (el.clientHeight - inset.top - inset.bottom) / 2
    return {
      x: (cx - view.x) / view.k,
      y: (cy - view.y) / view.k
    }
  }

  const capturePointer = (event: ReactPointerEvent): void => {
    const el = canvasRef.current
    if (!el) return
    try {
      el.setPointerCapture(event.pointerId)
    } catch {
      // Pointer already released; moves still arrive.
    }
  }

  const beginEdit = (item: BoardItem): void => {
    if (item.type === 'draw') return
    pushHistory()
    setSelectedIds(new Set([item.id]))
    setSelectedLinkId(null)
    setEditingId(item.id)
  }

  const addTextAt = (
    x: number,
    y: number,
    preset?: {
      title?: string
      body?: string
      accent?: string
      fontSize?: number
      w?: number
      h?: number
    }
  ): void => {
    const id = newCardId()
    const w = preset?.w ?? DEFAULT_TEXT_W
    const h = preset?.h ?? DEFAULT_TEXT_H
    const item: BoardTextItem = {
      id,
      type: 'text',
      x: Math.round(x - w / 2),
      y: Math.round(y - h / 2),
      w,
      h,
      ...(preset?.title ? { title: preset.title } : {}),
      body: preset?.body ?? '',
      accent: preset?.accent ?? textAccent,
      ...(preset?.fontSize ? { fontSize: preset.fontSize } : {})
    }
    applyBoard((board) => ({ ...board, items: [...board.items, item] }))
    setSelectedIds(new Set([id]))
    setSelectedLinkId(null)
    setEditingId(id)
    setTool('select')
  }

  const addShapeAt = (
    x: number,
    y: number,
    kind: BoardShapeKind,
    size?: { w: number; h: number }
  ): void => {
    const id = newCardId()
    const w = size?.w ?? DEFAULT_SHAPE_W
    const h = size?.h ?? DEFAULT_SHAPE_H
    const item: BoardShapeItem = {
      id,
      type: 'shape',
      shape: kind,
      x: Math.round(x - w / 2),
      y: Math.round(y - h / 2),
      w,
      h,
      fill: shapeFill,
      stroke: shapeFill,
      strokeWidth: 2,
      text: ''
    }
    applyBoard((board) => ({ ...board, items: [...board.items, item] }))
    setSelectedIds(new Set([id]))
    setSelectedLinkId(null)
  }

  const applyPalette = (color: string): void => {
    if (selectedLinkId) {
      updateLink(selectedLinkId, { color })
      setLinkColor(color)
      return
    }
    if (selectedIds.size > 0) {
      const selected = items.filter((item) => selectedIds.has(item.id))
      if (selected.some((item) => item.type === 'text')) setTextAccent(color)
      if (selected.some((item) => item.type === 'shape')) setShapeFill(color)
      if (selected.some((item) => item.type === 'draw')) setDrawColor(color)
      applyBoard((board) => ({
        ...board,
        items: board.items.map((item) => {
          if (!selectedIds.has(item.id)) return item
          if (item.type === 'text') return { ...item, accent: color }
          if (item.type === 'shape') return { ...item, fill: color, stroke: color }
          return { ...item, color }
        })
      }))
      return
    }
    if (tool === 'draw') setDrawColor(color)
    else if (tool === 'connect') setLinkColor(color)
    else if (tool === 'shape') setShapeFill(color)
    else setTextAccent(color)
  }

  const registerTouch = (event: ReactPointerEvent): void => {
    touchesRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
  }

  const maybeStartPinch = (): boolean => {
    if (touchesRef.current.size < 2) return false
    const [a, b] = [...touchesRef.current.values()]
    pinchRef.current = {
      dist: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      mx: (a.x + b.x) / 2,
      my: (a.y + b.y) / 2,
      k: view.k,
      x: view.x,
      y: view.y
    }
    panRef.current = null
    itemDragRef.current = null
    resizeRef.current = null
    connectRef.current = null
    drawRef.current = null
    eraserRef.current = null
    marqueeRef.current = null
    shapeRef.current = null
    setDraftDraw(null)
    setDraftShape(null)
    setMarquee(null)
    setConnectDraft(null)
    setPanning(true)
    return true
  }

  const beginConnect = (
    item: BoardItem,
    side: BoardAnchor | undefined,
    event: ReactPointerEvent
  ): void => {
    const point = boardPoint(event.clientX, event.clientY)
    const fromSide = side ?? nearestSide(item, point.x, point.y)
    const snapshot = readBoard()
    if (!snapshot) return
    const start = anchorOf(item, fromSide)
    connectRef.current = {
      pointerId: event.pointerId,
      fromId: item.id,
      fromSide,
      start,
      pointer: point,
      hoverId: null,
      snapshot
    }
    setConnectDraft({
      fromId: item.id,
      fromSide,
      start,
      pointer: point,
      hoverId: null
    })
    setSelectedIds(new Set([item.id]))
    setSelectedLinkId(null)
    capturePointer(event)
  }

  const finishConnect = (gesture: ConnectGesture): void => {
    if (!gesture.hoverId || gesture.hoverId === gesture.fromId) return
    const board = readBoard()
    if (!board) return
    const duplicate = board.links.some(
      (link) =>
        (link.from === gesture.fromId && link.to === gesture.hoverId) ||
        (link.from === gesture.hoverId && link.to === gesture.fromId)
    )
    if (duplicate) return
    const fromItem = board.items.find((item) => item.id === gesture.fromId)
    const toItem = board.items.find((item) => item.id === gesture.hoverId)
    if (!fromItem || !toItem) return
    const [, autoTo] = autoSides(fromItem, toItem)
    const link: BoardLink = {
      id: newCardId(),
      from: gesture.fromId,
      to: gesture.hoverId,
      fromSide: gesture.fromSide,
      toSide: autoTo,
      color: linkColor,
      style: 'curve',
      arrowEnd: true
    }
    pushHistory(gesture.snapshot)
    writeBoard({ ...board, links: [...board.links, link] })
    setSelectedLinkId(link.id)
    setSelectedIds(new Set())
  }

  const commitDraw = (points: number[]): void => {
    if (points.length < 4) return
    let minX = Number.POSITIVE_INFINITY
    let minY = Number.POSITIVE_INFINITY
    let maxX = Number.NEGATIVE_INFINITY
    let maxY = Number.NEGATIVE_INFINITY
    for (let i = 0; i < points.length; i += 2) {
      minX = Math.min(minX, points[i])
      maxX = Math.max(maxX, points[i])
      minY = Math.min(minY, points[i + 1])
      maxY = Math.max(maxY, points[i + 1])
    }
    const pad = drawWidth / 2 + 3
    const x = minX - pad
    const y = minY - pad
    const w = Math.max(maxX - minX + pad * 2, 8)
    const h = Math.max(maxY - minY + pad * 2, 8)
    const normalized: number[] = []
    for (let i = 0; i < points.length; i += 2) {
      normalized.push(
        Math.round(((points[i] - x) / w) * 1000) / 1000,
        Math.round(((points[i + 1] - y) / h) * 1000) / 1000
      )
    }
    const item: BoardDrawItem = {
      id: newCardId(),
      type: 'draw',
      x: Math.round(x),
      y: Math.round(y),
      w,
      h,
      points: normalized,
      color: drawColor,
      width: drawWidth
    }
    applyBoard((board) => ({ ...board, items: [...board.items, item] }))
    setSelectedIds(new Set([item.id]))
    setSelectedLinkId(null)
  }

  const commitShapeDraft = (draft: Rect): void => {
    let { x, y, w, h } = draft
    if (w < 14 || h < 14) {
      w = DEFAULT_SHAPE_W
      h = DEFAULT_SHAPE_H
      x = draft.x - w / 2
      y = draft.y - h / 2
    }
    if (snap) {
      x = Math.round(x / GRID) * GRID
      y = Math.round(y / GRID) * GRID
      w = Math.max(GRID, Math.round(w / GRID) * GRID)
      h = Math.max(GRID, Math.round(h / GRID) * GRID)
    }
    addShapeAt(x + w / 2, y + h / 2, shapeKind, { w, h })
  }

  const finishMarquee = (gesture: MarqueeGesture, box: Rect): void => {
    if (box.w < 4 && box.h < 4) {
      if (!gesture.additive) setSelectedIds(new Set())
      return
    }
    const next = new Set<string>(gesture.additive ? selectedIds : [])
    for (const item of items) {
      if (
        item.x < box.x + box.w &&
        item.x + item.w > box.x &&
        item.y < box.y + box.h &&
        item.y + item.h > box.y
      ) {
        next.add(item.id)
      }
    }
    setSelectedIds(next)
    setSelectedLinkId(null)
  }

  const eraseAt = (x: number, y: number): void => {
    const gesture = eraserRef.current
    if (!gesture) return
    const board = readBoard()
    if (!board) return
    const hits = board.items.filter(
      (item): item is BoardDrawItem => item.type === 'draw' && drawHit(item, x, y)
    )
    if (hits.length === 0) return
    if (!gesture.erased) {
      pushHistory(gesture.snapshot)
      gesture.erased = true
    }
    const ids = new Set(hits.map((item) => item.id))
    writeBoard({
      ...board,
      items: board.items.filter((item) => !ids.has(item.id)),
      links: board.links.filter((link) => !ids.has(link.from) && !ids.has(link.to))
    })
    setSelectedIds((previous) => {
      const next = new Set(previous)
      for (const id of ids) next.delete(id)
      return next
    })
  }

  const onItemPointerDown = (event: ReactPointerEvent<HTMLDivElement>, item: BoardItem): void => {
    if (event.button !== 0) return
    const target = event.target as HTMLElement
    if (target.closest('input, textarea, button, select, label')) {
      event.stopPropagation()
      return
    }
    if (canConnect && !spaceRef.current && !event.shiftKey) {
      const point = boardPoint(event.clientX, event.clientY)
      const hit = edgeHitAtPoint(item, point.x, point.y, EDGE_HIT_PX / view.k)
      if (hit) {
        event.stopPropagation()
        event.preventDefault()
        registerTouch(event)
        if (maybeStartPinch()) return
        beginConnect(item, hit, event)
        return
      }
    }
    if (
      spaceRef.current ||
      tool === 'hand' ||
      tool === 'draw' ||
      tool === 'eraser' ||
      tool === 'shape' ||
      tool === 'text'
    ) {
      return
    }
    event.stopPropagation()
    registerTouch(event)
    if (maybeStartPinch()) return
    if (tool === 'connect') {
      beginConnect(item, undefined, event)
      return
    }
    const next = new Set(selectedIds)
    if (event.shiftKey) {
      if (next.has(item.id)) {
        next.delete(item.id)
        setSelectedIds(next)
        return
      }
      next.add(item.id)
    } else if (!next.has(item.id)) {
      next.clear()
      next.add(item.id)
    }
    setSelectedIds(next)
    setSelectedLinkId(null)
    if (editingId && editingId !== item.id) setEditingId(null)
    const ids = next.has(item.id) ? next : new Set([item.id])
    const original = new Map<string, { x: number; y: number }>()
    for (const entry of items) {
      if (ids.has(entry.id)) original.set(entry.id, { x: entry.x, y: entry.y })
    }
    const snapshot = readBoard()
    if (!snapshot) return
    itemDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      original,
      moved: false,
      snapshot
    }
    capturePointer(event)
  }

  const onResizePointerDown = (
    event: ReactPointerEvent<HTMLSpanElement>,
    item: BoardItem
  ): void => {
    event.stopPropagation()
    event.preventDefault()
    const snapshot = readBoard()
    if (!snapshot) return
    resizeRef.current = {
      pointerId: event.pointerId,
      itemId: item.id,
      startX: event.clientX,
      startY: event.clientY,
      w: item.w,
      h: item.h,
      moved: false,
      snapshot
    }
    capturePointer(event)
  }

  const onItemDoubleClick = (event: ReactMouseEvent<HTMLDivElement>, item: BoardItem): void => {
    event.stopPropagation()
    if (tool !== 'select') return
    const target = event.target as HTMLElement
    if (target.closest('input, textarea, button, select, label')) return
    if (item.type === 'draw') return
    beginEdit(item)
  }

  const onCanvasPointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 && event.button !== 1) return
    if (event.button === 1 || spaceRef.current || tool === 'hand') {
      event.preventDefault()
      panRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        viewX: view.x,
        viewY: view.y,
        moved: false
      }
      capturePointer(event)
      setPanning(true)
      return
    }
    registerTouch(event)
    if (maybeStartPinch()) return
    const point = boardPoint(event.clientX, event.clientY)
    if (!event.shiftKey) {
      setSelectedIds(new Set())
      setSelectedLinkId(null)
      setEditingId(null)
    }
    if (tool === 'text') {
      addTextAt(point.x, point.y)
      return
    }
    if (tool === 'shape') {
      shapeRef.current = { pointerId: event.pointerId, startX: point.x, startY: point.y }
      setDraftShape({ x: point.x, y: point.y, w: 0, h: 0 })
      capturePointer(event)
      return
    }
    if (tool === 'draw') {
      drawRef.current = { pointerId: event.pointerId, points: [point.x, point.y] }
      setDraftDraw([point.x, point.y])
      capturePointer(event)
      return
    }
    if (tool === 'eraser') {
      const snapshot = readBoard()
      if (!snapshot) return
      eraserRef.current = { pointerId: event.pointerId, erased: false, snapshot }
      capturePointer(event)
      eraseAt(point.x, point.y)
      return
    }
    if (tool === 'connect') return
    marqueeRef.current = {
      pointerId: event.pointerId,
      startX: point.x,
      startY: point.y,
      additive: event.shiftKey
    }
    setMarquee({ x: point.x, y: point.y, w: 0, h: 0 })
    capturePointer(event)
  }

  const updateHoverEdge = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (
      !canConnect ||
      spaceRef.current ||
      itemDragRef.current ||
      resizeRef.current ||
      connectRef.current ||
      drawRef.current ||
      eraserRef.current ||
      marqueeRef.current ||
      shapeRef.current ||
      panRef.current
    ) {
      setHoverEdge((current) => (current ? null : current))
      return
    }
    const target = event.target as HTMLElement
    if (
      target.closest(
        'input, textarea, select, button, .board__dock, .board__titlebar, .board__inspector, .board__toolbar, .board__zoom, .board__menu'
      )
    ) {
      setHoverEdge((current) => (current ? null : current))
      return
    }
    const point = boardPoint(event.clientX, event.clientY)
    const margin = EDGE_HIT_PX / view.k
    let topmost: BoardItem | null = null
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const item = items[index]
      if (
        point.x < item.x ||
        point.x > item.x + item.w ||
        point.y < item.y ||
        point.y > item.y + item.h
      ) {
        continue
      }
      if (selectedIds.has(item.id)) {
        topmost = item
        break
      }
      if (!topmost) topmost = item
    }
    let next: { itemId: string; side: BoardAnchor } | null = null
    if (topmost) {
      const hit = edgeHitAtPoint(topmost, point.x, point.y, margin)
      if (hit) next = { itemId: topmost.id, side: hit }
    }
    setHoverEdge((current) => {
      if (current?.itemId === next?.itemId && current?.side === next?.side) return current
      return next
    })
  }

  const onCanvasPointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (touchesRef.current.has(event.pointerId)) {
      touchesRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
    }
    const el = canvasRef.current
    if (touchesRef.current.size >= 2 && pinchRef.current && el) {
      const pinch = pinchRef.current
      const [a, b] = [...touchesRef.current.values()]
      const dist = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
      const rect = el.getBoundingClientRect()
      const lx = (a.x + b.x) / 2 - rect.left
      const ly = (a.y + b.y) / 2 - rect.top
      const sx = pinch.mx - rect.left
      const sy = pinch.my - rect.top
      const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, (pinch.k * dist) / pinch.dist))
      const s = k / pinch.k
      setView({ k, x: lx - (sx - pinch.x) * s, y: ly - (sy - pinch.y) * s })
      return
    }
    const pan = panRef.current
    if (pan && pan.pointerId === event.pointerId) {
      const dx = event.clientX - pan.startX
      const dy = event.clientY - pan.startY
      if (!pan.moved && Math.hypot(dx, dy) > 3) pan.moved = true
      if (pan.moved) setView((current) => ({ ...current, x: pan.viewX + dx, y: pan.viewY + dy }))
      return
    }
    const drag = itemDragRef.current
    if (drag && drag.pointerId === event.pointerId) {
      const dx = (event.clientX - drag.startX) / view.k
      const dy = (event.clientY - drag.startY) / view.k
      if (!drag.moved && Math.hypot(dx, dy) * view.k > 3) {
        drag.moved = true
        pushHistory(drag.snapshot)
      }
      if (drag.moved) {
        applyBoard(
          (board) => ({
            ...board,
            items: board.items.map((item) => {
              const original = drag.original.get(item.id)
              if (!original) return item
              let nx = original.x + dx
              let ny = original.y + dy
              if (snap) {
                nx = Math.round(nx / GRID) * GRID
                ny = Math.round(ny / GRID) * GRID
              }
              return { ...item, x: nx, y: ny }
            })
          }),
          { history: false }
        )
      }
      return
    }
    const resize = resizeRef.current
    if (resize && resize.pointerId === event.pointerId) {
      const dx = (event.clientX - resize.startX) / view.k
      const dy = (event.clientY - resize.startY) / view.k
      if (!resize.moved && Math.hypot(dx, dy) * view.k > 3) {
        resize.moved = true
        pushHistory(resize.snapshot)
      }
      if (resize.moved) {
        let w = Math.max(48, resize.w + dx)
        let h = Math.max(36, resize.h + dy)
        if (snap) {
          w = Math.round(w / GRID) * GRID
          h = Math.round(h / GRID) * GRID
        }
        applyBoard(
          (board) => ({
            ...board,
            items: board.items.map((item) => (item.id === resize.itemId ? { ...item, w, h } : item))
          }),
          { history: false }
        )
      }
      return
    }
    const connect = connectRef.current
    if (connect && connect.pointerId === event.pointerId) {
      const point = boardPoint(event.clientX, event.clientY)
      const hover = itemAtPoint(items, point.x, point.y, connect.fromId)
      connect.pointer = point
      connect.hoverId = hover?.id ?? null
      setConnectDraft({
        fromId: connect.fromId,
        fromSide: connect.fromSide,
        start: connect.start,
        pointer: point,
        hoverId: connect.hoverId
      })
      return
    }
    const draw = drawRef.current
    if (draw && draw.pointerId === event.pointerId) {
      const point = boardPoint(event.clientX, event.clientY)
      const lastX = draw.points[draw.points.length - 2]
      const lastY = draw.points[draw.points.length - 1]
      if (Math.hypot(point.x - lastX, point.y - lastY) > 1.5 / view.k) {
        draw.points.push(point.x, point.y)
        setDraftDraw([...draw.points])
      }
      return
    }
    const shape = shapeRef.current
    if (shape && shape.pointerId === event.pointerId) {
      const point = boardPoint(event.clientX, event.clientY)
      setDraftShape({
        x: Math.min(shape.startX, point.x),
        y: Math.min(shape.startY, point.y),
        w: Math.abs(point.x - shape.startX),
        h: Math.abs(point.y - shape.startY)
      })
      return
    }
    const marqueeGesture = marqueeRef.current
    if (marqueeGesture && marqueeGesture.pointerId === event.pointerId) {
      const point = boardPoint(event.clientX, event.clientY)
      setMarquee({
        x: Math.min(marqueeGesture.startX, point.x),
        y: Math.min(marqueeGesture.startY, point.y),
        w: Math.abs(point.x - marqueeGesture.startX),
        h: Math.abs(point.y - marqueeGesture.startY)
      })
      return
    }
    const eraser = eraserRef.current
    if (eraser && eraser.pointerId === event.pointerId) {
      const point = boardPoint(event.clientX, event.clientY)
      eraseAt(point.x, point.y)
      return
    }
    updateHoverEdge(event)
  }

  const onCanvasPointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const el = canvasRef.current
    if (el) {
      try {
        if (el.hasPointerCapture(event.pointerId)) el.releasePointerCapture(event.pointerId)
      } catch {
        // Already released.
      }
    }
    touchesRef.current.delete(event.pointerId)
    if (touchesRef.current.size < 2) pinchRef.current = null
    const pan = panRef.current
    if (pan && pan.pointerId === event.pointerId) {
      panRef.current = null
      setPanning(false)
    }
    const drag = itemDragRef.current
    if (drag && drag.pointerId === event.pointerId) itemDragRef.current = null
    const resize = resizeRef.current
    if (resize && resize.pointerId === event.pointerId) resizeRef.current = null
    const connect = connectRef.current
    if (connect && connect.pointerId === event.pointerId) {
      const point = boardPoint(event.clientX, event.clientY)
      const hover = itemAtPoint(items, point.x, point.y, connect.fromId)
      connect.pointer = point
      connect.hoverId = hover?.id ?? connect.hoverId
      connectRef.current = null
      setConnectDraft(null)
      setHoverEdge(null)
      finishConnect(connect)
    }
    const draw = drawRef.current
    if (draw && draw.pointerId === event.pointerId) {
      drawRef.current = null
      setDraftDraw(null)
      commitDraw(draw.points)
    }
    const shape = shapeRef.current
    if (shape && shape.pointerId === event.pointerId) {
      shapeRef.current = null
      const point = boardPoint(event.clientX, event.clientY)
      const draft = {
        x: Math.min(shape.startX, point.x),
        y: Math.min(shape.startY, point.y),
        w: Math.abs(point.x - shape.startX),
        h: Math.abs(point.y - shape.startY)
      }
      setDraftShape(null)
      commitShapeDraft(draft)
    }
    const marqueeGesture = marqueeRef.current
    if (marqueeGesture && marqueeGesture.pointerId === event.pointerId) {
      marqueeRef.current = null
      const point = boardPoint(event.clientX, event.clientY)
      const box = {
        x: Math.min(marqueeGesture.startX, point.x),
        y: Math.min(marqueeGesture.startY, point.y),
        w: Math.abs(point.x - marqueeGesture.startX),
        h: Math.abs(point.y - marqueeGesture.startY)
      }
      setMarquee(null)
      finishMarquee(marqueeGesture, box)
    }
    const eraser = eraserRef.current
    if (eraser && eraser.pointerId === event.pointerId) eraserRef.current = null
    if (touchesRef.current.size === 0) setPanning(false)
  }

  const clearGestures = (): void => {
    panRef.current = null
    itemDragRef.current = null
    resizeRef.current = null
    connectRef.current = null
    drawRef.current = null
    eraserRef.current = null
    marqueeRef.current = null
    shapeRef.current = null
    pinchRef.current = null
    touchesRef.current.clear()
    setPanning(false)
    setDraftDraw(null)
    setDraftShape(null)
    setMarquee(null)
    setConnectDraft(null)
    setHoverEdge(null)
  }

  const onCanvasContextMenu = (event: ReactMouseEvent<HTMLDivElement>): void => {
    event.preventDefault()
    const target = event.target as HTMLElement
    const itemEl = target.closest('[data-board-item]')
    const linkEl = target.closest('[data-board-link]')
    const itemId = itemEl instanceof HTMLElement ? (itemEl.dataset.boardItem ?? null) : null
    const linkId = linkEl instanceof HTMLElement ? (linkEl.dataset.boardLink ?? null) : null
    const point = boardPoint(event.clientX, event.clientY)
    if (itemId) {
      setSelectedIds(new Set([itemId]))
      setSelectedLinkId(null)
    } else if (linkId) {
      setSelectedLinkId(linkId)
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set())
      setSelectedLinkId(null)
    }
    setContextMenu({
      x: Math.min(event.clientX, window.innerWidth - 220),
      y: Math.min(event.clientY, window.innerHeight - 300),
      itemId,
      linkId,
      boardX: point.x,
      boardY: point.y
    })
  }

  useLayoutEffect(() => {
    if (fittedFor === noteId) return
    const el = canvasRef.current
    if (!el || !data) return
    const frame = requestAnimationFrame(() => {
      setFittedFor(noteId)
      setView(fitTransformFor(data.items, el.clientWidth, el.clientHeight, fitInsetFor(dockOpen)))
    })
    return () => cancelAnimationFrame(frame)
  }, [noteId, fittedFor, data, dockOpen])

  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const onWheel = (event: WheelEvent): void => {
      const target = event.target as HTMLElement | null
      if (
        target?.closest?.(
          'input, textarea, select, .board__dock, .board__inspector, .board__menu, .board__titlebar'
        )
      ) {
        return
      }
      event.preventDefault()
      const rect = el.getBoundingClientRect()
      const mx = event.clientX - rect.left
      const my = event.clientY - rect.top
      const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0016))
      setView((current) => {
        const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, current.k * factor))
        const s = k / current.k
        return { k, x: mx - (mx - current.x) * s, y: my - (my - current.y) * s }
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  useEffect(() => {
    const down = (event: KeyboardEvent): void => keyRef.current(event)
    const up = (event: KeyboardEvent): void => keyUpRef.current(event)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [])

  useEffect(() => {
    const clear = (event: PointerEvent): void => {
      touchesRef.current.delete(event.pointerId)
      if (touchesRef.current.size < 2) pinchRef.current = null
      if (panRef.current?.pointerId === event.pointerId) {
        panRef.current = null
        setPanning(false)
      }
      if (itemDragRef.current?.pointerId === event.pointerId) itemDragRef.current = null
      if (resizeRef.current?.pointerId === event.pointerId) resizeRef.current = null
      if (connectRef.current?.pointerId === event.pointerId) {
        connectRef.current = null
        setConnectDraft(null)
      }
      if (drawRef.current?.pointerId === event.pointerId) {
        drawRef.current = null
        setDraftDraw(null)
      }
      if (eraserRef.current?.pointerId === event.pointerId) eraserRef.current = null
      if (marqueeRef.current?.pointerId === event.pointerId) {
        marqueeRef.current = null
        setMarquee(null)
      }
      if (shapeRef.current?.pointerId === event.pointerId) {
        shapeRef.current = null
        setDraftShape(null)
      }
    }
    const blur = (): void => {
      spaceRef.current = false
      setSpaceHeld(false)
    }
    window.addEventListener('pointerup', clear)
    window.addEventListener('pointercancel', clear)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('pointerup', clear)
      window.removeEventListener('pointercancel', clear)
      window.removeEventListener('blur', blur)
    }
  }, [])

  useEffect(() => {
    keyRef.current = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null
      if (target?.closest?.('input, textarea, select, [contenteditable="true"]')) {
        if (event.key === 'Escape') {
          target.blur()
          setEditingId(null)
        }
        return
      }
      // Only steal shortcuts while the board (or the page body) owns focus.
      if (target && target !== document.body && !canvasRef.current?.contains(target)) return
      const mod = event.metaKey || event.ctrlKey
      if (event.code === 'Space') {
        event.preventDefault()
        if (!spaceRef.current) {
          spaceRef.current = true
          setSpaceHeld(true)
        }
        return
      }
      if (mod) {
        const key = event.key.toLowerCase()
        if (key === 'z') {
          event.preventDefault()
          if (event.shiftKey) redo()
          else undo()
          return
        }
        if (key === 'y') {
          event.preventDefault()
          redo()
          return
        }
        if (key === 'd') {
          event.preventDefault()
          duplicateSelection()
          return
        }
        if (key === 'a') {
          event.preventDefault()
          setSelectedIds(new Set(items.map((item) => item.id)))
          setSelectedLinkId(null)
          return
        }
        if (key === 'c') {
          event.preventDefault()
          copySelection()
          return
        }
        if (key === 'v') {
          event.preventDefault()
          pasteClipboard()
          return
        }
        if (key === '0') {
          event.preventDefault()
          fitView()
          return
        }
        if (key === '=' || key === '+') {
          event.preventDefault()
          zoomStep(1)
          return
        }
        if (key === '-') {
          event.preventDefault()
          zoomStep(-1)
          return
        }
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        clearGestures()
        setEditingId(null)
        setSelectedIds(new Set())
        setSelectedLinkId(null)
        setContextMenu(null)
        setTool('select')
        return
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault()
        deleteSelection()
        return
      }
      if (event.key === 'Enter') {
        if (singleItem && singleItem.type !== 'draw') {
          event.preventDefault()
          beginEdit(singleItem)
        }
        return
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        nudgeSelection(event.shiftKey ? -10 : -1, 0)
        return
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault()
        nudgeSelection(event.shiftKey ? 10 : 1, 0)
        return
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault()
        nudgeSelection(0, event.shiftKey ? -10 : -1)
        return
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        nudgeSelection(0, event.shiftKey ? 10 : 1)
        return
      }
      const key = event.key.toLowerCase()
      if (key === 'v') setTool('select')
      else if (key === 'h') setTool('hand')
      else if (key === 't') setTool('text')
      else if (key === 's') setTool('shape')
      else if (key === 'd') setTool('draw')
      else if (key === 'e') setTool('eraser')
      else if (key === 'c') setTool('connect')
    }

    keyUpRef.current = (event: KeyboardEvent): void => {
      if (event.code === 'Space') {
        spaceRef.current = false
        setSpaceHeld(false)
      }
    }
  })

  if (!data) return <p className="study__muted">This page is not valid board JSON.</p>

  const linkRender = links.flatMap((link) => {
    const from = itemMap.get(link.from)
    const to = itemMap.get(link.to)
    if (!from || !to) return []
    return [
      {
        link,
        geometry: buildLinkGeometry(from, to, link.fromSide, link.toSide, link.style ?? 'curve')
      }
    ]
  })

  const activeColor = selectedLink
    ? (selectedLink.color ?? linkColor)
    : singleItem
      ? singleItem.type === 'text'
        ? (singleItem.accent ?? textAccent)
        : singleItem.type === 'shape'
          ? singleItem.fill
          : singleItem.color
      : tool === 'draw'
        ? drawColor
        : tool === 'connect'
          ? linkColor
          : tool === 'shape'
            ? shapeFill
            : textAccent

  const showInspector = selectedLink !== null || selectedItems.length > 0

  return (
    <div
      className={`board${panning ? ' is-panning' : ''}${spaceHeld || tool === 'hand' ? ' is-hand' : ''}${
        tool === 'draw' || tool === 'eraser' ? ' is-draw' : ''
      }${tool === 'shape' || tool === 'text' || tool === 'connect' ? ' is-crosshair' : ''}`}
      ref={canvasRef}
      role="application"
      aria-label="Board canvas. Drag to pan, scroll to zoom, double-click to edit."
      style={{
        backgroundColor: 'var(--board-bg)',
        backgroundImage: grid
          ? 'radial-gradient(circle, var(--board-dot) 1px, transparent 1px)'
          : 'none',
        backgroundSize: `${GRID * view.k}px ${GRID * view.k}px`,
        backgroundPosition: `${view.x}px ${view.y}px`
      }}
      onPointerDown={onCanvasPointerDown}
      onPointerMove={onCanvasPointerMove}
      onPointerLeave={() => setHoverEdge((current) => (current ? null : current))}
      onPointerUp={onCanvasPointerUp}
      onPointerCancel={clearGestures}
      onContextMenu={onCanvasContextMenu}
    >
      <div
        className="board__viewport"
        style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}
      >
        <svg className="board__links" width={1} height={1} aria-hidden="true">
          {linkRender.map(({ link, geometry }) => {
            const color = link.color ?? '#a5b4fc'
            const selected = selectedLinkId === link.id
            return (
              <g
                key={link.id}
                data-board-link={link.id}
                className={`board__link${selected ? ' is-selected' : ''}`}
                onPointerDown={(event) => {
                  event.stopPropagation()
                  setSelectedLinkId(link.id)
                  setSelectedIds(new Set())
                  setEditingId(null)
                }}
              >
                <path
                  className="board__link-hit"
                  d={geometry.d}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={14 / view.k}
                  pointerEvents="stroke"
                />
                {selected && (
                  <path
                    d={geometry.d}
                    fill="none"
                    stroke={color}
                    strokeOpacity={0.18}
                    strokeWidth={10 / view.k}
                    strokeLinecap="round"
                    pointerEvents="none"
                  />
                )}
                <path
                  d={geometry.d}
                  fill="none"
                  stroke={color}
                  strokeWidth={(selected ? 2.8 : 2) / view.k}
                  strokeLinecap="round"
                  strokeDasharray={link.dashed ? `${8 / view.k} ${6 / view.k}` : undefined}
                  pointerEvents="none"
                />
                {link.arrowEnd !== false && (
                  <polygon
                    points={arrowPoints(geometry.end, geometry.endDir, 10 / view.k)}
                    fill={color}
                    pointerEvents="none"
                  />
                )}
                {link.arrowStart === true && (
                  <polygon
                    points={arrowPoints(geometry.start, geometry.startDir, 10 / view.k)}
                    fill={color}
                    pointerEvents="none"
                  />
                )}
                {link.label && (
                  <text
                    x={geometry.mid.x}
                    y={geometry.mid.y}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fontSize={12 / view.k}
                    fill={color}
                    stroke="var(--board-bg)"
                    strokeWidth={4 / view.k}
                    paintOrder="stroke"
                    pointerEvents="none"
                  >
                    {link.label}
                  </text>
                )}
              </g>
            )
          })}
        </svg>

        {items.map((item, index) => {
          const selected = selectedIds.has(item.id)
          const editing = editingId === item.id
          const connectTarget = connectDraft?.hoverId === item.id
          const hoverSide = canConnect && hoverEdge?.itemId === item.id ? hoverEdge.side : null
          const edgeSide = editing
            ? null
            : connectDraft?.fromId === item.id
              ? connectDraft.fromSide
              : hoverSide
          const zIndex = selected ? 1000 : index + 1
          const commonProps = {
            'data-board-item': item.id,
            className: `board__item board__item--${item.type}${selected ? ' is-selected' : ''}${
              connectTarget ? ' is-connect-target' : ''
            }${edgeSide ? ' is-edge-hover' : ''}`,
            style: {
              left: item.x,
              top: item.y,
              width: item.w,
              height: item.h,
              zIndex,
              cursor: edgeSide ? 'crosshair' : undefined
            },
            onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) =>
              onItemPointerDown(event, item),
            onDoubleClick: (event: ReactMouseEvent<HTMLDivElement>) =>
              onItemDoubleClick(event, item)
          }

          if (item.type === 'text') {
            const accent = item.accent ?? '#4b5370'
            const headerColor = isLightColor(accent) ? '#1b1d24' : '#f4f5f9'
            return (
              <div key={item.id} {...commonProps}>
                <div className="board__text-card">
                  {item.title && !editing ? (
                    <div
                      className="board__text-head"
                      style={{ background: accent, color: headerColor }}
                    >
                      {item.title}
                    </div>
                  ) : null}
                  {editing ? (
                    <div
                      className="board__text-editor"
                      onBlur={(event) => {
                        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                          setEditingId(null)
                        }
                      }}
                    >
                      <input
                        autoFocus
                        className="board__text-title"
                        style={{ background: accent, color: headerColor }}
                        value={item.title ?? ''}
                        placeholder="Title (optional)"
                        aria-label="Text box title"
                        onChange={(event) =>
                          patchItem(item.id, { title: event.target.value }, { history: false })
                        }
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') {
                            event.preventDefault()
                            setEditingId(null)
                          }
                        }}
                      />
                      <textarea
                        className="board__text-body"
                        style={{ fontSize: item.fontSize ?? 14 }}
                        value={item.body}
                        placeholder="Write something…"
                        aria-label="Text box body"
                        onChange={(event) =>
                          patchItem(item.id, { body: event.target.value }, { history: false })
                        }
                        onKeyDown={(event) => {
                          if (event.key === 'Escape') {
                            event.preventDefault()
                            setEditingId(null)
                          }
                        }}
                      />
                    </div>
                  ) : (
                    <div
                      className={`board__text-body-view${item.body ? '' : ' is-empty'}`}
                      style={{ fontSize: item.fontSize ?? 14 }}
                    >
                      {item.body || 'Double-click to write…'}
                    </div>
                  )}
                </div>
                <EdgeHighlight side={edgeSide} />
                {selected && selectedIds.size === 1 && !editing && (
                  <span
                    className="board__resize"
                    title="Resize"
                    onPointerDown={(event) => onResizePointerDown(event, item)}
                  />
                )}
              </div>
            )
          }

          if (item.type === 'shape') {
            return (
              <div key={item.id} {...commonProps}>
                <svg className="board__shape-svg" width={item.w} height={item.h} aria-hidden="true">
                  <ShapeGraphic item={item} />
                </svg>
                {editing ? (
                  <div
                    className="board__shape-label is-editing"
                    onBlur={(event) => {
                      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                        setEditingId(null)
                      }
                    }}
                  >
                    <textarea
                      autoFocus
                      className="board__shape-input"
                      style={{ fontSize: item.fontSize ?? 14, color: item.textColor }}
                      value={item.text ?? ''}
                      placeholder="Label"
                      aria-label="Shape label"
                      onChange={(event) =>
                        patchItem(item.id, { text: event.target.value }, { history: false })
                      }
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          event.preventDefault()
                          setEditingId(null)
                        }
                      }}
                    />
                  </div>
                ) : item.text ? (
                  <div
                    className="board__shape-label"
                    style={{ fontSize: item.fontSize ?? 14, color: item.textColor }}
                  >
                    {item.text}
                  </div>
                ) : null}
                <EdgeHighlight side={edgeSide} />
                {selected && selectedIds.size === 1 && !editing && (
                  <span
                    className="board__resize"
                    title="Resize"
                    onPointerDown={(event) => onResizePointerDown(event, item)}
                  />
                )}
              </div>
            )
          }

          const relativePoints = item.points.map((value, pointIndex) =>
            pointIndex % 2 === 0 ? value * item.w : value * item.h
          )
          return (
            <div key={item.id} {...commonProps}>
              <svg className="board__draw-svg" width={item.w} height={item.h} aria-hidden="true">
                <path
                  d={drawPath(relativePoints)}
                  fill="none"
                  stroke={item.color}
                  strokeWidth={item.width}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <EdgeHighlight side={edgeSide} />
              {selected && selectedIds.size === 1 && (
                <span
                  className="board__resize"
                  title="Resize"
                  onPointerDown={(event) => onResizePointerDown(event, item)}
                />
              )}
            </div>
          )
        })}

        <svg className="board__overlay" width={1} height={1} aria-hidden="true">
          {draftDraw && (
            <path
              d={drawPath(draftDraw)}
              fill="none"
              stroke={drawColor}
              strokeWidth={drawWidth}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          {connectDraft &&
            (() => {
              const geometry = previewGeometry(
                connectDraft.start,
                connectDraft.pointer,
                connectDraft.fromSide
              )
              return (
                <>
                  <path
                    d={geometry.d}
                    fill="none"
                    stroke={linkColor}
                    strokeWidth={2 / view.k}
                    strokeDasharray={`${7 / view.k} ${5 / view.k}`}
                    strokeLinecap="round"
                  />
                  <polygon
                    points={arrowPoints(geometry.end, geometry.endDir, 9 / view.k)}
                    fill={linkColor}
                  />
                </>
              )
            })()}
        </svg>

        {draftShape && (
          <div
            className="board__draft"
            style={{
              left: draftShape.x,
              top: draftShape.y,
              width: draftShape.w,
              height: draftShape.h,
              borderRadius: shapeKind === 'ellipse' ? '50%' : shapeKind === 'round' ? '14px' : '4px'
            }}
          />
        )}
        {marquee && (
          <div
            className="board__marquee"
            style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }}
          />
        )}
      </div>

      <div className="board__titlebar" onPointerDown={(event) => event.stopPropagation()}>
        <MindmapIcon size={15} />
        <input
          value={noteTitle}
          placeholder="Untitled board"
          spellCheck={false}
          aria-label="Board name"
          onChange={(event) => updateNote(noteId, { title: event.target.value })}
        />
        <span className="board__titlebar-meta">
          {items.length} {items.length === 1 ? 'component' : 'components'} · {links.length}{' '}
          {links.length === 1 ? 'link' : 'links'}
        </span>
      </div>

      <aside
        className={`board__dock${dockOpen ? '' : ' is-collapsed'}`}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="board__dock-head">
          {dockOpen && <span>Components</span>}
          <button
            type="button"
            className="board__icon-btn"
            title={dockOpen ? 'Collapse components' : 'Expand components'}
            aria-label={dockOpen ? 'Collapse components' : 'Expand components'}
            onClick={() => setDockOpen((open) => !open)}
          >
            {dockOpen ? '‹' : '›'}
          </button>
        </div>
        {dockOpen && (
          <div className="board__dock-scroll">
            <section className="board__section">
              <p className="board__section-title">Insert</p>
              <div className="board__grid-buttons">
                <button
                  type="button"
                  className="board__insert"
                  onClick={() => {
                    const center = viewCenter()
                    addTextAt(center.x, center.y)
                  }}
                >
                  <TextToolIcon size={14} />
                  Text box
                </button>
                <button
                  type="button"
                  className="board__insert"
                  onClick={() => {
                    const center = viewCenter()
                    addTextAt(center.x, center.y, {
                      title: 'Note',
                      body: '',
                      accent: '#f5c542'
                    })
                  }}
                >
                  <MindmapIcon size={14} />
                  Note
                </button>
                <button
                  type="button"
                  className={`board__insert${tool === 'shape' ? ' is-active' : ''}`}
                  onClick={() => {
                    const center = viewCenter()
                    addShapeAt(center.x, center.y, shapeKind)
                  }}
                >
                  <ShapesIcon size={14} />
                  Shape
                </button>
                <button
                  type="button"
                  className={`board__insert${tool === 'connect' ? ' is-active' : ''}`}
                  onClick={() => setTool('connect')}
                >
                  <ConnectorIcon size={14} />
                  Connector
                </button>
                <button
                  type="button"
                  className={`board__insert${tool === 'draw' ? ' is-active' : ''}`}
                  onClick={() => setTool('draw')}
                >
                  <PenToolIcon size={14} />
                  Draw
                </button>
                <button
                  type="button"
                  className={`board__insert${tool === 'eraser' ? ' is-active' : ''}`}
                  onClick={() => setTool('eraser')}
                >
                  <EraserIcon size={14} />
                  Eraser
                </button>
              </div>
            </section>

            <section className="board__section">
              <p className="board__section-title">Shapes</p>
              <div className="board__shape-grid">
                {(Object.keys(SHAPE_LABELS) as BoardShapeKind[]).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    className={`board__shape-btn${
                      tool === 'shape' && shapeKind === kind ? ' is-active' : ''
                    }`}
                    title={SHAPE_LABELS[kind]}
                    aria-label={SHAPE_LABELS[kind]}
                    onClick={() => {
                      setShapeKind(kind)
                      setTool('shape')
                    }}
                  >
                    <ShapeGlyph kind={kind} />
                  </button>
                ))}
              </div>
            </section>

            <section className="board__section">
              <p className="board__section-title">Colour</p>
              <Swatches value={activeColor} onChange={applyPalette} />
              {(tool === 'draw' || singleItem?.type === 'draw') && (
                <label className="board__range">
                  <span>Stroke {Math.round(drawWidth)}px</span>
                  <input
                    type="range"
                    min={1}
                    max={16}
                    step={1}
                    value={drawWidth}
                    onChange={(event) => setDrawWidth(Number(event.target.value))}
                  />
                </label>
              )}
            </section>

            <section className="board__section">
              <p className="board__section-title">Board</p>
              <div className="board__toggle-row">
                <button
                  type="button"
                  className={`board__toggle${grid ? ' is-active' : ''}`}
                  onClick={() => toggleSetting('grid')}
                >
                  <GridIcon size={13} />
                  Grid
                </button>
                <button
                  type="button"
                  className={`board__toggle${snap ? ' is-active' : ''}`}
                  onClick={() => toggleSetting('snap')}
                >
                  <MagnetIcon size={13} />
                  Snap
                </button>
              </div>
              <button type="button" className="board__toggle" onClick={fitView}>
                <FitIcon size={13} />
                Fit to view
              </button>
              <div className="board__stats">
                <span>{items.length} components</span>
                <span>{links.length} links</span>
              </div>
            </section>
          </div>
        )}
      </aside>

      {showInspector && (
        <aside className="board__inspector" onPointerDown={(event) => event.stopPropagation()}>
          {selectedLink ? (
            <>
              <div className="board__inspector-head">
                <span className="board__inspector-title">Connection</span>
                <button
                  type="button"
                  className="board__icon-btn"
                  title="Close inspector"
                  aria-label="Close inspector"
                  onClick={() => setSelectedLinkId(null)}
                >
                  <XIcon size={14} />
                </button>
              </div>
              <label className="board__field">
                <span className="board__field-label">Label</span>
                <input
                  className="board__input"
                  value={selectedLink.label ?? ''}
                  placeholder="Optional label"
                  onFocus={() => pushHistory()}
                  onChange={(event) =>
                    updateLink(selectedLink.id, { label: event.target.value }, { history: false })
                  }
                />
              </label>
              <div className="board__field">
                <span className="board__field-label">Colour</span>
                <Swatches
                  value={selectedLink.color ?? linkColor}
                  onChange={(color) => updateLink(selectedLink.id, { color })}
                />
              </div>
              <div className="board__field">
                <span className="board__field-label">Style</span>
                <div className="board__seg">
                  {(['curve', 'straight', 'elbow'] as BoardLinkStyle[]).map((style) => (
                    <button
                      key={style}
                      type="button"
                      className={(selectedLink.style ?? 'curve') === style ? 'is-active' : ''}
                      onClick={() => updateLink(selectedLink.id, { style })}
                    >
                      {style === 'curve' ? 'Curve' : style === 'straight' ? 'Straight' : 'Elbow'}
                    </button>
                  ))}
                </div>
              </div>
              <label className="board__check">
                <input
                  type="checkbox"
                  checked={selectedLink.dashed === true}
                  onChange={(event) =>
                    updateLink(selectedLink.id, { dashed: event.target.checked })
                  }
                />
                Dashed
              </label>
              <label className="board__check">
                <input
                  type="checkbox"
                  checked={selectedLink.arrowStart === true}
                  onChange={(event) =>
                    updateLink(selectedLink.id, { arrowStart: event.target.checked })
                  }
                />
                Start arrow
              </label>
              <label className="board__check">
                <input
                  type="checkbox"
                  checked={selectedLink.arrowEnd !== false}
                  onChange={(event) =>
                    updateLink(selectedLink.id, { arrowEnd: event.target.checked })
                  }
                />
                End arrow
              </label>
              <button
                type="button"
                className="board__mini-btn board__mini-btn--danger"
                onClick={() => removeLink(selectedLink.id)}
              >
                <TrashIcon size={13} />
                Delete connection
              </button>
            </>
          ) : singleItem ? (
            <>
              <div className="board__inspector-head">
                <span className="board__inspector-title">
                  {singleItem.type === 'text'
                    ? 'Text box'
                    : singleItem.type === 'shape'
                      ? 'Shape'
                      : 'Drawing'}
                </span>
                <button
                  type="button"
                  className="board__icon-btn"
                  title="Close inspector"
                  aria-label="Close inspector"
                  onClick={() => setSelectedIds(new Set())}
                >
                  <XIcon size={14} />
                </button>
              </div>
              {singleItem.type === 'text' && (
                <>
                  <label className="board__field">
                    <span className="board__field-label">Title</span>
                    <input
                      className="board__input"
                      value={singleItem.title ?? ''}
                      placeholder="Optional title"
                      onFocus={() => pushHistory()}
                      onChange={(event) =>
                        patchItem(singleItem.id, { title: event.target.value }, { history: false })
                      }
                    />
                  </label>
                  <label className="board__field">
                    <span className="board__field-label">Body</span>
                    <textarea
                      className="board__textarea"
                      value={singleItem.body}
                      placeholder="Write something…"
                      onFocus={() => pushHistory()}
                      onChange={(event) =>
                        patchItem(singleItem.id, { body: event.target.value }, { history: false })
                      }
                    />
                  </label>
                  <div className="board__field">
                    <span className="board__field-label">Accent</span>
                    <Swatches
                      value={singleItem.accent ?? textAccent}
                      onChange={(color) => patchItem(singleItem.id, { accent: color })}
                    />
                  </div>
                  <div className="board__row">
                    <NumberField
                      label="Width"
                      value={singleItem.w}
                      min={48}
                      onFocus={() => pushHistory()}
                      onChange={(value) =>
                        patchItem(singleItem.id, { w: Math.max(48, value) }, { history: false })
                      }
                    />
                    <NumberField
                      label="Height"
                      value={singleItem.h}
                      min={36}
                      onFocus={() => pushHistory()}
                      onChange={(value) =>
                        patchItem(singleItem.id, { h: Math.max(36, value) }, { history: false })
                      }
                    />
                  </div>
                  <NumberField
                    label="Text size"
                    value={singleItem.fontSize ?? 14}
                    min={9}
                    max={72}
                    onFocus={() => pushHistory()}
                    onChange={(value) =>
                      patchItem(singleItem.id, { fontSize: value }, { history: false })
                    }
                  />
                </>
              )}
              {singleItem.type === 'shape' && (
                <>
                  <label className="board__field">
                    <span className="board__field-label">Shape</span>
                    <select
                      className="board__select"
                      value={singleItem.shape}
                      onChange={(event) =>
                        patchItem(singleItem.id, {
                          shape: event.target.value as BoardShapeKind
                        })
                      }
                    >
                      {(Object.keys(SHAPE_LABELS) as BoardShapeKind[]).map((kind) => (
                        <option key={kind} value={kind}>
                          {SHAPE_LABELS[kind]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="board__field">
                    <span className="board__field-label">Label</span>
                    <input
                      className="board__input"
                      value={singleItem.text ?? ''}
                      placeholder="Optional label"
                      onFocus={() => pushHistory()}
                      onChange={(event) =>
                        patchItem(singleItem.id, { text: event.target.value }, { history: false })
                      }
                    />
                  </label>
                  <div className="board__field">
                    <span className="board__field-label">Fill</span>
                    <Swatches
                      value={singleItem.fill}
                      onChange={(color) => patchItem(singleItem.id, { fill: color, stroke: color })}
                    />
                  </div>
                  <div className="board__field">
                    <span className="board__field-label">Stroke</span>
                    <Swatches
                      value={singleItem.stroke}
                      onChange={(color) => patchItem(singleItem.id, { stroke: color })}
                    />
                  </div>
                  <label className="board__range">
                    <span>Stroke {singleItem.strokeWidth}px</span>
                    <input
                      type="range"
                      min={1}
                      max={10}
                      step={0.5}
                      value={singleItem.strokeWidth}
                      onPointerDown={() => pushHistory()}
                      onChange={(event) =>
                        patchItem(
                          singleItem.id,
                          { strokeWidth: Number(event.target.value) },
                          { history: false }
                        )
                      }
                    />
                  </label>
                  <div className="board__row">
                    <NumberField
                      label="Width"
                      value={singleItem.w}
                      min={48}
                      onFocus={() => pushHistory()}
                      onChange={(value) =>
                        patchItem(singleItem.id, { w: Math.max(48, value) }, { history: false })
                      }
                    />
                    <NumberField
                      label="Height"
                      value={singleItem.h}
                      min={36}
                      onFocus={() => pushHistory()}
                      onChange={(value) =>
                        patchItem(singleItem.id, { h: Math.max(36, value) }, { history: false })
                      }
                    />
                  </div>
                  <NumberField
                    label="Text size"
                    value={singleItem.fontSize ?? 14}
                    min={9}
                    max={72}
                    onFocus={() => pushHistory()}
                    onChange={(value) =>
                      patchItem(singleItem.id, { fontSize: value }, { history: false })
                    }
                  />
                </>
              )}
              {singleItem.type === 'draw' && (
                <>
                  <div className="board__field">
                    <span className="board__field-label">Colour</span>
                    <Swatches
                      value={singleItem.color}
                      onChange={(color) => patchItem(singleItem.id, { color })}
                    />
                  </div>
                  <label className="board__range">
                    <span>Stroke {singleItem.width}px</span>
                    <input
                      type="range"
                      min={1}
                      max={24}
                      step={0.5}
                      value={singleItem.width}
                      onPointerDown={() => pushHistory()}
                      onChange={(event) =>
                        patchItem(
                          singleItem.id,
                          { width: Number(event.target.value) },
                          { history: false }
                        )
                      }
                    />
                  </label>
                  <div className="board__row">
                    <NumberField
                      label="Width"
                      value={singleItem.w}
                      min={8}
                      onFocus={() => pushHistory()}
                      onChange={(value) =>
                        patchItem(singleItem.id, { w: Math.max(8, value) }, { history: false })
                      }
                    />
                    <NumberField
                      label="Height"
                      value={singleItem.h}
                      min={8}
                      onFocus={() => pushHistory()}
                      onChange={(value) =>
                        patchItem(singleItem.id, { h: Math.max(8, value) }, { history: false })
                      }
                    />
                  </div>
                </>
              )}
              <div className="board__row">
                <button
                  type="button"
                  className="board__mini-btn"
                  onClick={() => sendToBack(singleItem.id)}
                >
                  <LayersIcon size={13} />
                  Back
                </button>
                <button
                  type="button"
                  className="board__mini-btn"
                  onClick={() => bringToFront(singleItem.id)}
                >
                  <LayersIcon size={13} />
                  Front
                </button>
              </div>
              <div className="board__row">
                <button
                  type="button"
                  className="board__mini-btn"
                  onClick={() => duplicateSelection()}
                >
                  <CopyIcon size={13} />
                  Duplicate
                </button>
                <button
                  type="button"
                  className="board__mini-btn board__mini-btn--danger"
                  onClick={() => deleteSelection()}
                >
                  <TrashIcon size={13} />
                  Delete
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="board__inspector-head">
                <span className="board__inspector-title">{selectedItems.length} selected</span>
                <button
                  type="button"
                  className="board__icon-btn"
                  title="Close inspector"
                  aria-label="Close inspector"
                  onClick={() => setSelectedIds(new Set())}
                >
                  <XIcon size={14} />
                </button>
              </div>
              <div className="board__field">
                <span className="board__field-label">Align</span>
                <div className="board__align-grid">
                  <button type="button" onClick={() => alignSelection('left')}>
                    Left
                  </button>
                  <button type="button" onClick={() => alignSelection('centerX')}>
                    Center
                  </button>
                  <button type="button" onClick={() => alignSelection('right')}>
                    Right
                  </button>
                  <button type="button" onClick={() => alignSelection('top')}>
                    Top
                  </button>
                  <button type="button" onClick={() => alignSelection('centerY')}>
                    Middle
                  </button>
                  <button type="button" onClick={() => alignSelection('bottom')}>
                    Bottom
                  </button>
                </div>
              </div>
              <div className="board__row">
                <button
                  type="button"
                  className="board__mini-btn"
                  onClick={() => duplicateSelection()}
                >
                  <CopyIcon size={13} />
                  Duplicate
                </button>
                <button
                  type="button"
                  className="board__mini-btn board__mini-btn--danger"
                  onClick={() => deleteSelection()}
                >
                  <TrashIcon size={13} />
                  Delete
                </button>
              </div>
            </>
          )}
        </aside>
      )}

      {items.length === 0 && (
        <div className="board__empty" onPointerDown={(event) => event.stopPropagation()}>
          <div className="board__empty-card">
            <p className="board__empty-title">Start a board</p>
            <p className="board__empty-text">
              Add a text card, drop in a shape, or draw freely. Drag from any edge to connect
              anything.
            </p>
            <div className="board__empty-actions">
              <button
                type="button"
                onClick={() => {
                  const center = viewCenter()
                  addTextAt(center.x, center.y)
                }}
              >
                <TextToolIcon size={15} />
                Text box
              </button>
              <button
                type="button"
                onClick={() => {
                  const center = viewCenter()
                  addShapeAt(center.x, center.y, 'round')
                }}
              >
                <ShapesIcon size={15} />
                Shape
              </button>
              <button type="button" onClick={() => setTool('draw')}>
                <PenToolIcon size={15} />
                Draw
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="board__toolbar" onPointerDown={(event) => event.stopPropagation()}>
        {TOOLS.map((entry) => {
          const Icon = entry.icon
          return (
            <button
              key={entry.id}
              type="button"
              className={`board__tool${tool === entry.id ? ' is-active' : ''}`}
              title={`${entry.label} (${entry.shortcut})`}
              aria-label={`${entry.label} (${entry.shortcut})`}
              aria-pressed={tool === entry.id}
              onClick={() => setTool(entry.id)}
            >
              <Icon size={18} />
            </button>
          )
        })}
        <span className="board__toolbar-sep" />
        <button
          type="button"
          className="board__tool"
          title="Undo (⌘Z)"
          aria-label="Undo"
          disabled={!canUndo}
          onClick={undo}
        >
          <UndoIcon size={17} />
        </button>
        <button
          type="button"
          className="board__tool"
          title="Redo (⇧⌘Z)"
          aria-label="Redo"
          disabled={!canRedo}
          onClick={redo}
        >
          <RedoIcon size={17} />
        </button>
      </div>

      <div className="board__zoom" onPointerDown={(event) => event.stopPropagation()}>
        <button type="button" title="Fit to view" aria-label="Fit to view" onClick={fitView}>
          <FitIcon size={14} />
        </button>
        <button type="button" title="Zoom out" aria-label="Zoom out" onClick={() => zoomStep(-1)}>
          −
        </button>
        <span>{Math.round(view.k * 100)}%</span>
        <button type="button" title="Zoom in" aria-label="Zoom in" onClick={() => zoomStep(1)}>
          +
        </button>
      </div>

      <div className="board__hint" style={{ left: dockOpen ? 258 : 76 }}>
        {HINTS[tool]}
      </div>

      {contextMenu && (
        <>
          <div
            className="board__menu-backdrop"
            aria-hidden="true"
            onPointerDown={(event) => {
              event.stopPropagation()
              setContextMenu(null)
            }}
            onContextMenu={(event) => {
              event.preventDefault()
              setContextMenu(null)
            }}
          />
          <div
            className="board__menu"
            role="menu"
            style={{ left: contextMenu.x, top: contextMenu.y }}
            onPointerDown={(event) => event.stopPropagation()}
            onContextMenu={(event) => event.preventDefault()}
          >
            {contextMenu.itemId ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    duplicateSelection()
                    setContextMenu(null)
                  }}
                >
                  <CopyIcon size={13} />
                  Duplicate
                </button>
                <button
                  type="button"
                  onClick={() => {
                    bringToFront(contextMenu.itemId as string)
                    setContextMenu(null)
                  }}
                >
                  <LayersIcon size={13} />
                  Bring to front
                </button>
                <button
                  type="button"
                  onClick={() => {
                    sendToBack(contextMenu.itemId as string)
                    setContextMenu(null)
                  }}
                >
                  <LayersIcon size={13} />
                  Send to back
                </button>
                <div className="board__menu-sep" />
                <button
                  type="button"
                  className="is-danger"
                  onClick={() => {
                    deleteSelection()
                    setContextMenu(null)
                  }}
                >
                  <TrashIcon size={13} />
                  Delete
                </button>
              </>
            ) : contextMenu.linkId ? (
              <button
                type="button"
                className="is-danger"
                onClick={() => {
                  removeLink(contextMenu.linkId as string)
                  setContextMenu(null)
                }}
              >
                <TrashIcon size={13} />
                Delete connection
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    addTextAt(contextMenu.boardX, contextMenu.boardY)
                    setContextMenu(null)
                  }}
                >
                  <TextToolIcon size={13} />
                  Text box
                </button>
                <button
                  type="button"
                  onClick={() => {
                    addShapeAt(contextMenu.boardX, contextMenu.boardY, 'round')
                    setContextMenu(null)
                  }}
                >
                  <ShapesIcon size={13} />
                  Shape
                </button>
                <div className="board__menu-sep" />
                <button
                  type="button"
                  onClick={() => {
                    pasteClipboard({ x: contextMenu.boardX, y: contextMenu.boardY })
                    setContextMenu(null)
                  }}
                >
                  <CopyIcon size={13} />
                  Paste here
                </button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  )
}

function EdgeHighlight({ side }: { side: BoardAnchor | null }): React.JSX.Element | null {
  if (!side) return null
  return <span className={`board__edge board__edge--${side}`} aria-hidden="true" />
}
