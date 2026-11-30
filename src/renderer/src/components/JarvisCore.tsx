import { useEffect, useRef } from 'react'
import { type CoreState, useAppStore } from '../store/appStore'

/** Density ramp for the ASCII orb: dark -> bright. */
const GLYPHS = [' ', '.', ':', '-', '=', '+', '*', '#', '%', '@'] as const
const MAX_LEVEL = GLYPHS.length - 1

const FONT_STACK = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
/** Character cells are taller than they are wide; 0.6em keeps the orb round. */
const CELL_WIDTH_RATIO = 0.6
const CELL_HEIGHT_RATIO = 1.05
/** Frames are capped so large ASCII grids stay cheap. */
const FRAME_MS = 1000 / 30

type RGB = [number, number, number]

const COOL_DIM: RGB = [0.30, 0.38, 0.50]
const COOL_HOT: RGB = [0.16, 0.58, 1.0]
const WARM: RGB = [1.0, 0.55, 0.18]
const GREEN: RGB = [0.20, 0.95, 0.45]
const WHITE: RGB = [0.85, 0.89, 0.94]
const ICE: RGB = [0.80, 0.96, 1.0]
const WARM_HOT: RGB = [1.0, 0.90, 0.75]
const GREEN_HOT: RGB = [0.75, 1.0, 0.85]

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

function rgba(color: RGB, alpha: number): string {
  return `rgba(${Math.round(color[0] * 255)}, ${Math.round(color[1] * 255)}, ${Math.round(
    color[2] * 255
  )}, ${alpha.toFixed(3)})`
}

/** Smoothed animation parameters driven by the core state. */
interface CoreParams {
  /** Radians per second of globe rotation. */
  spin: number
  /** Speed and strength of the organic surface churn. */
  churn: number
  /** Strength of the expanding radial ripple. */
  ripple: number
  /** Overall glyph alpha. */
  brightness: number
  /** Ink cutoff — higher means fewer, bolder glyphs. */
  density: number
  /** Globe radius as a fraction of the short edge. */
  radius: number
  colorMix: number
  warm: number
  green: number
  /** Brightness of the orbital tick ring. */
  ring: number
}

const PARAM_KEYS = [
  'spin',
  'churn',
  'ripple',
  'brightness',
  'density',
  'radius',
  'colorMix',
  'warm',
  'green',
  'ring'
] as const

