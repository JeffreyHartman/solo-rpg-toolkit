/**
 * Plane geometry of map shapes in map units, ported from `mapgeometry.py` without `lay_out`, which comes with map
 * making. A shape is a list of `{rect: [x, y, w, h]}` and `{poly: [[x, y], ...]}` parts (ADR 0006).
 */
import { pyRound, pySum } from './python.ts'
import type { Point, ShapePart } from './state.ts'

export type Box = [number, number, number, number]

/** Where a connection crosses the walls of its two areas; `gap` describes it. */
export interface Gap {
  a: Point
  b: Point
  touching: boolean
}

const GAP_SAMPLES_PER_UNIT = 4

function polygons(shape: ShapePart[]): Point[][] {
  return shape.map((part) => {
    if ('rect' in part) {
      const [x, y, w, h] = part.rect
      return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]
    }
    return part.poly.map(([px, py]) => [px, py])
  })
}

/** Each edge of `polygon` as its point and the next point, the last one closing on the first. */
function ring(polygon: Point[]): [Point, Point][] {
  return polygon.map((p, i) => [p, polygon[(i + 1) % polygon.length]!])
}

function edges(shape: ShapePart[]): [Point, Point][] {
  return polygons(shape).flatMap(ring)
}

function dist(p: Point, q: Point): number {
  return Math.hypot(p[0] - q[0], p[1] - q[1])
}

/** The box around every point of a shape that has at least one part. */
export function box(shape: ShapePart[]): Box {
  const points = polygons(shape).flat()
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

/** The distance from `p` to the nearest point of the segment from `a` to `b`. */
export function pointSegmentDistance(p: Point, a: Point, b: Point): number {
  return dist(p, closestOn(p, a, b))
}

function closestOn(p: Point, a: Point, b: Point): Point {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const length = dx * dx + dy * dy
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length))
  return [a[0] + t * dx, a[1] + t * dy]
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

/** True when `p` lies inside any part of `shape`. */
export function inShape(shape: ShapePart[], p: Point): boolean {
  return polygons(shape).some((polygon) => inside(p, polygon))
}

/**
 * A point inside `shape`: the middle of its box when that lies inside, else the point inside the shape nearest to
 * that middle on a lattice of half `grid` steps. A shape that holds no lattice point gets the box middle.
 *
 * The box middle of an L or T shaped hall lies in the rock of its inner corner. Half steps, not grid space centres,
 * because a FlexTale hall one grid space wide runs along grid lines, so no grid space centre lies inside it.
 */
export function innerPoint(shape: ShapePart[], grid: number): Point {
  const [x0, y0, x1, y1] = box(shape)
  const middle: Point = [(x0 + x1) / 2, (y0 + y1) / 2]
  if (inShape(shape, middle)) return rounded(middle)
  const half = grid / 2
  const lattice: Point[] = []
  for (let i = Math.floor(x0 / half); i <= Math.ceil(x1 / half); i++) {
    for (let j = Math.floor(y0 / half); j <= Math.ceil(y1 / half); j++) lattice.push([i * half, j * half])
  }
  const within = lattice.filter((p) => clearInside(shape, p))
  return rounded(within.length ? minBy(within, (p) => dist(p, middle)) : middle)
}

/** True when `p` lies inside `shape` and on none of its edges. */
function clearInside(shape: ShapePart[], p: Point): boolean {
  return inShape(shape, p) && edges(shape).every(([a, b]) => pointSegmentDistance(p, a, b) > 1e-9)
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
  const middle: Point = [pySum(band.map((s) => s.p[0])) / band.length, pySum(band.map((s) => s.p[1])) / band.length]
  const { p: pa, edge: [ea, eb] } = minBy(band, (s) => dist(s.p, middle))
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

/** The first item with the least `key`, as Python's `min(items, key=...)` picks it. `items` holds one item at least. */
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
  return [pyRound(p[0], 2), pyRound(p[1], 2)]
}
