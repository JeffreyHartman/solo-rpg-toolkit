/**
 * The map helpers, ported from `mapstate.py`: the only code that reads or writes the maps and the party token in the
 * engine state.
 *
 * The save format (ADR 0006): `state.maps` holds every map by id, and `state.active_map` names the map that the party
 * is on. Positions are in map units. `GameMap` in `state.ts` types a map.
 *
 * A monster token stands for one group and always has a `label` ("3 goblins"); its `ref` is a bestiary key. The `ref`
 * of an NPC token is the name of its vault record. The keys `art` and `conditions` are reserved.
 *
 * An area's `shape` is a list of `{rect: [x, y, w, h]}` and `{poly: [[x, y], ...]}`, and a feature is `{label, at:
 * [x, y], kind?}`. The visible area, the one with the party token, is not stored.
 *
 * A link is a one-way way out of its `area` to the area `target.area` of the map `target.map`. Its `id` is unique
 * inside its map. A link with a null `target` leads to no map yet. Its `time`, when it has one, is in seconds. `doorstate.ts` describes a `door`.
 */
import type { Connection as PlayerConnection, GameMap as PlayerMap, Link as PlayerLink } from '@solo-rpg/shared/protocol'
import { playerDoor, secretUnfound } from './doorstate.ts'
import { gap, inShape, innerPoint, touches, toward, type Gap } from './geometry.ts'
import { pyCopy, pyDict, pyGet, type PyDict } from './python.ts'
import type { Area, Connection, Event, GameMap, Grid, Link, Point, State, Token } from './state.ts'

export const DEFAULT_GRID: Grid = { type: 'square', size: 10, distance: 10, units: 'ft', snap: true }
/** The id and the `ref` of the one token of the whole party. */
export const PARTY_TOKEN = 'party'
export const TOKEN_KINDS = ['party', 'monster', 'npc', 'body'] as const

/** The part of a state that holds the maps: `State`, or the player's copy of it. */
interface MapState<M> {
  maps: Record<string, M>
  active_map: string | null
}

/** A map as a plugin or the Referee gives it: any field of the save format may be missing. */
export type MapData = Partial<Omit<GameMap, 'areas'>> & { areas?: Record<string, Partial<Area> & { name: string }> }

/**
 * Store a copy of `mapData` as map `mapId`, with the defaults of the save format for each missing field. A map and an
 * area with no `fog` start hidden. An area that starts explored makes its scenery known, as `setFog` does. It does
 * not change the active map.
 */
export function addMap(state: State, mapId: string, mapData: MapData): void {
  const data = pyCopy(mapData)
  const stored: GameMap = {
    name: data.name ?? mapId,
    source: data.source ?? { kind: 'referee' },
    fog: data.fog ?? 'hidden',
    facts: data.facts ?? {},
    record: data.record ?? null,
    stocker: data.stocker ?? null,
    ...(data.settlement ? { settlement: true } : {}),
    plugins: pyDict(Object.entries(data.plugins ?? {})),
    grid: { ...DEFAULT_GRID, ...data.grid },
    background: data.background ?? { kind: 'none' },
    ...('size' in data ? { size: data.size! } : {}),
    ...('ground' in data ? { ground: data.ground! } : {}),
    areas: pyDict(Object.entries(data.areas ?? {}).map(([id, a]) => [id, { ...a, fog: a.fog ?? 'hidden' }])),
    connections: data.connections ?? [],
    links: data.links ?? [],
    tokens: data.tokens ?? [],
  }
  state.maps[mapId] = stored
  const reached = reachedAreas(state, mapId)
  for (const [areaId, an] of Object.entries(stored.areas)) {
    if (an.fog === 'explored') revealScenery(stored, areaId, reached)
  }
}

/**
 * Make `mapId` the active map and known, and put the party token in `areaId`, which becomes explored. The party token
 * leaves the map it was on. Return what `exploreArea` returns.
 */
export function placeParty(state: State, mapId: string, areaId: string): [boolean, Event[]] {
  for (const other of Object.values(state.maps)) other.tokens = other.tokens.filter((t) => t.id !== PARTY_TOKEN)
  state.active_map = mapId
  const target = state.maps[mapId]!
  target.fog = 'known'
  target.tokens.push({ id: PARTY_TOKEN, kind: 'party', ref: PARTY_TOKEN, area: areaId, x: null, y: null })
  moveParty(state, areaId)
  return exploreArea(state, areaId)
}