const STATE_TARGETS: Record<CoreState, CoreParams> = {
  // Dormant: a faint, slow, mostly empty globe.
  sleep: {
    spin: 0.06,
    churn: 0.25,
    ripple: 0.15,
    brightness: 0.34,
    density: 0.24,
    radius: 0.76,
    colorMix: 0.0,
    warm: 0.0,
    green: 0.0,
    ring: 0.12
  },
  // Listening: attentive blue, gentle ripple, readable wireframe.
  idle: {
    spin: 0.3,
    churn: 0.65,
    ripple: 0.6,
    brightness: 0.66,
    density: 0.52,
    radius: 0.9,
    colorMix: 0.65,
    warm: 0.0,
    green: 0.0,
    ring: 0.42
  },
  // On an objective: fast amber churn, dense and restless.
  working: {
    spin: 1.1,
    churn: 1.6,
    ripple: 0.3,
    brightness: 0.86,
    density: 0.74,
    radius: 0.95,
    colorMix: 0.8,
    warm: 1.0,
    green: 0.0,
    ring: 0.7
  },
  // Talking back: bright cyan, strong throb, full glyph field.
  speaking: {
    spin: 0.55,
    churn: 1.05,
    ripple: 1.0,
    brightness: 1.0,
    density: 0.84,
    radius: 0.98,
    colorMix: 1.0,
    warm: 0.15,
    green: 0.0,
    ring: 0.85
  },
  // Just summoned: quick green flash before settling back to idle.
  summoned: {
    spin: 1.5,
    churn: 1.25,
    ripple: 1.0,
    brightness: 0.96,
    density: 0.78,
    radius: 0.96,
    colorMix: 0.7,
    warm: 0.0,
    green: 1.0,
    ring: 0.9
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
    let fontSize = 12
    let cellWidth = 7
    let cellHeight = 12

    const resize = (): void => {
      const dpr = window.devicePixelRatio || 1
      cssWidth = canvas.clientWidth || 1
      cssHeight = canvas.clientHeight || 1
      const short = Math.min(cssWidth, cssHeight)
      // ~50 rows on the short edge keeps the glyph grid readable at every size.
      fontSize = Math.max(7, short / 50)
      cellWidth = fontSize * CELL_WIDTH_RATIO
      cellHeight = fontSize * CELL_HEIGHT_RATIO

      const pixelWidth = Math.max(1, Math.round(cssWidth * dpr))
      const pixelHeight = Math.max(1, Math.round(cssHeight * dpr))
      if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
        canvas.width = pixelWidth
        canvas.height = pixelHeight
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    resize()
    resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(canvas)

    const cur: CoreParams = { ...STATE_TARGETS.idle }
    let lastTime = performance.now()
    const startTime = lastTime

    // One bucket of cell coordinates per glyph level. Grouping the draws by
    // level means a handful of fillStyle changes per frame instead of one per
    // glyph.
    const buckets: number[][] = GLYPHS.map(() => [])
    const styles: string[] = GLYPHS.map(() => '')
    const glow = { color: '' }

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

      // Ease every parameter toward the active state's targets so
      // transitions cross-fade instead of popping.
      const target = STATE_TARGETS[stateRef.current]
      const k = 1 - Math.exp(-dt * 2.8)
      for (const key of PARAM_KEYS) {
        cur[key] += (target[key] - cur[key]) * k
      }

      // State palette: cool blue by default, warm amber while working,
      // green while summoned.
      const cool = mix(COOL_DIM, COOL_HOT, cur.colorMix)
      const base = mix(mix(cool, WARM, cur.warm * 0.85), GREEN, cur.green)
      const hot = mix(mix(mix(WHITE, ICE, cur.colorMix), WARM_HOT, cur.warm * 0.7), GREEN_HOT, cur.green)

      for (let level = 1; level <= MAX_LEVEL; level++) {
        const norm = level / MAX_LEVEL
        const glyphColor = mix(base, hot, Math.pow(norm, 2.2) * 0.8)
        const alpha = (0.2 + 0.8 * norm) * (0.35 + 0.65 * cur.brightness)
        styles[level] = rgba(glyphColor, Math.min(1, alpha))
        buckets[level].length = 0
      }
      glow.color = rgba(base, 0.13 * cur.brightness)

      const centerX = cssWidth / 2
      const centerY = cssHeight / 2
      const short = Math.min(cssWidth, cssHeight)
      const radius = short * 0.4 * cur.radius
      if (radius < 1) {
        frameId = requestAnimationFrame(frame)
        return
      }

      const rotY = time * cur.spin
      const cosY = Math.cos(rotY)
      const sinY = Math.sin(rotY)
      const tilt = 0.38 + Math.sin(time * 0.21) * 0.12
      const cosTilt = Math.cos(tilt)
      const sinTilt = Math.sin(tilt)
      const cutoff = 0.2 + (1 - cur.density) * 0.52
      const span = Math.max(0.0001, 1 - cutoff)
      const ringRadius = 1.15
      const ringTolerance = (cellHeight / radius) * 0.55

      const rows = Math.ceil(cssHeight / cellHeight)
      const cols = Math.ceil(cssWidth / cellWidth)

      for (let row = 0; row < rows; row++) {
        const y = (row + 0.5) * cellHeight
        const ny = (y - centerY) / radius
        for (let col = 0; col < cols; col++) {
          const x = (col + 0.5) * cellWidth
          const nx = (x - centerX) / radius
          const radial2 = nx * nx + ny * ny

          let ink = 0
          if (radial2 <= 1) {
            const nz = Math.sqrt(1 - radial2)

            // Rotate the screen-space sphere surface so the pattern spins
            // and wobbles instead of sitting still.
            const rx = nx * cosY + nz * sinY
            const rz0 = -nx * sinY + nz * cosY
            const ry = -ny
            const ry1 = ry * cosTilt - rz0 * sinTilt
            const rz = ry * sinTilt + rz0 * cosTilt

            const lon = Math.atan2(rx, rz)
            const lat = Math.asin(ry1 < -1 ? -1 : ry1 > 1 ? 1 : ry1)

            // A sparse lat/long wireframe plus organic cloud churn.
            const meridian = Math.pow(Math.abs(Math.sin(lon * 5 + time * 0.25)), 24)
            const parallel = Math.pow(Math.abs(Math.sin(lat * 8 - time * 0.12)), 24)
            const wire = Math.max(meridian, parallel * 0.82)
            const churn =
              Math.sin(rx * 5.2 + time * cur.churn * 1.9) *
              Math.cos(ry1 * 6.4 - time * cur.churn * 1.35) *
              Math.sin(rz * 4.6 + time * 0.8)
            const cloud = 0.5 + 0.5 * churn
            const ripple = 0.5 + 0.5 * Math.sin(radial2 * 14 - time * (2 + cur.ripple * 3.5))
            const equator = Math.cos(lat) * Math.cos(lat)

            ink = 0.14 + 0.42 * cloud + 0.5 * wire
            ink += 0.18 * ripple * cur.ripple + 0.1 * equator
            // Limb shading and a soft fade at the silhouette.
            ink *= 0.42 + 0.58 * nz
            ink *= 1 - smoothstep(0.84, 1, Math.sqrt(radial2))
          }

          if (ink > cutoff) {
            const norm = (ink - cutoff) / span
            const level = Math.min(MAX_LEVEL, 1 + Math.round(norm * (MAX_LEVEL - 1)))
            buckets[level].push(x, y)
            continue
          }

          // Rotating tick ring just outside the globe.
          const radial = Math.sqrt(radial2)
          if (Math.abs(radial - ringRadius) < ringTolerance) {
            const angle = Math.atan2(ny, nx)
            const ticks = Math.pow(
              0.5 + 0.5 * Math.sin(angle * 18 - time * (0.6 + cur.spin * 1.6)),
              10
            )
            const ringInk = ticks * (0.35 + 0.65 * cur.ring)
            if (ringInk > cutoff) {
              const norm = (ringInk - cutoff) / span
              const level = Math.min(MAX_LEVEL, 1 + Math.round(norm * (MAX_LEVEL - 1)))
              buckets[level].push(x, y)
            }
          }
        }
      }

      context.clearRect(0, 0, cssWidth, cssHeight)

      // Faint aura behind the glyphs so the orb sits in the page.
      if (cur.brightness > 0.02) {
        const aura = context.createRadialGradient(
          centerX,
          centerY,
          radius * 0.1,
          centerX,
          centerY,
          radius * 1.35
        )
        aura.addColorStop(0, glow.color)
        aura.addColorStop(0.55, rgba(base, 0.05 * cur.brightness))
        aura.addColorStop(1, rgba(base, 0))
        context.fillStyle = aura
        context.fillRect(0, 0, cssWidth, cssHeight)
      }

      context.font = `${fontSize.toFixed(2)}px ${FONT_STACK}`
      context.textAlign = 'center'
      context.textBaseline = 'middle'
      for (let level = 1; level <= MAX_LEVEL; level++) {
        const points = buckets[level]
        if (points.length === 0) continue
        context.fillStyle = styles[level]
        const glyph = GLYPHS[level]
        for (let i = 0; i < points.length; i += 2) {
          context.fillText(glyph, points[i], points[i + 1])
        }
      }

      frameId = requestAnimationFrame(frame)
    }

    frame()

    return () => {
      disposed = true
      cancelAnimationFrame(frameId)
      resizeObserver?.disconnect()
    }
  }, [])

  return <canvas ref={canvasRef} className="jarvis-core" aria-hidden="true" />
}

export default JarvisCore
