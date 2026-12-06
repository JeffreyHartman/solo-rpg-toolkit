/**
 * The map helpers, ported from `mapstate.py`: the only code that reads or writes the maps and the party token.
 * `state.maps` holds every map by id, and `state.active_map` names the map that the party is on (ADR 0006).
 */
import { gap, innerPoint, touches, toward, type Gap } from './geometry.ts'
import { playerDoor, secretUnfound } from './doors.ts'
import type { Area, Connection, Event, GameMap, Link, State, Token } from './state.ts'

export const PARTY_TOKEN = 'party'

export function hasMap(state: State): boolean {
  return state.active_map !== null && state.active_map !== undefined
}

export function activeMapId(state: State): string | null {
  return state.active_map ?? null
}

export function activeMap(state: State): GameMap {
  const map = state.maps[state.active_map ?? '']
  if (map === undefined) throw new Error(`no active map '${state.active_map}'`)
  return map
}

export function area(state: State, areaId: string): Area | undefined {
  return activeMap(state).areas[areaId]
}

/** Like `area`, for an id the caller already knows is on the active map. */
export function areaOf(state: State, areaId: string): Area {
  const found = area(state, areaId)
  if (found === undefined) throw new Error(`no area '${areaId}' on the active map`)
  return found
}

export function fog(state: State, areaId: string): Area['fog'] {
  return areaOf(state, areaId).fog
}

export function partyToken(state: State): Token {
  const token = activeMap(state).tokens.find((t) => t.id === PARTY_TOKEN)
  if (token === undefined) throw new Error('the active map holds no party token')
  return token
}

export function partyArea(state: State): string {
  return partyToken(state).area
}

/** Put the party token at the `innerPoint` of `areaId` on the active map. It changes no fog. */
export function moveParty(state: State, areaId: string): void {
  const token = partyToken(state)
  token.area = areaId
  const shape = areaOf(state, areaId).shape
  ;[token.x, token.y] = shape?.length ? innerPoint(shape, activeMap(state).grid.size) : [null, null]
}

/** Make `mapId` the active map and known, and put the party token in `areaId`, which becomes explored. */
export function placeParty(state: State, mapId: string, areaId: string): [boolean, Event[]] {
  for (const other of Object.values(state.maps)) other.tokens = other.tokens.filter((t) => t.id !== PARTY_TOKEN)
  state.active_map = mapId
  const target = state.maps[mapId]!
  target.fog = 'known'
  target.tokens.push({ id: PARTY_TOKEN, kind: 'party', ref: PARTY_TOKEN, area: areaId, x: null, y: null })
  moveParty(state, areaId)
  return exploreArea(state, areaId)
}

/** Set `areaId` explored; return whether it was not explored before, and the `area_known` events of its scenery. */
export function exploreArea(state: State, areaId: string): [boolean, Event[]] {
  const first = fog(state, areaId) !== 'explored'
  return [first, setFog(state, activeMapId(state)!, areaId, 'explored')]
}

/**
 * Set the fog of `areaId` on map `mapId`. An area that becomes explored makes known each hidden area with no
 * connection that touches it; the event of an area on a hidden map is hidden.
 */
export function setFog(state: State, mapId: string, areaId: string, value: Area['fog']): Event[] {
  const map = state.maps[mapId]!
  const target = map.areas[areaId]!
  const before = target.fog
  target.fog = value
  if (value !== 'explored' || before === 'explored') return []
  return revealScenery(map, areaId, reachedAreas(state, mapId)).map((k) => ({
    type: 'area_known', map: mapId, area: k, text: `You can now see ${map.areas[k]!.name}.`,
    ...(map.fog === 'hidden' ? { hidden: true } : {}),
  }))
}

/** The areas of map `mapId` that a connection or a link reaches, so the party can stand in them. */
export function reachedAreas(state: State, mapId: string): Set<string> {
  const map = state.maps[mapId]!
  const reached = new Set(map.connections.flatMap((c) => [c.a, c.b]))
  for (const link of map.links) reached.add(link.area)
  for (const other of Object.values(state.maps)) {
    for (const link of other.links) if (link.target && link.target.map === mapId) reached.add(link.target.area)
  }
  return reached
}

function revealScenery(map: GameMap, areaId: string, connected: Set<string>): string[] {
  const shape = map.areas[areaId]!.shape
  if (!shape || shape.length === 0) return []
  const tolerance = map.grid.size / 4
  const revealed: string[] = []
  for (const [otherId, other] of Object.entries(map.areas)) {
    if (connected.has(otherId) || other.fog !== 'hidden' || !other.shape || other.shape.length === 0) continue
    if (touches(shape, other.shape, tolerance)) {
      other.fog = 'known'
      revealed.push(otherId)
    }
  }
  return revealed
}

export function tokensIn(state: State, areaId: string): Token[] {
  return activeMap(state).tokens.filter((t) => t.area === areaId && t.kind !== 'party')
}

/** Each connection of the active map that touches `areaId`, with the area on its far side. */
export function exits(state: State, areaId: string): [Connection, string][] {
  const found: [Connection, string][] = []
  for (const c of activeMap(state).connections) {
    if (c.a === areaId) found.push([c, c.b])
    else if (c.b === areaId) found.push([c, c.a])
  }
  return found
}

