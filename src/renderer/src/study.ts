/**
 * Study children: flashcards (Quizlet-style sets), learn mode (same decks),
 * boards (stored under the legacy `mindmap` JSON type), and quizzes (blank
 * shell for now).
 *
 * Every set lives as a CHILD NOTE: the child note's body is basic JSON
 * (`{"type":"flashcards","cards":[...]}`), its title is the set name, and the
 * parent's `## Hidden` footer only keeps a `[[Child Title]]` link. Hidden is
 * never rendered — it only exists in the file so the tree nests.
 *
 * Lupinus will flesh out generation later; for now every collection is manually
 * editable key by key (term/definition, board component, …) through the same UI.
 */

export interface Flashcard {
  id: string
  /** Key / term (front of card). Manually editable. */
  front: string
  /** Definition / answer (back of card). Manually editable. */
  back: string
  /** Optional hint shown in Learn mode. */
  hint?: string
}

/** Legacy mindmap node, kept so older notes migrate into the board format. */
export interface MindmapNode {
  id: string
  label: string
  /** Null = root/central node. */
  parentId: string | null
  /** Manual drag offsets (px, content space) added to the auto-layout. */
  ox?: number
  oy?: number
}

export type BoardItemType = 'text' | 'shape' | 'draw'

export type BoardShapeKind =
  'rect' | 'round' | 'ellipse' | 'diamond' | 'triangle' | 'hexagon' | 'parallelogram'

export type BoardAnchor = 'top' | 'right' | 'bottom' | 'left'

export type BoardLinkStyle = 'curve' | 'straight' | 'elbow'

interface BoardItemBase {
  id: string
  /** Board-space position and size. */
  x: number
  y: number
  w: number
  h: number
}

export interface BoardTextItem extends BoardItemBase {
  type: 'text'
  /** Optional card heading. */
  title?: string
  body: string
  /** Accent colour for the heading (or the whole card when untitled). */
  accent?: string
  fontSize?: number
}

export interface BoardShapeItem extends BoardItemBase {
  type: 'shape'
  shape: BoardShapeKind
  fill: string
  stroke: string
  strokeWidth: number
  text?: string
  textColor?: string
  fontSize?: number
}

export interface BoardDrawItem extends BoardItemBase {
  type: 'draw'
  /** Normalised (0–1) points, flat [x, y, x, y, …], relative to the item box. */
  points: number[]
  color: string
  width: number
}

export type BoardItem = BoardTextItem | BoardShapeItem | BoardDrawItem

export interface BoardLink {
  id: string
  from: string
  to: string
  fromSide?: BoardAnchor
  toSide?: BoardAnchor
  label?: string
  color?: string
  style?: BoardLinkStyle
  dashed?: boolean
  arrowStart?: boolean
  arrowEnd?: boolean
}

export type StudyChildType = 'flashcards' | 'mindmap' | 'quiz'

export interface FlashcardsChild {
  type: 'flashcards'
  description: string
  /** Manually maintained list of keys + definitions. */
  cards: Flashcard[]
}

/** A board is stored under the original `mindmap` type for compatibility. */
export interface MindmapChild {
  type: 'mindmap'
  version: 2
  items: BoardItem[]
  links: BoardLink[]
  grid?: boolean
  snap?: boolean
}

/** Quizzes stay blank on purpose — question bank lands later. */
export interface QuizChild {
  type: 'quiz'
  questions: unknown[]
}

export type StudyChild = FlashcardsChild | MindmapChild | QuizChild

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function cleanCards(raw: unknown): Flashcard[] | null {
  if (!Array.isArray(raw)) return null
  const out: Flashcard[] = []
  for (const item of raw) {
    if (!isRecord(item)) return null
    const id = typeof item.id === 'string' && item.id ? item.id : null
    if (!id) return null
    out.push({
      id,
      front: typeof item.front === 'string' ? item.front : '',
      back: typeof item.back === 'string' ? item.back : '',
      ...(typeof item.hint === 'string' && item.hint ? { hint: item.hint } : {})
    })
  }
  return out
}

const SHAPE_KINDS: BoardShapeKind[] = [
  'rect',
  'round',
  'ellipse',
  'diamond',
  'triangle',
  'hexagon',
  'parallelogram'
]