/** Every map by id, empty before the first map. Change a map only through the helpers here. */
export function maps(state: State): PyDict<GameMap> {
  return state.maps
}

/** The map `mapId`, or undefined when there is no such map. */
export function findMap<M>(state: Pick<MapState<M>, 'maps'>, mapId: unknown): M | undefined {
  return typeof mapId === 'string' ? pyGet(state.maps, mapId) : undefined
}

export function activeMapId(state: Pick<State, 'active_map'>): string | null {
  return state.active_map
}

/** The map that the party is on. Call it only when `hasMap` is true. */
export function activeMap<M>(state: MapState<M>): M {
  return state.maps[state.active_map!]!
}

/** The stocker of map `mapId`, or of the active map when it is null. Null for no stocker or no such map. */
export function stocker(state: State, mapId: string | null = null): string | null {
  return findMap(state, mapId ?? state.active_map)?.stocker ?? null
}

/** True when map `mapId`, or the active map when it is null, is a settlement: a map where the party is safe. */
export function isSettlement(state: State, mapId: string | null = null): boolean {
  return findMap(state, mapId ?? state.active_map)?.settlement === true
}

/** True when the party stands on a map. */
export function hasMap(state: State): boolean {
  return state.active_map !== null && state.active_map !== undefined
}

/** Every area of the active map by id. Change an area only through the helpers here. */
export function areas(state: State): PyDict<Area> {
  return activeMap(state).areas
}

export function area(state: State, areaId: unknown): Area | undefined {
  const all = areas(state)
  return typeof areaId === 'string' && Object.hasOwn(all, areaId) ? all[areaId] : undefined
}

/** `hidden`, `known` or `explored`: what the player knows of `areaId` on the active map. */
export function fog(state: State, areaId: string): Area['fog'] {
  return areas(state)[areaId]!.fog
}

/**
 * Set `areaId` of the active map explored. Return whether it was not explored before, and the `area_known` events of
 * the scenery it makes known (`setFog`).
 */
export function exploreArea(state: State, areaId: string): [boolean, Event[]] {
  const first = fog(state, areaId) !== 'explored'
  return [first, setFog(state, activeMapId(state)!, areaId, 'explored')]
}

/**
 * Set the fog of `areaId` on map `mapId`, and return one `area_known` event for each area it makes known. An area that
 * becomes explored makes known each hidden area with no connection that touches it (ADR 0006). The event of an area
 * on a hidden map is hidden, so the player gets no card.
 */
export function setFog(state: State, mapId: string, areaId: string, value: Area['fog']): Event[] {
  const map = state.maps[mapId]!
  const before = map.areas[areaId]!.fog
  map.areas[areaId]!.fog = value
  if (value !== 'explored' || before === 'explored') return []
  return revealScenery(map, areaId, reachedAreas(state, mapId)).map((k) => ({
    type: 'area_known', map: mapId, area: k, text: `You can now see ${map.areas[k]!.name}.`,
    ...(map.fog === 'hidden' ? { hidden: true } : {}),
  }))
}

/**
 * The areas of map `mapId` that a connection or a link reaches, so the party can stand in them. A link reaches its
 * own area and its target area, which can be on another map.
 */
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
  const revealed: string[] = []
  if (!shape?.length) return revealed
  const tolerance = map.grid.size / 4
  for (const [otherId, other] of Object.entries(map.areas)) {
    if (connected.has(otherId) || other.fog !== 'hidden' || !other.shape?.length) continue
    if (touches(shape, other.shape, tolerance)) {
      other.fog = 'known'
      revealed.push(otherId)
    }
  }
  return revealed
}

export function partyToken(state: MapState<Pick<GameMap, 'tokens'>>): Token {
  return activeMap(state).tokens.find((t) => t.id === PARTY_TOKEN)!
}

/** The id of the area that holds the party token. */
export function partyArea(state: MapState<Pick<GameMap, 'tokens'>>): string {
  return partyToken(state).area
}

/** Put the party token at the `innerPoint` of `areaId` on the active map. It changes no fog; call `exploreArea` for that. */
export function moveParty(state: State, areaId: string): void {
  const token = partyToken(state)
  token.area = areaId
  const shape = areas(state)[areaId]!.shape
  ;[token.x, token.y] = shape?.length ? innerPoint(shape, activeMap(state).grid.size) : [null, null]
}

