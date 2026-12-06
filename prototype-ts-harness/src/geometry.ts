/**
 * Plane geometry of map shapes in map units, ported from `mapgeometry.py` without `lay_out`.
 * A shape is a list of `{rect: [x, y, w, h]}` and `{poly: [[x, y], ...]}` parts (ADR 0006).
 */
import type { Point, ShapePart } from './state.ts'

export type Box = [number, number, number, number]

const GAP_SAMPLES_PER_UNIT = 4

function polygons(shape: ShapePart[]): Point[][] {
  return shape.map((part) => {
    if ('rect' in part) {
      const [x, y, w, h] = part.rect
      return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]
    }
    return part.poly.map(([px, py]) => [px, py] as Point)
  })
}

/** Each polygon edge as a pair of its point and the next point, the last one closing on the first. */
function ring(polygon: Point[]): [Point, Point][] {
  return polygon.map((p, i) => [p, polygon[(i + 1) % polygon.length]!])
}

const dist = (p: readonly number[], q: readonly number[]) => Math.hypot(p[0]! - q[0]!, p[1]! - q[1]!)

export function box(shape: ShapePart[]): Box {
  const points = polygons(shape).flat()
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

/** The distance from `p` to the nearest point of the segment from `a` to `b`. */
export function pointSegmentDistance(p: readonly number[], a: readonly number[], b: readonly number[]): number {
  return dist(p, closestOn(p, a, b))
}

function closestOn(p: readonly number[], a: readonly number[], b: readonly number[]): Point {
  const dx = b[0]! - a[0]!
  const dy = b[1]! - a[1]!
  const length = dx * dx + dy * dy
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((p[0]! - a[0]!) * dx + (p[1]! - a[1]!) * dy) / length))
  return [a[0]! + t * dx, a[1]! + t * dy]
}

function segmentsCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const side = (p: Point, q: Point, r: Point) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0
}

function segmentDistance(a: Point, b: Point, c: Point, d: Point): number {
  if (segmentsCross(a, b, c, d)) return 0
  return Math.min(pointSegmentDistance(a, c, d), pointSegmentDistance(b, c, d), pointSegmentDistance(c, a, b), pointSegmentDistance(d, a, b))
}

function inside(p: Point, polygon: Point[]): boolean {
  let within = false
  for (const [[ax, ay], [bx, by]] of ring(polygon)) {
    if (ay > p[1] !== by > p[1] && p[0] < ax + ((p[1] - ay) * (bx - ax)) / (by - ay)) within = !within
  }
  return within
}

/** True when the edges of two shapes come within `tolerance` of each other, or one shape overlaps the other. */
export function touches(one: ShapePart[], other: ShapePart[], tolerance: number): boolean {
  for (const p of polygons(one)) {
    for (const q of polygons(other)) {
      if (inside(p[0]!, q) || inside(q[0]!, p)) return true
      for (const [a, b] of ring(p)) {
        for (const [c, d] of ring(q)) {
          if (segmentDistance(a, b, c, d) <= tolerance) return true
        }
      }
    }
  }
  return false
}

export function inShape(shape: ShapePart[], p: Point): boolean {
  return polygons(shape).some((polygon) => inside(p, polygon))
}

/**
 * A point inside `shape`: the middle of its box when that lies inside, else the point inside the shape nearest to
 * that middle on a lattice of half `grid` steps. A shape that holds no lattice point gets the box middle.
 */
export function innerPoint(shape: ShapePart[], grid: number): Point {
  const [x0, y0, x1, y1] = box(shape)
  const middle: Point = [(x0 + x1) / 2, (y0 + y1) / 2]
  if (inShape(shape, middle)) return rounded(middle)
  const half = grid / 2
  let best: Point | null = null
  for (let i = Math.floor(x0 / half); i <= Math.ceil(x1 / half); i++) {
    for (let j = Math.floor(y0 / half); j <= Math.ceil(y1 / half); j++) {
      const p: Point = [i * half, j * half]
      // Strict `<` keeps the first of two equal distances, as Python's `min` does.
      if (clearInside(shape, p) && (best === null || dist(p, middle) < dist(best, middle))) best = p
    }
  }
  return rounded(best ?? middle)
}

