// PROTOTYPE (#54). Engine-side helpers: layout for areas with no shape, where a connection is drawn, and the structure checks.
import { bounds, inShape } from '../map/geometry'
import type { Pt, RArea, RefereeMap, Shape } from './types'

export interface Placed extends RArea {
  shape: Shape[]
  auto: boolean
}

const inShapes = (shapes: Shape[], p: Pt) => shapes.some((s) => inShape(s, p))

function octagon([cx, cy]: Pt, r: number): Shape {
  const poly: Pt[] = []
  for (let i = 0; i < 8; i++) {
    const a = Math.PI / 8 + (i * Math.PI) / 4
    poly.push([Math.round((cx + r * Math.cos(a)) * 10) / 10, Math.round((cy + r * Math.sin(a)) * 10) / 10])
  }
  return { poly }
}

export function overlaps(a: Shape[], b: Shape[], step: number): boolean {
  const [x0, y0, x1, y1] = bounds(a)
  for (let x = x0; x <= x1; x += step) for (let y = y0; y <= y1; y += step) if (inShapes(a, [x, y]) && inShapes(b, [x, y])) return true
  return false
}

// Places each area with no shape as an octagon: a spring layout along connections, pushed away from shaped areas and the edges.
export function place(map: RefereeMap): Placed[] {
  const [w, h] = map.size
  const r = Math.min(w, h) / 16
  const fixed = map.areas.filter((a) => a.shape?.length).map((a) => ({ id: a.id, b: bounds(a.shape!) }))
  const free = map.areas.filter((a) => !a.shape?.length)
  const pos = new Map<string, Pt>()
  for (const f of fixed) pos.set(f.id, [(f.b[0] + f.b[2]) / 2, (f.b[1] + f.b[3]) / 2])
  free.forEach((a, i) => {
    const ang = (i / free.length) * Math.PI * 2
    pos.set(a.id, [w / 2 + Math.cos(ang) * w * 0.35, h / 2 + Math.sin(ang) * h * 0.35])
  })
  const ideal = r * 4
  for (let it = 0; it < 600; it++) {
    const t = 1 - it / 600
    const force = new Map<string, Pt>(free.map((a) => [a.id, [0, 0]]))
    const add = (id: string, fx: number, fy: number) => {
      const f = force.get(id)
      if (f) [f[0], f[1]] = [f[0] + fx, f[1] + fy]
    }
    for (const a of free)
      for (const [id, p] of pos) {
        if (id === a.id) continue
        const q = pos.get(a.id)!
        const fx = fixed.find((f) => f.id === id)
        const rad = fx ? Math.max(fx.b[2] - fx.b[0], fx.b[3] - fx.b[1]) / 2 + r * 1.6 : r * 2.6
        let dx = q[0] - p[0]
        let dy = q[1] - p[1]
        const d = Math.max(0.01, Math.hypot(dx, dy))
        ;[dx, dy] = [dx / d, dy / d]
        const push = (ideal * ideal) / d + (d < rad ? (rad - d) * 8 : 0)
        add(a.id, dx * push * 0.05, dy * push * 0.05)
      }
    for (const c of map.connections) {
      const p = pos.get(c.a)
      const q = pos.get(c.b)
      if (!p || !q) continue
      const dx = q[0] - p[0]
      const dy = q[1] - p[1]
      const d = Math.max(0.01, Math.hypot(dx, dy))
      const pull = ((d - ideal) / d) * 0.12
      add(c.a, dx * pull * ideal * 0.1, dy * pull * ideal * 0.1)
      add(c.b, -dx * pull * ideal * 0.1, -dy * pull * ideal * 0.1)
    }
    for (const a of free) {
      const p = pos.get(a.id)!
      const f = force.get(a.id)!
      const m = Math.hypot(f[0], f[1])
      const cap = r * t + 0.01
      const k = m > cap ? cap / m : 1
      p[0] = Math.min(w - r * 1.2, Math.max(r * 1.2, p[0] + f[0] * k))
      p[1] = Math.min(h - r * 1.2, Math.max(r * 1.2, p[1] + f[1] * k))
    }
  }
  return map.areas.map((a) => (a.shape?.length ? { ...a, shape: a.shape, auto: false } : { ...a, shape: [octagon(pos.get(a.id)!, r)], auto: true }))
}

function boundary(shapes: Shape[], step: number): Pt[] {
  const out: Pt[] = []
  for (const s of shapes) {
    const p: Pt[] = 'rect' in s ? [[s.rect[0], s.rect[1]], [s.rect[0] + s.rect[2], s.rect[1]], [s.rect[0] + s.rect[2], s.rect[1] + s.rect[3]], [s.rect[0], s.rect[1] + s.rect[3]]] : s.poly
    for (let i = 0; i < p.length; i++) {
      const [ax, ay] = p[i]
      const [bx, by] = p[(i + 1) % p.length]
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step))
      for (let j = 0; j < n; j++) out.push([ax + ((bx - ax) * j) / n, ay + ((by - ay) * j) / n])
    }
  }
  return out
}