/** Put the party token at `point` in map units. It does not change the area of the token. */
export function setPartyPoint(state: State, point: Point): void {
  const token = partyToken(state)
  ;[token.x, token.y] = point
}

/** The area that holds the party token when `mapId` is the active map, else null. */
export function visibleArea(state: State, mapId: string): string | null {
  return hasMap(state) && mapId === activeMapId(state) ? partyArea(state) : null
}

/** The map id and the token with id `tokenId`, on any map, or null. */
export function findToken(state: State, tokenId: string): [string, Token] | null {
  for (const [mapId, map] of Object.entries(maps(state))) {
    const token = map.tokens.find((t) => t.id === tokenId)
    if (token !== undefined) return [mapId, token]
  }
  return null
}

/** Each monster and NPC token in `areaId` on the active map. */
export function tokensIn(state: State, areaId: string): Token[] {
  return activeMap(state).tokens.filter((t) => t.area === areaId && t.kind !== 'party' && t.kind !== 'body')
}

/**
 * Store a monster or NPC token on `mapId` with a new id and a free spot in its area, and return it. `token` holds
 * `kind`, `ref`, `area`, and `label` for a monster.
 */
export function addToken(state: State, mapId: string, token: Pick<Token, 'kind' | 'ref' | 'area' | 'label'>): Token {
  const map = state.maps[mapId]!
  const taken = new Set(Object.values(state.maps).flatMap((m) => m.tokens.map((t) => t.id)))
  let number = 1
  while (taken.has(`${token.kind}-${number}`)) number++
  const stored: Token = { ...token, id: `${token.kind}-${number}`, x: null, y: null }
  ;[stored.x, stored.y] = freeSpot(map, token.area, stored.id)
  map.tokens.push(stored)
  return stored
}

/** Put the token `tokenId` on a free spot in `areaId` of map `mapId`. The token must exist, on any map. */
export function moveToken(state: State, tokenId: string, mapId: string, areaId: string): void {
  const [, token] = findToken(state, tokenId)!
  const map = state.maps[mapId]!
  removeToken(state, tokenId)
  token.area = areaId
  ;[token.x, token.y] = freeSpot(map, areaId, tokenId)
  map.tokens.push(token)
}

export function removeToken(state: State, tokenId: string): void {
  for (const map of Object.values(maps(state))) map.tokens = map.tokens.filter((t) => t.id !== tokenId)
}

const RINGS: Point[] = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1], [2, 0], [-2, 0], [0, 2], [0, -2]]

/** A point inside the area, one grid space or more from the other tokens there and from its `innerPoint`, where the party stands. */
function freeSpot(map: GameMap, areaId: string, tokenId: string): [number, number] | [null, null] {
  const shape = map.areas[areaId]!.shape
  if (!shape?.length) return [null, null]
  const g = map.grid.size
  const [cx, cy] = innerPoint(shape, g)
  const others = map.tokens.filter((t) => t.area === areaId && t.id !== tokenId && t.x !== null) as (Token & { x: number; y: number })[]
  for (const [dx, dy] of RINGS) {
    const p: Point = [cx + dx * g, cy + dy * g]
    if (inShape(shape, p) && others.every((t) => Math.abs(p[0] - t.x) + Math.abs(p[1] - t.y) >= g)) return p
  }
  return [cx, cy]
}

/** The `[x, y, w, h]` box around every rectangle and polygon of the area shape, or null with no shape. */
export function areaBounds(an: Pick<Area, 'shape'>): [number, number, number, number] | null {
  const points: Point[] = []
  for (const part of an.shape ?? []) {
    if ('rect' in part) {
      const [x, y, w, h] = part.rect
      points.push([x, y], [x + w, y + h])
    } else {
      points.push(...part.poly)
    }
  }
  if (!points.length) return null
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)]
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

/** Each link of the active map out of `areaId`. */
export function areaLinks(state: State, areaId: string): Link[] {
  return activeMap(state).links.filter((link) => link.area === areaId)
}

/** `exits` without the connections whose secret door is not found. The party steps only through these. */
export function knownExits(state: State, areaId: string): [Connection, string][] {
  return exits(state, areaId).filter(([c]) => !secretUnfound(c.door))
}

