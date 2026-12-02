import { useEffect, useRef } from 'react'
import { type CoreState, useAppStore } from '../store/appStore'

/**
 * Animated bluebonnet for the Lupinus core. The flower is a braille
 * dot-matrix traced from the app icon, so it keeps the icon's silhouette
 * without its blue tile. A height field derived from that silhouette is lit
 * from the upper left, so every lobe and leaflet reads as a rounded,
 * embossed surface. It grows up from the base once on mount, then sways,
 * shimmers, and sheds pollen in response to the core state.
 */

const FONT_STACK = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
/** Character cells are taller than they are wide. */
const CELL_WIDTH_RATIO = 0.6
const CELL_HEIGHT_RATIO = 1.05
/** Frames are capped so the dot grid stays cheap. */
const FRAME_MS = 1000 / 30

/** Silhouette grid traced from `resources/icon.png`. */
const MASK_W = 96
const MASK_H = 168
const MASK_ROW_BYTES = 12
const MASK_B64 =
  'AAAAAAADgAAAAAAAAAAAAAADwAAAAAAAAAAAAAADwAAAAAAAAAAAAAATwAAAAAAAAAAAAAA78AAAAAAAAAAAAAA5+AAAAAAAAAAAAAA8eAAAAAAAAAAAAAA8eAAAAAAAAAAAAAA8fAAAAAAAAAAAAAA8fAAAAAAAAAAAAAO//4AAAAAAAAAAAAeH/4AAAAAAAAAAAAeH/8AAAAAAAAAAAAePx8AAAAAAAAAAAA+Px8AAAAAAAAAAAA/Px8gAAAAAAAAAAc/Pn54AAAAAAAAAA//PvD8AAAAAAAAAB//HvD8AAAAAAAAAD//APj+AAAAAAAAAH+e4Pj/AAAAAAAAAH+M4fj/AAAAAAAAAP+B4fj/AAAAAAAAAP+B8fj/AAAAAAAAAP/D8/n/AAAAAAAAAP/D8/n/AAAAAAAAAP/j8///B4AAAAAAAP/j8//+D8AAAAAAAP/z+f/+D+AAAAAAAP//+J//H+AAAAAAAH//8B/+H/AAAAADgH//8x/+H/AAAAAHwH//9x/8P/AAAAAPwH/895/4f/gAAAAP4H/8Z5/w//wAAAAP4D/+B5+B//wAAAAf8B/+B5wD//wAAAAf+Af8D5gf//wAAAAf+AH8D4A///wAAAAf/AAeD4B///gAAAAf/gAOD8D///gAAAAf/wAHD8H///gAAAAP/wAHD8H///AAAAAP/yADj4P///AAAAAH/vwD34P//+AAAAAH/P/h/4f//8AAAAAH/P/w/4f//4AAAAAD///4f4f//DAAAAAD///8f4f/+HgAAAH5///8fw/AAfgAAAP8ef/+PhwAA/gAAAf+Af/+PjgAA/gAAAf/wf//HnB/4/gAAAf/4f//n/D/8/B+AAf/8f//n+H/+/H+AAf/+f//z8P/+///AAP/8f//z4f/+f//AAP/8f//z4//+f//AAP/8f//zx//+f//AAH/gf//zh//+f//AAD/Af//zj//+f/+AAAeP////j//8//+AAAEf////j//8//+AAAA/////j//8//8AAAA/////n//8//8AAAA////nn//+//4AAAA////nn//+f/wAAAA////Hn//+P/gAAAA///+Hn//+A+AAAAA///4Hn//n4AAAAAA///gHj//n8AAAAAA//4AHj///8AAAAAOf/wAHh///+AAAAAOf/wADg///+BAAAAPP/gADAH//+fgAAAPP/gHwfH////gAH4Pn/AP4fz////gAP//j8A/4/4P///gAf//wgB/9/4P/8/gAf//4AB///8P/8/gA////8D///8P/4/AA////8D///8H/4/AA////8D///8D/5/AA/////H///8B/z/AAf////n///+B/n/AAf///33///+A+P/AAf//DAH///+AA//AAP/+AAH////AB//AAH/+fAP////AB/+AAD/8/gP////AD/+AAB/8/wP////A//+OAA/4/4P////P////8Afx/8P////f////+AAB/+P/4//OP////AAB/+H/4//AD////AAD/+H////AD////AAD/+H///+Bh////AAD//D///+D4H///AAD//j///8H4H//+AAH//h///8P8H//+AAH//w///4f/j//8AAH//wB//Af/z//4AAH//wB/8Af/z//wAAH//wB/8A//5//gD/H//wB/8B//4//gP////wB/8B//4f+Af////wA/4D//4BwAf////wA/4D//4AAA/////wAf4H//8AAA/////4AfwH//8AAAf////+APgH//8eAAf/////gHgH////AAf///+P4AYH////gAf///8B+A4D////wAf//8AAfh4D////wAP//4MMH34D////wAP//wf/D/4B////4AD//w//g/4B////4AB//g//wf4H////4AAf/g//4P4P////4AAf/A//8P4eOH//wAAP8A//+H48AD//wAAAAA//+H54AD//gAAAAA//+H/wDh//AAAAAA//+H/h3w//AAAAAB///H/D/wf+AAAAAB///n/D/4P8AAAAAB///n+H/4BgAAAAAA///j8H/8AAAAAAAA///z8H/8AAAAAAB/z//j4H/8AAAAAAH/z//j4H/+AAAAAAP/7//j4H/+AAAAAAf////D4P/+f8AAAAf///+H4P/+/+AAAAf////H4P/+/+AAAAf////n4P/8/+AAAAf/////4P/9/+AAAAf///x/4P///+AAAAP//AA/4H///+AAAAP//AAf4H///8AAAAP//AAf4f///8AAAAP//AAP4////4AAAAH/+AAP58T//4AAAAD/+AAP/wB//4AAAAB/8AAH/gA//wAAAAA/4AAH+AAH/gAAAAAPAAAH8AAD8AAAAAAAAAAH8AAAAAAAAAAAAAAH4AAAAAAAAAAAAAAH4AAAAAAAAAAAAAAHwAAAAAAAAAAAAAAHwAAAAAAAAAAAAAAPwAAAAAAAAAAAAAAPwAAAAAAAAAAAAAAPwAAAAAAAAAAAAAAPwAAAAAAAAAAAAAAPwAAAAAAAAAAAAAAPwAAAAAAAAAAAAAAPwAAAAAAAAAAAAAAPwAAAAAAAAAAAAAAPwAAAAAAAAAAAAAAPgAAAAAAAAAAAAAAPgAAAAAAAAAAAAAAPgAAAAAAAAAAAAAAPgAAAAAAAAAAAAAAHgAAAAAAAAAAAAAADgAAAAAAA'