export interface Joint {
  /** Where both areas meet, or the two closest points when they do not touch. */
  a: Pt
  b: Pt
  mid: Pt
  touching: boolean
  gap: number
}

// Finds where two areas meet: the middle of their shared boundary, or the closest pair of boundary points.
export function joint(A: Shape[], B: Shape[], unit: number): Joint {
  const step = unit / 2
  const pa = boundary(A, step)
  const pb = boundary(B, step)
  const tol = unit * 0.6
  const shared = pa.filter((p) => pb.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= tol))
  if (shared.length) {
    const m = shared[Math.floor(shared.length / 2)]
    return { a: m, b: m, mid: m, touching: true, gap: 0 }
  }
  let best = Infinity
  let pair: [Pt, Pt] = [pa[0], pb[0]]
  for (const p of pa) for (const q of pb) {
    const d = Math.hypot(p[0] - q[0], p[1] - q[1])
    if (d < best) [best, pair] = [d, [p, q]]
  }
  const near = pa.filter((p) => pb.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= best + unit * 0.3))
  const pm = near[Math.floor(near.length / 2)] ?? pair[0]
  let qm = pair[1]
  let dq = Infinity
  for (const q of pb) {
    const d = Math.hypot(pm[0] - q[0], pm[1] - q[1])
    if (d < dq) [dq, qm] = [d, q]
  }
  return { a: pm, b: qm, mid: [(pm[0] + qm[0]) / 2, (pm[1] + qm[1]) / 2], touching: false, gap: best }
}

// A point inside the area for its name: the bounding-box centre if inside, else the mean of the boundary.
export function labelPoint(shapes: Shape[]): Pt {
  const [x0, y0, x1, y1] = bounds(shapes)
  const c: Pt = [(x0 + x1) / 2, (y0 + y1) / 2]
  if (inShapes(shapes, c)) return c
  const b = boundary(shapes, Math.max(x1 - x0, y1 - y0) / 40)
  return [b.reduce((s, p) => s + p[0], 0) / b.length, b.reduce((s, p) => s + p[1], 0) / b.length]
}

export interface Check {
  level: 'error' | 'warn'
  text: string
}

// The engine structure checks from ADR 0006 (errors), plus advisories this prototype adds (warnings).
export function check(map: RefereeMap, placed: Placed[], unit: number): Check[] {
  const out: Check[] = []
  const ids = new Set<string>()
  for (const a of map.areas) {
    if (ids.has(a.id)) out.push({ level: 'error', text: `duplicate area id ${a.id}` })
    ids.add(a.id)
  }
  const [w, h] = map.size
  for (const a of placed) {
    const [x0, y0, x1, y1] = bounds(a.shape)
    if (x0 < 0 || y0 < 0 || x1 > w || y1 > h) out.push({ level: 'error', text: `${a.id} lies outside the map bounds` })
    for (const f of a.features ?? []) if (!inShapes(a.shape, f.at)) out.push({ level: 'warn', text: `feature "${f.label}" sits outside ${a.id}` })
  }
  for (const c of map.connections) {
    for (const e of [c.a, c.b]) if (!ids.has(e)) out.push({ level: 'error', text: `connection ${c.id} names unknown area ${e}` })
  }
  for (const l of map.links) if (!ids.has(l.area)) out.push({ level: 'error', text: `link ${l.id} names unknown area ${l.area}` })
  const byId = Object.fromEntries(placed.map((a) => [a.id, a]))
  for (const c of map.connections) {
    if (!byId[c.a] || !byId[c.b]) continue
    const j = joint(byId[c.a].shape, byId[c.b].shape, unit)
    if (!j.touching && !c.label && !c.door) out.push({ level: 'warn', text: `${c.id}: ${c.a} and ${c.b} do not touch and the connection has no label or door` })
  }
  for (let i = 0; i < placed.length; i++)
    for (let k = i + 1; k < placed.length; k++)
      if (overlaps(placed[i].shape, placed[k].shape, unit / 2)) {
        const [x0, y0, x1, y1] = bounds(placed[i].shape)
        let n = 0
        for (let x = x0 + unit / 4; x < x1; x += unit / 2) for (let y = y0 + unit / 4; y < y1; y += unit / 2) if (inShapes(placed[i].shape, [x, y]) && inShapes(placed[k].shape, [x, y])) n++
        if (n > 0) out.push({ level: 'warn', text: `${placed[i].id} overlaps ${placed[k].id}` })
      }
  const linked = new Set(map.connections.flatMap((c) => [c.a, c.b]))
  for (const a of map.areas) if (!linked.has(a.id)) out.push({ level: 'warn', text: `${a.id} has no connection, so fog never reveals it` })
  return out
}