/** `areaLinks` without the links whose secret door is not found. The party takes only these. */
export function knownLinks(state: State, areaId: string): Link[] {
  return areaLinks(state, areaId).filter((link) => !secretUnfound(link.door))
}

/** Add `newArea` to the active map. With no `fog` it is hidden. */
export function addArea(state: State, areaId: string, newArea: Partial<Area> & { name: string }): void {
  areas(state)[areaId] = { ...newArea, fog: newArea.fog ?? 'hidden' }
}

/** Add `connection` to the active map. */
export function connect(state: State, connection: Connection): void {
  activeMap(state).connections.push(connection)
}

/** The data that only `plugin` reads, on the active map. The player never sees it. */
export function pluginData(state: State, plugin: string): Record<string, unknown> {
  return (activeMap(state).plugins[plugin] ??= {})
}

/**
 * The maps of `state` with what the player may see of them (ADR 0006).
 *
 * It drops hidden maps, hidden areas, the description of each area that is not explored, plugin-only data, each
 * monster and NPC token outside the visible area, and each connection whose secret door is not found. It keeps any
 * other connection when one of its areas is explored, even when its other area is hidden, and shows its door as
 * `playerDoor`. Each kept connection between two areas with shapes gets a `gap`; its end at a hidden area stops one
 * grid space from the shown end, so the browser learns nothing of the hidden shape. It keeps a link in an area that
 * is not hidden, unless its secret door is not found, with its target only when the target map is not hidden, and
 * the target area only when it is not hidden.
 */
export function playerMaps(state: State): Record<string, PlayerMap> {
  const every = maps(state)
  const shown = pyDict<PlayerMap>()
  for (const [mapId, map] of Object.entries(every)) {
    if (map.fog === 'hidden') continue
    const visible = visibleArea(state, mapId)
    const { plugins: _plugins, ...rest } = map
    const areas = pyDict(Object.entries(map.areas).filter(([, a]) => a.fog !== 'hidden').map(([k, a]) => [k, playerArea(a)]))
    const explored = (areaId: string) => pyGet(map.areas, areaId)?.fog === 'explored'
    shown[mapId] = {
      ...rest,
      areas,
      connections: map.connections.filter((c) => (explored(c.a) || explored(c.b)) && !secretUnfound(c.door)).map((c) => playerConnection(c, map)),
      links: map.links.filter((link) => Object.hasOwn(areas, link.area) && !secretUnfound(link.door)).map((link) => playerLink(link, every)),
      tokens: map.tokens.filter((t) => t.kind === 'party' || t.area === visible),
    }
  }
  return shown
}

function playerArea(an: Area): Area {
  if (an.fog === 'explored') return an
  const { description: _description, ...rest } = an
  return rest
}

function playerLink({ target, door, ...rest }: Link, every: Record<string, GameMap>): PlayerLink {
  const shown = { ...rest, ...(door && { door: playerDoor(door) }) }
  const targetMap = target ? pyGet(every, target.map) : undefined
  if (!target || targetMap === undefined || targetMap.fog === 'hidden') return shown
  const knownArea = (pyGet(targetMap.areas, target.area)?.fog ?? 'hidden') !== 'hidden'
  return { ...shown, target: knownArea ? target : { map: target.map } }
}

/** `connection` with its `gap`, measured on the full map before its hidden areas are dropped, and its player door. */
function playerConnection(connection: Connection, map: GameMap): PlayerConnection {
  const { door, ...rest } = connection
  const found = playerGap(map, connection)
  return { ...rest, ...(door && { door: playerDoor(door) }), ...(found && { gap: found }) }
}

/** The gap of `connection` as the player view shows it, or null when one of its areas has no shape. Its end at a hidden area stops one grid space from the other end. */
export function playerGap(map: GameMap, connection: Connection): Gap | null {
  const shapeA = map.areas[connection.a]?.shape
  const shapeB = map.areas[connection.b]?.shape
  if (!shapeA?.length || !shapeB?.length) return null
  const found = gap(shapeA, shapeB, map.grid.size)
  if (map.areas[connection.a]!.fog === 'hidden') found.a = toward(found.b, found.a, map.grid.size)
  if (map.areas[connection.b]!.fog === 'hidden') found.b = toward(found.a, found.b, map.grid.size)
  return found
}