export function knownExits(state: State, areaId: string): [Connection, string][] {
  return exits(state, areaId).filter(([c]) => !secretUnfound(c.door))
}

export function knownLinks(state: State, areaId: string): Link[] {
  return activeMap(state).links.filter((link) => link.area === areaId && !secretUnfound(link.door))
}

function visibleArea(state: State, mapId: string): string | null {
  return hasMap(state) && mapId === activeMapId(state) ? partyArea(state) : null
}

/**
 * Remove from `state` what the player may not see of the maps (ADR 0006): hidden maps and areas, the description of
 * each area that is not explored, plugin data, tokens outside the visible area, and unfound secret doors. It changes
 * `state` in place, so pass a copy.
 */
export function playerMaps(state: State): void {
  const every = state.maps
  const shown: Record<string, GameMap> = {}
  for (const [mapId, map] of Object.entries(every)) {
    if (map.fog === 'hidden') continue
    const visible = visibleArea(state, mapId)
    map.tokens = map.tokens.filter((t) => t.kind === 'party' || t.area === visible)
    const explored = new Set(Object.entries(map.areas).filter(([, a]) => a.fog === 'explored').map(([k]) => k))
    delete (map as Partial<GameMap>).plugins
    map.connections = map.connections
      .filter((c) => (explored.has(c.a) || explored.has(c.b)) && !secretUnfound(c.door))
      .map((c) => withGap(c, map))
    map.areas = Object.fromEntries(Object.entries(map.areas).filter(([, a]) => a.fog !== 'hidden').map(([k, a]) => [k, playerArea(a)]))
    map.links = map.links
      .filter((link) => link.area in map.areas && !secretUnfound(link.door))
      .map((link) => playerLink(link, every))
    shown[mapId] = map
  }
  state.maps = shown
}

function playerArea(an: Area): Area {
  if (an.fog === 'explored') return an
  const { description: _description, ...rest } = an
  return rest
}

function playerLink(link: Link, every: Record<string, GameMap>): Link {
  const { target, ...shown } = link
  const out = { ...shown, ...(link.door ? { door: playerDoor(link.door) } : {}) } as Link
  const targetMap = target ? every[target.map] : undefined
  if (!target || targetMap === undefined || targetMap.fog === 'hidden') return out
  const knownArea = (targetMap.areas[target.area]?.fog ?? 'hidden') !== 'hidden'
  return { ...out, target: knownArea ? { ...target } : ({ map: target.map } as Link['target']) }
}

function withGap(connection: Connection, map: GameMap): Connection {
  const c = connection.door ? ({ ...connection, door: playerDoor(connection.door) } as Connection) : connection
  const found = playerGap(map, c)
  return found ? ({ ...c, gap: found } as Connection) : c
}

/** The gap of `connection` as the player view shows it; its end at a hidden area stops one grid space from the other end. */
export function playerGap(map: GameMap, connection: Connection): Gap | null {
  const shapeA = map.areas[connection.a]?.shape
  const shapeB = map.areas[connection.b]?.shape
  if (!shapeA?.length || !shapeB?.length) return null
  const found = gap(shapeA, shapeB, map.grid.size)
  if (map.areas[connection.a]!.fog === 'hidden') found.a = toward(found.b, found.a, map.grid.size)
  if (map.areas[connection.b]!.fog === 'hidden') found.b = toward(found.a, found.b, map.grid.size)
  return found
}

export const DEFAULT_GRID = { type: 'square', size: 10, distance: 10, units: 'ft', snap: true } as const

/**
 * Store a copy of `mapData` as map `mapId`, with the defaults of the save format for each missing field. A map and an
 * area with no `fog` start hidden. An area that starts explored makes its scenery known. The active map stays.
 */
export function addMap(state: State, mapId: string, mapData: Record<string, unknown>): void {
  const data = structuredClone(mapData) as Partial<GameMap> & { areas?: Record<string, Partial<Area>> }
  const stored: GameMap = {
    name: data.name ?? mapId,
    source: data.source ?? { kind: 'referee' },
    fog: data.fog ?? 'hidden',
    facts: data.facts ?? {},
    record: data.record ?? null,
    stocker: data.stocker ?? null,
    plugins: data.plugins ?? {},
    grid: { ...DEFAULT_GRID, ...data.grid },
    background: data.background ?? { kind: 'none' },
    ...(data.size !== undefined ? { size: data.size } : {}),
    ...(data.ground !== undefined ? { ground: data.ground } : {}),
    areas: Object.fromEntries(Object.entries(data.areas ?? {}).map(([k, a]) => [k, { ...a, fog: a.fog ?? 'hidden' }])),
    connections: data.connections ?? [],
    links: data.links ?? [],
    tokens: data.tokens ?? [],
  }
  state.maps[mapId] = stored
  state.active_map ??= null
  const reached = reachedAreas(state, mapId)
  for (const [areaId, an] of Object.entries(stored.areas)) {
    if (an.fog === 'explored') revealScenery(stored, areaId, reached)
  }
}
