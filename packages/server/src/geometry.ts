/**
 * Plane geometry of map shapes in map units: boxes, whether two areas touch, gaps, and the layout of areas with no
 * shape. A shape is a list of `{rect: [x, y, w, h]}` and `{poly: [[x, y], ...]}` parts (ADR 0006).
 */
import { pyDict, pyMin, pyRepr, pyStr, type PyDict } from './python.ts'
import type { Point, ShapePart } from './state.ts'

export type Box = [number, number, number, number]

/** Where a connection crosses the walls of its two areas; `gap` describes it. */
export interface Gap {
  a: Point
  b: Point
  touching: boolean
}

const GAP_SAMPLES_PER_UNIT = 4

export const LAYOUT_ROUNDS = 500
export const SEPARATION_ROUNDS = 400

/** The areas with no shape do not fit in the map bounds. The message names them. */
export class LayoutError extends Error {}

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

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0)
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
  return rounded(within.length ? pyMin(within, (p) => dist(p, middle)) : middle)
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
  const middle: Point = [sum(band.map((s) => s.p[0])) / band.length, sum(band.map((s) => s.p[1])) / band.length]
  const { p: pa, edge: [ea, eb] } = pyMin(band, (s) => dist(s.p, middle))
  if (narrowest > unit * 0.01) {
    const pb = pyMin(edgesB.map(([c, d]) => closestOn(pa, c, d)), (q) => dist(pa, q))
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

function rounded(p: Point): Point {
  return [round2(p[0]), round2(p[1])]
}

/** `x` rounded to two decimals. */
function round2(x: number): number {
  return Math.round(x * 100) / 100
}

/**
 * Give each id in `free` a square shape, with a spring layout along `connections`. A square is a sixteenth of the
 * short side of the map, smaller when many squares must share the room.
 *
 * `fixed` holds the areas that already have a shape. Connections pull their two areas to a set distance, every pair of
 * areas pushes apart, and a last pass moves the squares until no square overlaps another box or leaves the bounds. A
 * weak pull to the centre keeps them off the edges. Throws `LayoutError` when that pass cannot finish.
 */
export function layOut(
  size: [number, number], fixed: Record<string, ShapePart[]>, free: string[], connections: [string, string][],
): PyDict<ShapePart[]> {
  const [width, height] = size
  const boxes = new Map<string, Box>(Object.entries(fixed).map(([id, shape]) => [id, box(shape)]))
  const room = Math.max(width * height - sum([...boxes.values()].map((b) => (b[2] - b[0]) * (b[3] - b[1]))), 0)
  const half = Math.min(Math.min(width, height) / 16, Math.sqrt(room / Math.max(free.length, 1)) / 4)
  const ideal = half * 4
  const spacing = half / 2
  const pos = new Map<string, [number, number]>()
  for (const [id, b] of boxes) pos.set(id, [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2])
  free.forEach((id, i) => {
    const angle = (2 * Math.PI * i) / free.length
    pos.set(id, [width / 2 + Math.cos(angle) * width * 0.35, height / 2 + Math.sin(angle) * height * 0.35])
  })
  const links = connections.filter(([a, b]) => pos.has(a) && pos.has(b) && a !== b)
  const clamp = (p: [number, number]) => {
    p[0] = Math.min(width - half, Math.max(half, p[0]))
    p[1] = Math.min(height - half, Math.max(half, p[1]))
  }
  const reach = new Map<string, number>([...boxes].map(([id, b]) => [id, Math.max(b[2] - b[0], b[3] - b[1]) / 2]))
  const centre = [width / 2, height / 2] as const
  for (let round = 0; round < LAYOUT_ROUNDS; round++) {
    const heat = (Math.min(width, height) / 10) * (1 - round / LAYOUT_ROUNDS) + 0.01
    const force = new Map<string, [number, number]>(free.map((id) => [id, [0, 0]]))
    free.forEach((id, n) => {
      const here = pos.get(id)!
      const f = force.get(id)!
      for (const [other, there] of pos) {
        if (other === id) continue
        const [dx, dy, d0] = direction(here, there, n)
        const d = Math.max(d0 - (reach.get(other) ?? 0), 0.01)
        if (d < 3 * ideal) {
          f[0] += (dx * ideal * ideal) / d
          f[1] += (dy * ideal * ideal) / d
        }
      }
      f[0] += (centre[0] - here[0]) * 0.05
      f[1] += (centre[1] - here[1]) * 0.05
    })
    for (const [a, b] of links) {
      const [dx, dy, d] = direction(pos.get(b)!, pos.get(a)!, 0)
      const pull = (d * d) / ideal
      const fa = force.get(a)
      if (fa) {
        fa[0] += dx * pull
        fa[1] += dy * pull
      }
      const fb = force.get(b)
      if (fb) {
        fb[0] -= dx * pull
        fb[1] -= dy * pull
      }
    }
    for (const id of free) {
      const [fx, fy] = force.get(id)!
      const scale = Math.min(1, heat / Math.max(Math.hypot(fx, fy), 1e-9))
      const p = pos.get(id)!
      p[0] += fx * scale
      p[1] += fy * scale
      clamp(p)
    }
  }
  const square = (id: string): Box => {
    const [x, y] = pos.get(id)!
    return [x - half, y - half, x + half, y + half]
  }
  for (let round = 0; round < SEPARATION_ROUNDS; round++) {
    let clashes = 0
    free.forEach((id, i) => {
      for (const other of [...boxes.keys(), ...free.slice(0, i)]) {
        const mine = square(id)
        const theirs = boxes.get(other) ?? square(other)
        const shift = separation(mine, theirs, spacing)
        if (shift === null) continue
        clashes += 1
        const share = pos.has(other) && !boxes.has(other) ? 0.5 : 1
        const p = pos.get(id)!
        p[0] += shift[0] * share
        p[1] += shift[1] * share
        clamp(p)
        if (share < 1) {
          const q = pos.get(other)!
          q[0] -= shift[0] * share
          q[1] -= shift[1] * share
          clamp(q)
        }
      }
    })
    if (!clashes) {
      return pyDict(free.map((id) => {
        const [x, y] = pos.get(id)!
        return [id, [{ rect: [round2(x - half), round2(y - half), round2(2 * half), round2(2 * half)] }]]
      }))
    }
  }
  const crowded = free.map((id) => pyRepr(id)).join(', ')
  throw new LayoutError(`no room to lay out ${crowded} in the map bounds ${pyStr(width)} x ${pyStr(height)}`)
}

/** The unit vector from `there` to `here`, and their distance. Two equal points get a fixed direction from `salt`. */
function direction(here: [number, number], there: [number, number], salt: number): [number, number, number] {
  const dx = here[0] - there[0]
  const dy = here[1] - there[1]
  const d = Math.hypot(dx, dy)
  if (d < 1e-6) {
    const angle = salt + 1
    return [Math.cos(angle), Math.sin(angle), 0.01]
  }
  return [dx / d, dy / d, Math.max(d, 0.01)]
}

/** The smallest shift of `mine` that leaves `spacing` between the boxes, or null when they are already apart. */
function separation(mine: Box, theirs: Box, spacing: number): [number, number] | null {
  const left = theirs[0] - spacing - mine[2]
  const right = theirs[2] + spacing - mine[0]
  const up = theirs[1] - spacing - mine[3]
  const down = theirs[3] + spacing - mine[1]
  const slack = spacing * 0.01
  if (left >= -slack || right <= slack || up >= -slack || down <= slack) return null
  const x = -left < right ? left - slack : right + slack
  const y = -up < down ? up - slack : down + slack
  return Math.abs(x) < Math.abs(y) ? [x, 0] : [0, y]
}
