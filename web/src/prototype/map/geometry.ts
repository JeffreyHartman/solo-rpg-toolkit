// PROTOTYPE (#48). Hit tests and the phase 7 visibility spike, all in map units.
import type { Area, GameMap, Pt, Shape } from './data'

export function inShape(s: Shape, [px, py]: Pt): boolean {
  if ('rect' in s) {
    const [x, y, w, h] = s.rect
    return px >= x && px <= x + w && py >= y && py <= y + h
  }
  let inside = false
  const p = s.poly
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i]
    const [xj, yj] = p[j]
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

export const inArea = (a: Area, p: Pt) => a.shape.some((s) => inShape(s, p))

export function areaAt(map: GameMap, p: Pt): Area | null {
  for (const a of Object.values(map.areas)) if (inArea(a, p)) return a
  return null
}

export function shapePath(shapes: Shape[]): string {
  return shapes
    .map((s) => {
      if ('rect' in s) {
        const [x, y, w, h] = s.rect
        return `M${x} ${y}h${w}v${h}h${-w}Z`
      }
      return 'M' + s.poly.map(([x, y]) => `${x} ${y}`).join('L') + 'Z'
    })
    .join('')
}

export function bounds(shapes: Shape[]): [number, number, number, number] {
  const pts = shapes.flatMap((s): Pt[] => {
    if ('poly' in s) return s.poly
    const [x, y, w, h] = s.rect
    return [[x, y], [x + w, y + h]]
  })
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => p[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

export function centre(a: Area): Pt {
  const s = a.shape[0]
  if ('rect' in s) return [s.rect[0] + s.rect[2] / 2, s.rect[1] + s.rect[3] / 2]
  const [x0, y0, x1, y1] = bounds([s])
  return [(x0 + x1) / 2, (y0 + y1) / 2]
}

export type Seg = [Pt, Pt]

export function rectWalls(map: GameMap, limit = 200): Seg[] {
  const segs: Seg[] = []
  for (const a of Object.values(map.areas)) {
    const s = a.shape[0]
    if (!('rect' in s)) continue
    const [x, y, w, h] = s.rect
    segs.push([[x, y], [x + w, y]], [[x + w, y], [x + w, y + h]], [[x + w, y + h], [x, y + h]], [[x, y + h], [x, y]])
    if (segs.length >= limit) break
  }
  return segs
}

function cast(ox: number, oy: number, angle: number, f: Float64Array): Pt {
  const dx = Math.cos(angle)
  const dy = Math.sin(angle)
  let best = Infinity
  for (let i = 0; i < f.length; i += 4) {
    const ax = f[i], ay = f[i + 1]
    const sx = f[i + 2] - ax
    const sy = f[i + 3] - ay
    const den = dx * sy - dy * sx
    if (den > -1e-9 && den < 1e-9) continue
    const t = ((ax - ox) * sy - (ay - oy) * sx) / den
    const u = ((ax - ox) * dy - (ay - oy) * dx) / den
    if (t > 0 && u >= 0 && u <= 1 && t < best) best = t
  }
  return [ox + dx * best, oy + dy * best]
}

// Casts three rays at each wall end. Doors and corridor gaps are ignored: this only measures the cost.
export function visibility(o: Pt, segs: Seg[], box: [number, number]): Pt[] {
  const [w, h] = [box[0], box[1]]
  const all: Seg[] = [...segs, [[0, 0], [w, 0]], [[w, 0], [w, h]], [[w, h], [0, h]], [[0, h], [0, 0]]]
  const f = new Float64Array(all.length * 4)
  all.forEach(([a, b], i) => f.set([a[0], a[1], b[0], b[1]], i * 4))
  const angles: number[] = []
  for (let i = 0; i < f.length; i += 2) {
    const ang = Math.atan2(f[i + 1] - o[1], f[i] - o[0])
    angles.push(ang - 1e-4, ang, ang + 1e-4)
  }
  angles.sort((a, b) => a - b)
  return angles.map((a) => cast(o[0], o[1], a, f))
}