function clearInside(shape: ShapePart[], p: Point): boolean {
  return inShape(shape, p) && edges(shape).every(([a, b]) => pointSegmentDistance(p, a, b) > 1e-9)
}

function edges(shape: ShapePart[]): [Point, Point][] {
  return polygons(shape).flatMap(ring)
}

export interface Gap {
  a: Point
  b: Point
  touching: boolean
}

/**
 * Where a connection between two areas crosses their walls. When the areas do not touch, `a` lies on the edge of
 * area a and `b` on the edge of area b, at the middle of the narrowest band between them. When they touch, the two
 * points lie half of `unit` on either side of the middle of the shared edge.
 */
export function gap(shapeA: ShapePart[], shapeB: ShapePart[], unit: number): Gap {
  const edgesB = edges(shapeB)
  const step = unit / GAP_SAMPLES_PER_UNIT
  const samples: { p: Point; edge: [Point, Point]; d: number }[] = []
  for (const [a, b] of edges(shapeA)) {
    const n = Math.max(1, Math.ceil(dist(a, b) / step))
    for (let i = 0; i <= n; i++) {
      const p: Point = [a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n]
      samples.push({ p, edge: [a, b], d: Math.min(...edgesB.map(([c, d]) => pointSegmentDistance(p, c, d))) })
    }
  }
  const narrowest = Math.min(...samples.map((s) => s.d))
  const band = samples.filter((s) => s.d <= narrowest + unit * 0.05)
  const middle: Point = [band.reduce((t, s) => t + s.p[0], 0) / band.length, band.reduce((t, s) => t + s.p[1], 0) / band.length]
  const pick = minBy(band, (s) => dist(s.p, middle))
  const pa = pick.p
  const [ea, eb] = pick.edge
  if (narrowest > unit * 0.01) {
    const pb = minBy(edgesB.map(([c, d]) => closestOn(pa, c, d)), (q) => dist(pa, q))
    return { a: rounded(pa), b: rounded(pb), touching: false }
  }
  const length = dist(ea, eb) || 1
  let nx = -(eb[1] - ea[1]) / length
  let ny = (eb[0] - ea[0]) / length
  if (!inShape(shapeB, [pa[0] + (nx * unit) / 4, pa[1] + (ny * unit) / 4])) {
    nx = -nx
    ny = -ny
  }
  const half = unit / 2
  return { a: rounded([pa[0] - nx * half, pa[1] - ny * half]), b: rounded([pa[0] + nx * half, pa[1] + ny * half]), touching: true }
}

/** The point on the way from `start` to `end` at most `limit` away from `start`. */
export function toward(start: Point, end: Point, limit: number): Point {
  const d = dist(start, end)
  if (d <= limit) return [end[0], end[1]]
  return rounded([start[0] + ((end[0] - start[0]) * limit) / d, start[1] + ((end[1] - start[1]) * limit) / d])
}

/** The first item with the least `key`, as Python's `min(items, key=...)` picks it. */
function minBy<T>(items: T[], key: (item: T) => number): T {
  let best = items[0] as T
  let bestKey = key(best)
  for (const item of items.slice(1)) {
    const k = key(item)
    if (k < bestKey) {
      best = item
      bestKey = k
    }
  }
  return best
}

function rounded(p: Point): Point {
  return [round2(p[0]), round2(p[1])]
}

/**
 * `round(v, 2)` as Python computes it: half to even on the exact binary value. `toFixed(2)` also rounds the exact
 * value but takes the larger of two ties, and a binary tie at the hundredths is an odd multiple of 1/8.
 */
export function round2(v: number): number {
  const eighths = v * 8
  if (!Number.isInteger(eighths) || eighths % 2 === 0) return Number(v.toFixed(2))
  const hundredths = Math.trunc(v * 100)
  return (hundredths % 2 === 0 ? hundredths : hundredths + Math.sign(v)) / 100
}