/** Number of color buckets used to batch the braille dots. */
const BINS = 20
const BRAILLE_BASE = 0x2800
/** Unicode braille bit for each of the 2 columns x 4 rows inside a cell. */
const DOT_BITS: readonly (readonly number[])[] = [
  [0, 1, 2, 6],
  [3, 4, 5, 7]
]
const BRAILLE: readonly string[] = Array.from({ length: 256 }, (_, i) =>
  String.fromCharCode(BRAILLE_BASE + i)
)

const STARTUP_MS = 2400
const MOTE_COUNT = 22

type RGB = [number, number, number]

const ICE: RGB = [0.86, 0.95, 1.0]
const WHITE: RGB = [1.0, 1.0, 1.0]
const WARM: RGB = [1.0, 0.87, 0.58]
const BLUE_DEEP: RGB = [0.03, 0.29, 0.66]
const BLUE_LIGHT: RGB = [0.22, 0.62, 1.0]
/** Shadow tint for the embossed body; highlights stay white. */
const SHADE_DEEP: RGB = [0.28, 0.48, 0.76]
const SHADE_LIGHT_DEEP: RGB = [0.0, 0.06, 0.22]
const SHADE_LIGHT_BRIGHT: RGB = [0.16, 0.56, 1.0]

const maskBytes = Uint8Array.from(atob(MASK_B64), (char) => char.charCodeAt(0))