const ANCHORS: BoardAnchor[] = ['top', 'right', 'bottom', 'left']
const LINK_STYLES: BoardLinkStyle[] = ['curve', 'straight', 'elbow']

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function cleanColor(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= 40 ? value : undefined
}

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function cleanItems(raw: unknown): BoardItem[] | null {
  if (!Array.isArray(raw)) return null
  const out: BoardItem[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!isRecord(item)) return null
    const id = typeof item.id === 'string' && item.id ? item.id : null
    if (!id || seen.has(id)) return null
    seen.add(id)
    const base = {
      id,
      x: finite(item.x, 0),
      y: finite(item.y, 0),
      w: clamp(finite(item.w, 240), 24, 8000),
      h: clamp(finite(item.h, 120), 24, 8000)
    }
    if (item.type === 'text') {
      const title = cleanText(item.title)
      const accent = cleanColor(item.accent)
      out.push({
        ...base,
        type: 'text',
        body: cleanText(item.body),
        ...(title ? { title } : {}),
        ...(accent ? { accent } : {}),
        ...(typeof item.fontSize === 'number' ? { fontSize: clamp(item.fontSize, 9, 72) } : {})
      })
    } else if (item.type === 'shape') {
      const shape = SHAPE_KINDS.includes(item.shape as BoardShapeKind)
        ? (item.shape as BoardShapeKind)
        : 'round'
      const text = cleanText(item.text)
      const textColor = cleanColor(item.textColor)
      out.push({
        ...base,
        type: 'shape',
        shape,
        fill: cleanColor(item.fill) ?? '#4d8dff',
        stroke: cleanColor(item.stroke) ?? '#4d8dff',
        strokeWidth: clamp(finite(item.strokeWidth, 2), 0.5, 12),
        ...(text ? { text } : {}),
        ...(textColor ? { textColor } : {}),
        ...(typeof item.fontSize === 'number' ? { fontSize: clamp(item.fontSize, 9, 72) } : {})
      })
    } else if (item.type === 'draw') {
      if (!Array.isArray(item.points) || item.points.length < 4 || item.points.length % 2 !== 0) {
        return null
      }
      const points: number[] = []
      for (const value of item.points) {
        if (typeof value !== 'number' || !Number.isFinite(value)) return null
        points.push(clamp(value, 0, 1))
      }
      out.push({
        ...base,
        type: 'draw',
        points,
        color: cleanColor(item.color) ?? '#6ab0ff',
        width: clamp(finite(item.width, 3), 0.5, 32)
      })
    } else {
      return null
    }
  }
  return out
}

function cleanLinks(raw: unknown, itemIds: Set<string>): BoardLink[] | null {
  if (raw === undefined) return []
  if (!Array.isArray(raw)) return null
  const out: BoardLink[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!isRecord(item)) return null
    const id = typeof item.id === 'string' && item.id ? item.id : null
    const from = typeof item.from === 'string' ? item.from : null
    const to = typeof item.to === 'string' ? item.to : null
    if (!id || !from || !to || from === to || !itemIds.has(from) || !itemIds.has(to)) {
      return null
    }
    if (seen.has(id)) return null
    seen.add(id)
    const fromSide = ANCHORS.includes(item.fromSide as BoardAnchor)
      ? (item.fromSide as BoardAnchor)
      : undefined
    const toSide = ANCHORS.includes(item.toSide as BoardAnchor)
      ? (item.toSide as BoardAnchor)
      : undefined
    const style = LINK_STYLES.includes(item.style as BoardLinkStyle)
      ? (item.style as BoardLinkStyle)
      : undefined
    const label = cleanText(item.label)
    const color = cleanColor(item.color)
    out.push({
      id,
      from,
      to,
      ...(fromSide ? { fromSide } : {}),
      ...(toSide ? { toSide } : {}),
      ...(label ? { label } : {}),
      ...(color ? { color } : {}),
      ...(style ? { style } : {}),
      ...(item.dashed === true ? { dashed: true } : {}),
      ...(item.arrowStart === true ? { arrowStart: true } : {}),
      ...(item.arrowEnd === false ? { arrowEnd: false } : {})
    })
  }
  return out
}

function cleanLegacyNodes(raw: unknown): MindmapNode[] | null {
  if (!Array.isArray(raw)) return null
  const out: MindmapNode[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!isRecord(item)) return null
    const id = typeof item.id === 'string' && item.id ? item.id : null
    if (!id || seen.has(id)) return null
    seen.add(id)
    const parentId =
      item.parentId === null || (typeof item.parentId === 'string' && item.parentId)
        ? (item.parentId as string | null)
        : null
    if (
      item.parentId !== undefined &&
      item.parentId !== null &&
      typeof item.parentId !== 'string'
    ) {
      return null
    }
    const off = (v: unknown): number | undefined =>
      typeof v === 'number' && Number.isFinite(v) && v !== 0 ? v : undefined
    const ox = off(item.ox)
    const oy = off(item.oy)
    out.push({
      id,
      label: typeof item.label === 'string' ? item.label : '',
      parentId,
      ...(ox !== undefined ? { ox } : {}),
      ...(oy !== undefined ? { oy } : {})
    })
  }
  if (!out.some((n) => n.parentId === null)) return null
  // Every parent must exist, otherwise the tree cannot be placed or linked.
  if (out.some((n) => n.parentId !== null && !seen.has(n.parentId))) return null
  return out
}

