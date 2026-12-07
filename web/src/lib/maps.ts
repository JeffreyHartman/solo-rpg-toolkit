// Reads of the maps in the player view, and the geometry of area shapes in map units.
import type { Area, EngineState, GameMap, Point, ShapePart, Token } from '@solo-rpg/shared/protocol'

export function activeMap(state: EngineState): GameMap | null {
  return state.active_map ? (state.maps[state.active_map] ?? null) : null
}

export function partyToken(map: GameMap | null): Token | null {
  return map?.tokens.find((t) => t.kind === 'party') ?? null
}

/** Where `token` stands in map units: its own position, or the label point of its area when it has none. */
export function tokenPoint(map: GameMap, token: Token): Point | null {
  if (token.x !== null && token.y !== null) return [token.x, token.y]
  const home = map.areas[token.area]
  return home ? labelPoint(home, map.grid.size || 10) : null
}

export function partyArea(state: EngineState): Area | null {
  const map = activeMap(state)
  const token = partyToken(map)
  return token ? (map?.areas[token.area] ?? null) : null
}

// The box around every part of the area shape, in map units, or null for an area with no shape.
export function areaBounds(area: Area): { x: number; y: number; w: number; h: number } | null {
  const points = (area.shape ?? []).flatMap((part) =>
    'rect' in part
      ? [[part.rect[0], part.rect[1]], [part.rect[0] + part.rect[2], part.rect[1] + part.rect[3]]]
      : part.poly,
  )
  if (points.length === 0) return null
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[1])
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}

export function shapePath(shape: ShapePart[]): string {
  return shape
    .map((part) => {
      if ('rect' in part) {
        const [x, y, w, h] = part.rect
        return `M${x} ${y}h${w}v${h}h${-w}Z`
      }
      return 'M' + part.poly.map(([x, y]) => `${x} ${y}`).join('L') + 'Z'
    })
    .join('')
}

function inPart(part: ShapePart, [px, py]: Point): boolean {
  if ('rect' in part) {
    const [x, y, w, h] = part.rect
    return px >= x && px <= x + w && py >= y && py <= y + h
  }
  let inside = false
  const p = part.poly
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i]
    const [xj, yj] = p[j]
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

export function inArea(area: Area, p: Point): boolean {
  return (area.shape ?? []).some((part) => inPart(part, p))
}

function edges(shape: ShapePart[]): [Point, Point][] {
  return shape.flatMap((part) => {
    const p: Point[] = 'rect' in part
      ? [[part.rect[0], part.rect[1]], [part.rect[0] + part.rect[2], part.rect[1]], [part.rect[0] + part.rect[2], part.rect[1] + part.rect[3]], [part.rect[0], part.rect[1] + part.rect[3]]]
      : part.poly
    return p.map((a, i) => [a, p[(i + 1) % p.length]] as [Point, Point])
  })
}

/** The distance from `p` to the nearest point of the segment from `a` to `b`. */
export function segmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const length = dx * dx + dy * dy
  const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length))
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
}

/**
 * A point inside the area, as `innerPoint` in `packages/server/src/geometry.ts` finds it: the middle of its box when that is inside,
 * else the point inside nearest to that middle on a lattice of half `grid` steps.
 */
export function labelPoint(area: Area, grid: number): Point | null {
  const b = areaBounds(area)
  if (!b) return null
  const middle: Point = [b.x + b.w / 2, b.y + b.h / 2]
  if (inArea(area, middle)) return middle
  const walls = edges(area.shape!)
  return nearestOnLattice(b, grid, middle, (p) => inArea(area, p) && !walls.some(([a, c]) => segmentDistance(p, a, c) < 1e-9)) ?? middle
}

/** The point of the lattice of half `grid` steps over `box` that is nearest to `target` and passes `accept`, or null. */
export function nearestOnLattice(
  box: { x: number; y: number; w: number; h: number },
  grid: number,
  target: Point,
  accept: (p: Point) => boolean,
): Point | null {
  const half = grid / 2
  let best: Point | null = null
  let bestDistance = Infinity
  for (let i = Math.floor(box.x / half); i <= Math.ceil((box.x + box.w) / half); i++) {
    for (let j = Math.floor(box.y / half); j <= Math.ceil((box.y + box.h) / half); j++) {
      const p: Point = [i * half, j * half]
      const distance = Math.hypot(p[0] - target[0], p[1] - target[1])
      if (distance >= bestDistance || !accept(p)) continue
      best = p
      bestDistance = distance
    }
  }
  return best
}

/** The areas of `map` that have a shape, numbered from 1 in map order, for the numbered key. */
export function keyedAreas(map: GameMap | null): { id: string; n: number; area: Area }[] {
  return Object.entries(map?.areas ?? {})
    .filter(([, a]) => areaBounds(a))
    .map(([id, area], i) => ({ id, n: i + 1, area }))
}