/** Sample the packed silhouette at normalized coordinates. */
function maskAt(u: number, v: number): number {
  if (u < 0 || u >= 1 || v < 0 || v >= 1) return 0
  const x = (u * MASK_W) | 0
  const y = (v * MASK_H) | 0
  const byte = maskBytes[y * MASK_ROW_BYTES + (x >> 3)]
  return (byte >> (7 - (x & 7))) & 1
}

/**
 * Height field traced from the silhouette: distance to the nearest edge,
 * capped and eased into a dome. Each lobe and leaflet gets its own rounded
 * bevel, which the renderer lights from the upper left.
 */
const HEIGHT_CAP = 12
const HEIGHT_CURVE = 1.7
const HEIGHT_SLOPE = 2.2
const heightMap = new Float32Array(MASK_W * MASK_H)
const normalMapX = new Float32Array(MASK_W * MASK_H)
const normalMapY = new Float32Array(MASK_W * MASK_H)

function buildHeightField(): void {
  for (let y = 0; y < MASK_H; y++) {
    for (let x = 0; x < MASK_W; x++) {
      heightMap[y * MASK_W + x] = maskAt((x + 0.5) / MASK_W, (y + 0.5) / MASK_H) ? 1e6 : 0
    }
  }

  const relax = (x: number, y: number, dx: number, dy: number, weight: number): void => {
    const nx = x + dx
    const ny = y + dy
    if (nx < 0 || nx >= MASK_W || ny < 0 || ny >= MASK_H) return
    const candidate = heightMap[ny * MASK_W + nx] + weight
    if (candidate < heightMap[y * MASK_W + x]) heightMap[y * MASK_W + x] = candidate
  }

  // Chamfer sweeps: forward, then backward, so every interior cell knows
  // its distance to the outside of the silhouette.
  for (let y = 0; y < MASK_H; y++) {
    for (let x = 0; x < MASK_W; x++) {
      if (heightMap[y * MASK_W + x] === 0) continue
      relax(x, y, -1, 0, 1)
      relax(x, y, 0, -1, 1)
      relax(x, y, -1, -1, 1.414)
      relax(x, y, 1, -1, 1.414)
    }
    for (let x = MASK_W - 1; x >= 0; x--) {
      if (heightMap[y * MASK_W + x] === 0) continue
      relax(x, y, 1, 0, 1)
      relax(x, y, 0, 1, 1)
      relax(x, y, 1, 1, 1.414)
      relax(x, y, -1, 1, 1.414)
    }
  }
  for (let y = MASK_H - 1; y >= 0; y--) {
    for (let x = MASK_W - 1; x >= 0; x--) {
      if (heightMap[y * MASK_W + x] === 0) continue
      relax(x, y, 1, 0, 1)
      relax(x, y, 0, 1, 1)
      relax(x, y, 1, 1, 1.414)
      relax(x, y, -1, 1, 1.414)
      relax(x, y, -1, 0, 1)
      relax(x, y, 0, -1, 1)
      relax(x, y, -1, -1, 1.414)
      relax(x, y, 1, -1, 1.414)
    }
  }

  for (let i = 0; i < heightMap.length; i++) {
    const h = Math.min(heightMap[i], HEIGHT_CAP) / HEIGHT_CAP
    heightMap[i] = 1 - Math.pow(1 - h, HEIGHT_CURVE)
  }

  for (let y = 0; y < MASK_H; y++) {
    for (let x = 0; x < MASK_W; x++) {
      const i = y * MASK_W + x
      if (!maskAt((x + 0.5) / MASK_W, (y + 0.5) / MASK_H)) continue
      const left = x > 0 ? heightMap[i - 1] : 0
      const right = x < MASK_W - 1 ? heightMap[i + 1] : 0
      const up = y > 0 ? heightMap[i - MASK_W] : 0
      const down = y < MASK_H - 1 ? heightMap[i + MASK_W] : 0
      normalMapX[i] = -(right - left) * 0.5 * HEIGHT_SLOPE
      normalMapY[i] = -(down - up) * 0.5 * HEIGHT_SLOPE
    }
  }
}