/** Convert the old radial tree JSON into board items + links. */
function migrateLegacyNodes(raw: unknown): { items: BoardItem[]; links: BoardLink[] } | null {
  const nodes = cleanLegacyNodes(raw)
  if (!nodes) return null
  const root = nodes.find((n) => n.parentId === null)
  if (!root) return null
  const pos = new Map<string, { x: number; y: number }>()
  let row = 0
  const walk = (id: string, depth: number): void => {
    if (pos.has(id)) return
    const kids = nodes.filter((n) => n.parentId === id)
    if (kids.length === 0) {
      pos.set(id, { x: depth * 330, y: row * 120 })
      row += 1
      return
    }
    for (const kid of kids) walk(kid.id, depth + 1)
    const ys = kids.map((kid) => pos.get(kid.id)?.y ?? 0)
    pos.set(id, { x: depth * 330, y: (Math.min(...ys) + Math.max(...ys)) / 2 })
  }
  for (const node of nodes) {
    if (node.parentId === null) walk(node.id, 0)
  }
  // Detached cycles cannot hang off a root; keep their content visible anyway.
  for (const node of nodes) {
    if (pos.has(node.id)) continue
    pos.set(node.id, { x: row * 30, y: row * 120 })
    row += 1
  }
  const items: BoardItem[] = nodes.map((node) => {
    const p = pos.get(node.id) ?? { x: 0, y: 0 }
    const isRoot = node.parentId === null
    return {
      id: node.id,
      type: 'text',
      x: p.x + (node.ox ?? 0),
      y: p.y + (node.oy ?? 0),
      w: isRoot ? 270 : 235,
      h: isRoot ? 104 : 82,
      ...(isRoot ? { title: node.label || 'Central idea' } : {}),
      body: isRoot ? '' : node.label,
      accent: isRoot ? '#4b5370' : '#3a4157'
    }
  })
  const links: BoardLink[] = nodes
    .filter((node) => node.parentId !== null)
    .map((node) => ({
      id: newCardId(),
      from: node.parentId as string,
      to: node.id,
      style: 'curve',
      arrowEnd: true
    }))
  return { items, links }
}

/**
 * Parse a note body as a study child. Returns null for ordinary markdown.
 * Strict on purpose: the whole trimmed body must be one JSON object with a
 * known `type`, so a markdown note that merely mentions JSON never matches.
 */
export function parseStudyChild(body: string): StudyChild | null {
  const trimmed = body.trim()
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed) as unknown
  } catch {
    return null
  }
  if (!isRecord(parsed) || typeof parsed.type !== 'string') return null
  if (parsed.type === 'flashcards') {
    const cards = cleanCards(parsed.cards)
    if (!cards) return null
    return {
      type: 'flashcards',
      description: typeof parsed.description === 'string' ? parsed.description : '',
      cards
    }
  }
  if (parsed.type === 'mindmap') {
    if (Array.isArray(parsed.items)) {
      const items = cleanItems(parsed.items)
      if (!items) return null
      const links = cleanLinks(parsed.links, new Set(items.map((item) => item.id)))
      if (!links) return null
      return {
        type: 'mindmap',
        version: 2,
        items,
        links,
        grid: parsed.grid !== false,
        snap: parsed.snap !== false
      }
    }
    // Older notes stored a radial node tree. Convert it once, in memory, so
    // the next write persists the board shape without losing any content.
    const migrated = migrateLegacyNodes(parsed.nodes)
    if (!migrated) return null
    return {
      type: 'mindmap',
      version: 2,
      items: migrated.items,
      links: migrated.links,
      grid: true,
      snap: true
    }
  }
  if (parsed.type === 'quiz') {
    const questions = Array.isArray(parsed.questions) ? parsed.questions : []
    return { type: 'quiz', questions }
  }
  return null
}

export function newCardId(): string {
  return crypto.randomUUID()
}

export function blankFlashcardsBody(): string {
  return (
    JSON.stringify(
      {
        type: 'flashcards',
        description: '',
        cards: [
          { id: newCardId(), front: 'Term 1', back: 'Definition 1' },
          { id: newCardId(), front: 'Term 2', back: 'Definition 2' }
        ]
      } satisfies Omit<FlashcardsChild, 'type'> & { type: 'flashcards' },
      null,
      2
    ) + '\n'
  )
}

export function blankMindmapBody(): string {
  return (
    JSON.stringify(
      {
        type: 'mindmap',
        version: 2,
        grid: true,
        snap: true,
        items: [
          {
            id: newCardId(),
            type: 'text',
            x: -160,
            y: -70,
            w: 320,
            h: 140,
            title: 'Central idea',
            body: 'Double-click to edit. Drag from an edge to connect components.',
            accent: '#4b5370'
          }
        ],
        links: []
      } satisfies MindmapChild,
      null,
      2
    ) + '\n'
  )
}

export function blankQuizBody(): string {
  return JSON.stringify({ type: 'quiz', questions: [] } satisfies QuizChild, null, 2) + '\n'
}

export function serializeFlashcards(data: FlashcardsChild): string {
  return (
    JSON.stringify(
      { type: 'flashcards', description: data.description, cards: data.cards },
      null,
      2
    ) + '\n'
  )
}

export function serializeMindmap(data: MindmapChild): string {
  return (
    JSON.stringify(
      {
        type: 'mindmap',
        version: 2,
        grid: data.grid !== false,
        snap: data.snap !== false,
        items: data.items,
        links: data.links
      },
      null,
      2
    ) + '\n'
  )
}

/** Fisher–Yates shuffle (study order, quiz options). */
export function shuffled<T>(items: T[]): T[] {
  const next = [...items]
  for (let i = next.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[next[i], next[j]] = [next[j], next[i]]
  }
  return next
}
