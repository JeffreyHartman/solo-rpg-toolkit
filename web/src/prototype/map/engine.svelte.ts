// PROTOTYPE (#48). An in-memory stand-in for the engine rules of ADR 0005 and ADR 0006. Nothing persists.
import { level1, level2, type Exit, type GameMap, type Level2Json, type Link, type Pt } from './data'
import { areaAt, centre, inArea } from './geometry'

export const world = $state({
  maps: {} as Record<string, GameMap>,
  active: 'level-1',
  viewed: 'level-1',
  events: [] as string[],
  toast: '' as string,
  ready: false,
})

let toastTimer: ReturnType<typeof setTimeout> | undefined
export function toast(msg: string) {
  for (const f of listeners) f(`toast: ${msg}`)
  world.toast = msg
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (world.toast = ''), 2600)
}
const listeners: ((e: string) => void)[] = []
export const onEvent = (f: (e: string) => void) => listeners.push(f)
const log = (e: string) => {
  world.events.unshift(e)
  for (const f of listeners) f(e)
}

export async function load() {
  const json: Level2Json = await (await fetch('/prototype-map/level-2.json')).json()
  world.maps = { 'level-1': level1(), 'level-2': level2(json) }
  world.active = world.viewed = 'level-1'
  world.events = ['loaded: level-1 active, party in e1']
  world.ready = true
}

export const viewedMap = () => world.maps[world.viewed]
export const partyToken = (m: GameMap) => m.tokens.find((t) => t.kind === 'party')
export const visibleArea = (m: GameMap) => (m.id === world.active ? partyToken(m)?.area : undefined)

const passable = (x: Exit) => !x.door || x.door === 'open'

function revealAround(m: GameMap, areaId: string) {
  for (const x of m.exits) {
    if (!passable(x) || (x.a !== areaId && x.b !== areaId)) continue
    const other = m.areas[x.a === areaId ? x.b : x.a]
    if (other.fog === 'hidden') other.fog = 'known'
  }
}

function enter(m: GameMap, areaId: string) {
  const a = m.areas[areaId]
  const fresh = a.fog !== 'explored'
  a.fog = 'explored'
  revealAround(m, areaId)
  if (fresh) log(`wake: party entered unexplored ${m.id}/${areaId}`)
}

function route(m: GameMap, from: string, to: string): string[] | null {
  const prev = new Map<string, string>([[from, '']])
  const queue = [from]
  while (queue.length) {
    const cur = queue.shift()!
    if (cur === to) break
    if (cur !== from && m.areas[cur].fog !== 'explored') continue
    for (const x of m.exits) {
      if (!passable(x) || (x.a !== cur && x.b !== cur)) continue
      const nxt = x.a === cur ? x.b : x.a
      if (prev.has(nxt) || m.areas[nxt].fog === 'hidden') continue
      prev.set(nxt, cur)
      queue.push(nxt)
    }
  }
  if (!prev.has(to)) return null
  const path = [to]
  while (path[0] !== from) path.unshift(prev.get(path[0])!)
  return path
}

export type DropCheck = { ok: true; area: string; path: string[] } | { ok: false; reason: string }

export function checkDrop(m: GameMap, p: Pt): DropCheck {
  if (m.id !== world.active) return { ok: false, reason: 'The party is on another map.' }
  const t = partyToken(m)!
  const a = areaAt(m, p)
  if (!a) return { ok: false, reason: 'That is solid rock.' }
  if (a.fog === 'hidden') return { ok: false, reason: 'The party does not know that place.' }
  if (a.id === t.area) return { ok: true, area: a.id, path: [a.id] }
  const path = route(m, t.area, a.id)
  if (!path) return { ok: false, reason: `No open way to ${a.name}.` }
  return { ok: true, area: a.id, path }
}

export function dropParty(m: GameMap, p: Pt): DropCheck {
  const c = checkDrop(m, p)
  if (!c.ok) {
    log(`refused drop: ${c.reason}`)
    toast(c.reason)
    return c
  }
  const t = partyToken(m)!
  const moved = t.area !== c.area
  t.area = c.area
  t.x = p[0]
  t.y = p[1]
  if (moved) {
    for (const id of c.path.slice(1)) enter(m, id)
    log(`direct action: party ${c.path.join(' > ')}`)
  }
  return c
}

export function useDoor(m: GameMap, x: Exit) {
  const here = visibleArea(m)
  if (here !== x.a && here !== x.b) return toast('The party is not next to that door.')
  if (x.door === 'locked') {
    log(`door ${x.id} rattles: locked`)
    return toast('Locked. It rattles and holds.')
  }
  x.door = x.door === 'open' ? 'closed' : 'open'
  if (x.door === 'open') revealAround(m, here!)
  log(`direct action: door ${x.id} ${x.door}`)
}

export function takeLink(m: GameMap, l: Link) {
  if (visibleArea(m) !== l.area) return toast(`Move the party to ${m.areas[l.area].name} first.`)
  if (!l.target) {
    log(`wake: link ${l.id} has no target, the Referee makes the map`)
    return toast('The Referee will decide what lies up there.')
  }
  const from = world.maps[world.active]
  from.tokens = from.tokens.filter((t) => t.kind !== 'party')
  const to = world.maps[l.target.map]
  to.known = true
  let [x, y] = centre(to.areas[l.target.area])
  const stair = to.links.find((k) => k.area === l.target!.area)
  if (stair && Math.hypot(stair.at[0] - x, stair.at[1] - y) < 14) [x, y] = [stair.at[0] + 16, stair.at[1] - 6]
  to.tokens.push({ id: 'party', kind: 'party', ref: 'party', label: 'Party', area: l.target.area, x, y })
  world.active = world.viewed = to.id
  enter(to, l.target.area)
  log(`direct action: link ${l.id} > ${to.id}/${l.target.area}, active map ${to.id}`)
}

let monsterN = 0
export function refereePlace(m: GameMap, areaId: string, label: string) {
  const a = m.areas[areaId]
  const [cx, cy] = centre(a)
  const off: Pt = [cx + ((monsterN % 3) - 1) * 8, cy + 6]
  const p: Pt = inArea(a, off) ? off : [cx, cy]
  m.tokens.push({ id: `m${++monsterN}`, kind: 'monster', ref: `monster:${label.toLowerCase()}`, label, area: areaId, x: p[0], y: p[1] })
  log(`referee: place ${label} in ${m.id}/${areaId}`)
}

export function refereeClear(m: GameMap) {
  m.tokens = m.tokens.filter((t) => t.kind === 'party')
  log(`referee: remove monster tokens on ${m.id}`)
}

export function revealNext(m: GameMap, n: number) {
  const ids = Object.values(m.areas).filter((a) => a.fog !== 'explored').slice(0, n)
  for (const a of ids) a.fog = 'explored'
  log(`referee: set ${ids.length} areas explored on ${m.id}`)
}