buildHeightField()

/** Surface normal and height at normalized mask coordinates. */
function normalAt(u: number, v: number, out: [number, number]): void {
  if (u < 0 || u >= 1 || v < 0 || v >= 1) {
    out[0] = 0
    out[1] = 0
    return
  }
  const i = ((v * MASK_H) | 0) * MASK_W + ((u * MASK_W) | 0)
  out[0] = normalMapX[i]
  out[1] = normalMapY[i]
}

function heightAt(u: number, v: number): number {
  if (u < 0 || u >= 1 || v < 0 || v >= 1) return 0
  return heightMap[((v * MASK_H) | 0) * MASK_W + ((u * MASK_W) | 0)]
}

function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

function easeOut(t: number): number {
  return 1 - Math.pow(1 - clamp01(t), 3)
}

function rgba(color: RGB, alpha: number): string {
  return `rgba(${Math.round(color[0] * 255)}, ${Math.round(color[1] * 255)}, ${Math.round(
    color[2] * 255
  )}, ${alpha.toFixed(3)})`
}

/** Stable per-index noise, used to scatter the pollen. */
function hash(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

/** Smoothed animation parameters driven by the core state. */
interface CoreParams {
  /** Horizontal sway, in fractions of the short edge. */
  sway: number
  swaySpeed: number
  /** Strength of the travelling shimmer inside the petals. */
  shimmer: number
  brightness: number
  /** Density of the drifting pollen. */
  motes: number
  /** Shifts pollen toward warm gold. */
  warm: number
  /** Leaf flutter multiplier. */
  flutter: number
  /** Breathing rate of the whole plant. */
  breathe: number
}

const PARAM_KEYS = [
  'sway',
  'swaySpeed',
  'shimmer',
  'brightness',
  'motes',
  'warm',
  'flutter',
  'breathe'
] as const

const STATE_TARGETS: Record<CoreState, CoreParams> = {
  // Dormant: dim, still, very few pollen motes.
  sleep: {
    sway: 0.006,
    swaySpeed: 0.35,
    shimmer: 0.1,
    brightness: 0.55,
    motes: 0.1,
    warm: 0,
    flutter: 0.4,
    breathe: 0.3
  },
  // Listening: a slow sway and a soft shimmer.
  idle: {
    sway: 0.014,
    swaySpeed: 0.7,
    shimmer: 0.45,
    brightness: 0.92,
    motes: 0.35,
    warm: 0,
    flutter: 1,
    breathe: 1
  },
  // On an objective: livelier sway, warm pollen, a brighter shimmer.
  working: {
    sway: 0.022,
    swaySpeed: 1.3,
    shimmer: 0.9,
    brightness: 1,
    motes: 0.8,
    warm: 0.5,
    flutter: 1.5,
    breathe: 1.4
  },
  // Talking back: brighter and a little more animated.
  speaking: {
    sway: 0.018,
    swaySpeed: 1,
    shimmer: 1,
    brightness: 1,
    motes: 0.6,
    warm: 0.12,
    flutter: 1.2,
    breathe: 1.2
  },
  // Just summoned: a burst of movement and pollen.
  summoned: {
    sway: 0.03,
    swaySpeed: 1.8,
    shimmer: 1,
    brightness: 1.05,
    motes: 1,
    warm: 0,
    flutter: 1.8,
    breathe: 1.6
  }
}

function JarvisCore(): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const coreState = useAppStore((state) => state.coreState)
  const stateRef = useRef<CoreState>(coreState)

  useEffect(() => {
    stateRef.current = coreState
  }, [coreState])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const context = canvas.getContext('2d')
    if (!context) return

    let disposed = false
    let frameId = 0
    let resizeObserver: ResizeObserver | null = null

    let cssWidth = 0
    let cssHeight = 0
    let shortEdge = 0
    let fontSize = 12
    let cellWidth = 7
    let cellHeight = 12
    let rows = 0
    let cols = 0
    let bins: number[][] = []

    // The theme hook writes `data-theme` on <html>; follow it so the
    // flower flips between ice-white (dark) and brand blue (light).
    let lightTheme = document.documentElement.dataset.theme === 'light'
    const themeObserver = new MutationObserver(() => {
      lightTheme = document.documentElement.dataset.theme === 'light'
    })
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme']
    })

    const resize = (): void => {
      const dpr = window.devicePixelRatio || 1
      cssWidth = canvas.clientWidth || 1
      cssHeight = canvas.clientHeight || 1
      shortEdge = Math.min(cssWidth, cssHeight)
      // Big glyphs on tiny surfaces keep the braille dots distinct.
      fontSize = Math.max(10, Math.min(24, shortEdge / 44))
      cellWidth = fontSize * CELL_WIDTH_RATIO
      cellHeight = fontSize * CELL_HEIGHT_RATIO
      rows = Math.ceil(cssHeight / cellHeight)
      cols = Math.ceil(cssWidth / cellWidth)

      const pixelWidth = Math.max(1, Math.round(cssWidth * dpr))
      const pixelHeight = Math.max(1, Math.round(cssHeight * dpr))
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth
        canvas.height = pixelHeight
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0)

      bins = Array.from({ length: BINS }, () => [] as number[])
    }

    resize()
    resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(canvas)

    const cur: CoreParams = { ...STATE_TARGETS.idle }
    let lastTime = performance.now()
    const startTime = lastTime

    const frame = (): void => {
      if (disposed) return

      const now = performance.now()
      const elapsed = now - lastTime
      if (elapsed < FRAME_MS) {
        frameId = requestAnimationFrame(frame)
        return
      }
      const dt = Math.min(elapsed / 1000, 1 / 20)
      lastTime = now
      const time = (now - startTime) / 1000
      const sinceStart = now - startTime
      const growth = easeOut(clamp01(sinceStart / STARTUP_MS))

      // Ease every parameter toward the active state's targets so
      // transitions cross-fade instead of popping.
      const target = STATE_TARGETS[stateRef.current]
      const ease = 1 - Math.exp(-dt * 2.8)
      for (const key of PARAM_KEYS) {
        cur[key] += (target[key] - cur[key]) * ease
      }

      // Planted at the bottom, growing up into the frame.
      const breathe = 1 + Math.sin(time * 1.1 * cur.breathe) * 0.006 * cur.breathe
      const plantHeight = shortEdge * 0.84 * breathe * (0.94 + 0.06 * growth)
      const plantWidth = plantHeight * (MASK_W / MASK_H)
      const baseY = cssHeight / 2 + shortEdge * 0.43
      const topY = baseY - plantHeight
      const centerX = cssWidth / 2
      const front = growth * 1.06
      const frontV = 1 - front

      const bodyDeep = lightTheme ? SHADE_LIGHT_DEEP : SHADE_DEEP
      const bodyBright = lightTheme ? SHADE_LIGHT_BRIGHT : WHITE
      // Light themes need a firmer ramp and higher alpha, or the blue
      // dots wash out against the paper-white surface.
      const ramp = lightTheme ? 1.0 : 0.5
      const alphaFloor = lightTheme ? 0.95 : 0.52
      const shadeFloor = lightTheme ? 0.22 : 0.34
      const shadeGain = lightTheme ? 0.88 : 0.76
      const aoFloor = lightTheme ? 0.3 : 0.5
      const aoGain = lightTheme ? 0.7 : 0.54
      const aoScale = lightTheme ? 2.2 : 1.9
      const specular = lightTheme ? 0.3 : 0.45

      const swayAt = (v: number): number => {
        const anchor = Math.pow(1 - v, 1.5)
        return (
          (Math.sin(time * cur.swaySpeed + v * 2.3) * 0.7 +
            Math.sin(time * cur.swaySpeed * 0.53 + v * 3.9 + 0.7) * 0.3) *
          cur.sway *
          shortEdge *
          anchor
        )
      }

      // Reused every cell so the shading pass allocates nothing.
      const normal: [number, number] = [0, 0]

      for (let i = 0; i < BINS; i++) bins[i].length = 0

      for (let row = 0; row < rows; row++) {
        const cellY = row * cellHeight
        for (let col = 0; col < cols; col++) {
          const cellX = col * cellWidth
          const xCenter = cellX + cellWidth / 2
          const v = (cellY + cellHeight / 2 - topY) / plantHeight
          if (v < 0 || v >= 1) continue
          const u0 = (xCenter - centerX) / plantWidth + 0.5
          if (u0 < -0.1 || u0 > 1.1) continue

          // Leaf tips trail the stem slightly, so the plant unfurls from
          // the centre out instead of snapping on in flat rows.
          const leaf = smoothstep(0.28, 0.45, v) * (1 - smoothstep(0.9, 1, v))
          const outward = Math.min(1, Math.abs(u0 - 0.5) * 2)
          const delay = 0.09 * leaf * outward
          if (v - delay < frontV) continue

          // Only the foliage flexes; the flower spike and stem stay stiff.
          const flutter =
            Math.sin(time * (1.4 + cur.flutter * 0.6) + v * 8 + u0 * 2.5) *
            0.0026 *
            cur.flutter *
            leaf
          const sway = (swayAt(v) + flutter * shortEdge) / plantWidth

          let mask = 0
          for (let dotCol = 0; dotCol < 2; dotCol++) {
            const u =
              (cellX + (dotCol === 0 ? 0.3 : 0.7) * cellWidth - centerX) / plantWidth + 0.5 - sway
            for (let dotRow = 0; dotRow < 4; dotRow++) {
              const vv = (cellY + (dotRow + 0.5) * 0.25 * cellHeight - topY) / plantHeight
              if (vv - delay < frontV) continue
              if (maskAt(u, vv)) mask |= 1 << DOT_BITS[dotCol][dotRow]
            }
          }
          if (!mask) continue

          const shadeWave =
            0.5 +
            0.5 *
              Math.sin(
                time * (0.7 + cur.shimmer * 1.4) +
                  u0 * 7 +
                  v * 13 +
                  hash(col * 7.1 + row * 3.3) * 1.2
              )
          // Embossed shading: light the bevel normals from the upper left,
          // then darken the creases with ambient occlusion. The key light
          // drifts a touch so the surface keeps a little life.
          const maskU = u0 - sway
          normalAt(maskU, v, normal)
          const lightX = -0.45 + Math.sin(time * 0.35) * 0.08
          const lightY = -0.5
          const lightZ = 0.74
          const invLength = 1 / Math.sqrt(normal[0] * normal[0] + normal[1] * normal[1] + 1)
          const diffuse = Math.max(
            0,
            (normal[0] * lightX + normal[1] * lightY + lightZ) * invLength
          )
          const occlusion = aoFloor + aoGain * Math.min(1, heightAt(maskU, v) * aoScale)
          let shade = (shadeFloor + shadeGain * diffuse) * occlusion
          shade += specular * Math.pow(diffuse, 8)
          shade += 0.12 * cur.shimmer * (shadeWave - 0.5)
          shade += (hash(col * 13.7 + row * 5.1) - 0.5) * 0.05
          // Brightness flash as the last buds open.
          const flash =
            sinceStart > STARTUP_MS ? Math.exp(-(sinceStart - STARTUP_MS) / 260) * 0.3 : 0
          shade = clamp01(shade + flash)
          const bin = Math.max(0, Math.min(BINS - 1, Math.round(shade * (BINS - 1))))
          bins[bin].push(mask, xCenter, cellY + cellHeight / 2)
        }
      }

      context.clearRect(0, 0, cssWidth, cssHeight)
      context.font = `${fontSize.toFixed(2)}px ${FONT_STACK}`
      context.textAlign = 'center'
      context.textBaseline = 'middle'

      for (let bin = 0; bin < BINS; bin++) {
        const points = bins[bin]
        if (points.length === 0) continue
        const norm = bin / (BINS - 1)
        const color = mix(bodyDeep, bodyBright, Math.pow(norm, ramp))
        const alpha = Math.min(1, (alphaFloor + (1 - alphaFloor) * norm) * cur.brightness)
        context.fillStyle = rgba(color, alpha)
        for (let i = 0; i < points.length; i += 3) {
          context.fillText(BRAILLE[points[i]], points[i + 1], points[i + 2])
        }
      }

      // The brightest dots get an additive lift, like light catching the
      // petals. Not on light themes, where it would only wash them out.
      if (!lightTheme) {
        context.globalCompositeOperation = 'lighter'
        for (let bin = BINS - 4; bin < BINS; bin++) {
          const points = bins[bin]
          if (points.length === 0) continue
          const norm = bin / (BINS - 1)
          const color = mix(bodyDeep, bodyBright, Math.pow(norm, ramp))
          context.fillStyle = rgba(color, 0.2 * cur.brightness)
          for (let i = 0; i < points.length; i += 3) {
            context.fillText(BRAILLE[points[i]], points[i + 1], points[i + 2])
          }
        }
        context.globalCompositeOperation = 'source-over'
      }

      // Growing tip: a spark at the growth front while the plant climbs.
      if (front < 1.05) {
        const fade = 1 - smoothstep(0.88, 1.05, front)
        const tipY = baseY - plantHeight * clamp01(front)
        const tipX = centerX + swayAt(clamp01(front))
        context.fillStyle = rgba(lightTheme ? BLUE_DEEP : WHITE, 0.9 * fade)
        context.fillText('+', tipX, tipY)
        context.fillStyle = rgba(ICE, 0.6 * fade)
        context.fillText('.', tipX - cellWidth * 0.8, tipY + cellHeight * 0.35)
        context.fillText('.', tipX + cellWidth * 0.8, tipY - cellHeight * 0.25)
      }

      // Pollen motes drifting up through the frame.
      const moteColor = mix(lightTheme ? BLUE_LIGHT : ICE, WARM, cur.warm)
      for (let i = 0; i < MOTE_COUNT; i++) {
        const life = (time * 0.045 * (0.7 + cur.motes * 0.9) + hash(i * 3.3)) % 1
        const visibility = Math.sin(Math.PI * life) * cur.motes
        if (visibility < 0.1) continue
        const my = baseY - life * shortEdge * 0.95
        const mx =
          centerX +
          (hash(i * 7.1) - 0.5) * shortEdge * 0.7 +
          Math.sin(time * 0.55 + i * 2.1) * shortEdge * 0.03
        context.fillStyle = rgba(moteColor, 0.75 * visibility)
        context.fillText(visibility > 0.55 ? '+' : '.', mx, my)
      }

      frameId = requestAnimationFrame(frame)
    }

    frame()

    return () => {
      disposed = true
      cancelAnimationFrame(frameId)
      resizeObserver?.disconnect()
      themeObserver.disconnect()
    }
  }, [])

  return <canvas ref={canvasRef} className="jarvis-core" aria-hidden="true" />
}

export default JarvisCore
