/**
 * The map commands of the Referee, ported from `mapmake.py`: `make_map` stores a new hidden map, and `place_party` puts
 * the party on a map with no link.
 *
 *     {type: "make_map", source: "referee", map, name, reason, size: [width, height], facts?, grid?, ground?,
 *      areas: [area], connections: [{id, a, b, label?}], links?: [{id, area, label, target?: {map, area}, at?: [x, y],
 *      time?: {amount, unit}}], stocker?: str | null, settlement?: bool}
 *
 * where an area is `{id, name, fog?, shape?, terrain?, features?, description?}`. Source `generator` runs a registered
 * `make` procedure; `generators.ts` describes its command. The engine checks only the structure (ADR 0006) and lays out
 * each area that has no shape.
 */
import type { CommandFamily } from './command.ts'
import { doorProblems } from './doors.ts'
import { IllegalActionError, StockerError } from '../errors.ts'
import { generatorMap } from '../generators.ts'
import { box, layOut, LayoutError } from '../geometry.ts'
import { activeMapId, addMap, DEFAULT_GRID, findMap, maps, placeParty as putParty, reachedAreas, type MapData } from '../mapstate.ts'
import { checkHashable, pyDict, pyDictOf, pyEquals, pyFormatG, pyGet, pyList, pyOr, pyRepr, pyStr, pyStrip, truthy, type PyDict, type PyValue } from '../python.ts'
import type { CommandContext, Registry } from '../registry.ts'
import { noRoll, type Event, type ShapePart, type State } from '../state.ts'
import { amountSeconds, type TimeUnit } from '../time.ts'

export const FOGS = ['hidden', 'known', 'explored'] as const
export const GRID_TYPES = ['square', 'none'] as const
export const AREA_KEYS = ['name', 'fog', 'shape', 'terrain', 'features', 'description'] as const

/** The one outcome of a `place_party` card, which the engine registers. */
export const PLACE_OUTCOMES: PyDict<PyValue>[] = [pyDict([['id', 'placed'], ['label', 'Party placed'], ['tone', 'mixed']])]

type Dict = Record<string, unknown>

function isDict(value: unknown): value is Dict {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Python's `dict.get(key)` on a value that must be a dict. */
function get(dict: unknown, key: string): unknown {
  if (!isDict(dict)) throw new TypeError(`'${pyTypeOf(dict)}' object has no attribute 'get'`)
  return pyGet(dict, key)
}

function pyTypeOf(value: unknown): string {
  if (value === null || value === undefined) return 'NoneType'
  if (Array.isArray(value)) return 'list'
  if (typeof value === 'string') return 'str'
  if (typeof value === 'boolean') return 'bool'
  if (typeof value === 'number') return Number.isInteger(value) ? 'int' : 'float'
  return 'dict'
}

/**
 * Store the map of a `make_map` command, from source `referee` or from a `make` procedure of `registry`. A command with
 * no `stocker` key gets `registry.defaultStocker`, or none on a settlement. Throws `StockerError` as `checkStocker` does.
 * The `map_made` event names the entrance area of a generator map, and null for a map made by hand.
 */
export function makeMap(state: State, command: Dict, registry: Registry, ctx: CommandContext | null = null): Event[] {
  const reason = reasonOf(command, 'make_map')
  const source = command.source
  const mapId = pyStr(pyOr(command.map, ''))
  let entrance: unknown = null
  let mapData: PyDict<PyValue>
  let problems: string[]
  if (source === 'referee') {
    ;[mapData, problems] = refereeMap(command, registry.timeUnits)
  } else if (source === 'generator' && ctx !== null) {
    ;[mapData, entrance, problems] = generatorMap(command, registry.makeProcedures, ctx)
  } else {
    throw new IllegalActionError(`make_map cannot make a map from source ${pyRepr(source)}; use source 'referee' or 'generator'`)
  }
  problems.push(...registry.factProblems(mapData.facts as PyDict<PyValue>))
  const settlement = truthy(mapData.settlement)
  if (Object.hasOwn(command, 'stocker')) mapData.stocker = (command.stocker ?? null) as PyValue
  else mapData.stocker = settlement ? null : registry.defaultStocker(source === 'generator' ? pyStr(command.plugin) : null)
  checkStocker(mapData.stocker, Object.keys(registry.stockers), settlement)
  const laidOut = storeMap(state, mapId, mapData, problems)
  const name = mapData.name
  const by = source === 'generator' ? ` with ${pyStr(command.plugin)}/${pyStr(command.procedure)}` : ''
  return [{
    type: 'map_made',
    map: mapId,
    name,
    source: source,
    entrance,
    laid_out: laidOut,
    reason,
    hidden: true,
    text: `The Referee made the hidden map ${pyStr(name)} (${mapId})${by}. Reason: ${reason}`,
  }]
}

/** The save-format map of a `make_map` command, with no stocker, and each repeated or missing area id. */
export function refereeMap(command: Dict, units: readonly TimeUnit[]): [PyDict<PyValue>, string[]] {
  const problems: string[] = []
  const areas = pyDict<PyValue>()
  pyList(pyOr(command.areas, [])).forEach((raw, index) => {
    const areaId = isDict(raw) ? pyStr(pyOr(raw.id, '')) : ''
    if (!areaId) problems.push(`area ${index + 1} has no id`)
    else if (Object.hasOwn(areas, areaId)) problems.push(`area id '${areaId}' is used twice; give each area its own id`)
    else areas[areaId] = pick(raw as Dict, AREA_KEYS)
  })
  const mapData = pyDict<PyValue>([
    ['name', pyStr(pyOr(command.name, ''))],
    ['source', pyDict([['kind', 'referee']])],
    ['facts', pyDictOf(pyOr(command.facts, pyDict()))],
    ['grid', pyDict([...Object.entries(DEFAULT_GRID), ...mapping(pyOr(command.grid, pyDict()))])],
    ['size', (command.size ?? null) as PyValue],
  ])
  if (truthy(command.ground as PyValue)) mapData.ground = command.ground as PyValue
  if (truthy(command.settlement as PyValue)) mapData.settlement = true
  mapData.areas = areas
  mapData.connections = pyList(pyOr(command.connections, [])).filter(isDict).map((c) => pick(c, ['id', 'a', 'b', 'label', 'door']))
  mapData.links = pyList(pyOr(command.links, [])).filter(isDict).map((k) => linkData(k, units))
  return [mapData, problems]
}

/** The save-format link of `raw`, a link as the Referee gives it, with `time` as `{amount, unit}`. */
export function linkData(raw: Dict, units: readonly TimeUnit[]): PyDict<PyValue> {
  const link = pick(raw, ['id', 'area', 'label', 'at', 'door'])
  link.target = (pyGet(raw, 'target') ?? null) as PyValue
  const time = pyGet(raw, 'time') ?? null
  if (time !== null) link.time = linkTime(time, units)
  return link
}

/** The seconds of `time`, the `{amount, unit}` that the Referee gives a link. */
export function linkTime(time: unknown, units: readonly TimeUnit[]): number {
  if (!isDict(time)) throw new IllegalActionError(`the time of a link is {amount, unit}, got ${pyRepr(time)}`)
  const seconds = amountSeconds(units, time)
  if (seconds <= 0) throw new IllegalActionError(`the time of a link is a positive amount, got ${pyRepr(time.amount)}`)
  return seconds
}

/** The entries of `value` for a `{**value}` spread, which Python refuses for anything but a dict. */
function mapping(value: unknown): [string, PyValue][] {
  if (!isDict(value)) throw new TypeError(`'${pyTypeOf(value)}' object is not a mapping`)
  return Object.entries(value as Record<string, PyValue>)
}

function pick(raw: Dict, keys: readonly string[]): PyDict<PyValue> {
  return pyDict(keys.filter((key) => Object.hasOwn(raw, key)).map((key) => [key, raw[key] as PyValue]))
}

/** Throw `StockerError` unless `name` is null, or a registered stocker in `stockers` for a map that is not a settlement. */
export function checkStocker(name: unknown, stockers: readonly string[], settlement: boolean): void {
  if (name === null || name === undefined) return
  if (settlement) throw new StockerError(`a settlement has no stocker, because the party is safe there; got ${pyRepr(name)}`)
  checkHashable(name)
  if (typeof name === 'string' && stockers.includes(name)) return
  throw new StockerError(
    `${pyRepr(name)} is not a registered stocker (stockers: ${stockers.join(', ') || 'none'}); name one, or null for none`,
  )
}

/**
 * Each structure problem of a save-format map, in words the Referee can act on. Empty when it is sound. It checks
 * unique ids, connections and links that name real areas, door states, and shapes inside the map bounds. A link target
 * names an area of a stored map or of `mapData` itself.
 */
export function checkMap(state: State, mapId: string, mapData: Dict): string[] {
  const problems: string[] = []
  if (!mapId) problems.push('the map needs an id')
  else if (Object.hasOwn(maps(state), mapId)) problems.push(`map id '${mapId}' is taken; pick another id`)
  if (!truthy(get(mapData, 'name') as PyValue)) problems.push('the map needs a name')
  const grid = pyOr(get(mapData, 'grid'), pyDict())
  const gridType = get(grid, 'type')
  if (!(GRID_TYPES as readonly unknown[]).includes(gridType)) {
    problems.push(`grid type must be one of ${GRID_TYPES.join(', ')}, got ${pyRepr(gridType)}`)
  }
  if (!positive(get(grid, 'size'))) problems.push('grid size must be a positive number of map units per grid space')
  let size = get(mapData, 'size') as [number, number] | null
  if (!(Array.isArray(size) && size.length === 2 && size.every(positive))) {
    problems.push('the map needs a size: [width, height] in map units, both positive')
    size = null
  }
  const areas = pyOr(get(mapData, 'areas'), pyDict()) as Dict
  if (!truthy(areas as PyValue)) problems.push('the map needs at least one area')
  for (const [areaId, an] of Object.entries(areas)) problems.push(...areaProblems(areaId, an as Dict, size))
  return [...problems, ...connectionProblems(mapData), ...linkProblems(state, mapId, mapData)]
}

/** Each problem of the connections of `mapData`: a missing or repeated id, an area it does not have, a bad door. */
export function connectionProblems(mapData: Dict): string[] {
  const problems: string[] = []
  const areas = pyOr(get(mapData, 'areas'), pyDict()) as Dict
  const seen = new Set<string>()
  for (const connection of pyList(pyOr(get(mapData, 'connections'), [])) as Dict[]) {
    const connectionId = pyStr(pyOr(get(connection, 'id'), ''))
    if (!connectionId) {
      problems.push(`a connection between ${pyRepr(connection.a)} and ${pyRepr(connection.b)} has no id`)
    } else if (seen.has(connectionId)) {
      problems.push(`connection id '${connectionId}' is used twice; give each connection its own id`)
    }
    seen.add(connectionId)
    for (const end of ['a', 'b']) {
      if (!hasKey(areas, connection[end])) {
        problems.push(`connection '${connectionId}' names area ${pyRepr(connection[end])}, which the map does not have`)
      }
    }
    if (Object.hasOwn(connection, 'door')) problems.push(...doorProblems(`connection '${connectionId}'`, connection.door))
    if (pyEquals(connection.a as PyValue, connection.b as PyValue) && hasKey(areas, connection.a)) {
      problems.push(`connection '${connectionId}' joins area '${pyStr(connection.a)}' to itself`)
    }
  }
  return problems
}

/** Python's `key in dict`, which throws `TypeError` for a list or a dict. */
function hasKey(dict: Dict, key: unknown): boolean {
  checkHashable(key)
  return typeof key === 'string' && Object.hasOwn(dict, key)
}

/** Each problem of the links of `mapData`, the map `mapId`. A target names an area of a stored map or of `mapData`. */
export function linkProblems(state: State, mapId: string, mapData: Dict): string[] {
  const problems: string[] = []
  const areas = pyOr(get(mapData, 'areas'), pyDict()) as Dict
  const seen = new Set<string>()
  for (const link of pyList(pyOr(get(mapData, 'links'), [])) as Dict[]) {
    const linkId = pyStr(pyOr(get(link, 'id'), ''))
    if (!linkId) problems.push(`a link in area ${pyRepr(link.area)} has no id`)
    else if (seen.has(linkId)) problems.push(`link id '${linkId}' is used twice; give each link its own id`)
    seen.add(linkId)
    if (!truthy(link.label as PyValue)) problems.push(`link '${linkId}' needs a label, for example "stairs down"`)
    if (Object.hasOwn(link, 'at') && !numberPair(link.at)) {
      problems.push(`link '${linkId}' has an \`at\` point ${pyRepr(link.at)}; use [x, y] in map units`)
    }
    if (Object.hasOwn(link, 'door')) problems.push(...doorProblems(`link '${linkId}'`, link.door))
    if (!hasKey(areas, link.area)) problems.push(`link '${linkId}' is in area ${pyRepr(link.area)}, which the map does not have`)
    const target = link.target ?? null
    if (target === null) continue
    if (!isDict(target)) {
      problems.push(`link '${linkId}' needs a target {map, area} or null, got ${pyRepr(target)}`)
      continue
    }
    const targetMap = target.map
    let targetAreas: Dict | undefined
    if (pyEquals(targetMap as PyValue, mapId)) targetAreas = areas
    else {
      checkHashable(targetMap)
      targetAreas = findMap(state, targetMap)?.areas
    }
    if (targetAreas === undefined) {
      problems.push(`link '${linkId}' leads to map ${pyRepr(targetMap)}, which does not exist`)
    } else if (!hasKey(targetAreas, target.area)) {
      problems.push(`link '${linkId}' leads to area ${pyRepr(target.area)}, which map ${pyRepr(targetMap)} does not have`)
    }
  }
  return problems
}

/**
 * Check `mapData`, lay out each area with no shape, and store it as hidden map `mapId`. Throws `IllegalActionError`
 * that lists every problem, `problems` first, and stores nothing. Returns the ids of the areas that the engine laid out.
 */
export function storeMap(state: State, mapId: string, mapData: PyDict<PyValue>, problems: string[] = []): string[] {
  const found = [...problems, ...checkMap(state, mapId, mapData)]
  if (found.length) {
    throw new IllegalActionError(`the map ${pyRepr(mapId || pyGet(mapData, 'name'))} was not made: ${found.join('; ')}`)
  }
  const areas = mapData.areas as Record<string, Dict>
  const free = Object.keys(areas).filter((id) => !truthy(pyGet(areas[id]!, 'shape') as PyValue))
  let stored = mapData
  if (free.length) {
    const fixed = pyDict(Object.entries(areas).filter(([, a]) => truthy(pyGet(a, 'shape') as PyValue)).map(([id, a]) => [id, a.shape as ShapePart[]]))
    const links = (mapData.connections as Dict[]).map((c) => [c.a, c.b] as [string, string])
    let shapes: PyDict<ShapePart[]>
    try {
      shapes = layOut(mapData.size as [number, number], fixed, free, links)
    } catch (error) {
      if (!(error instanceof LayoutError)) throw error
      throw new IllegalActionError(`the map ${pyRepr(mapId)} was not made: ${error.message}; give those areas shapes or make the map bigger`)
    }
    stored = pyDict(Object.entries(mapData))
    stored.areas = pyDict(Object.entries(areas).map(([id, a]) => {
      if (!Object.hasOwn(shapes, id)) return [id, a as PyValue]
      const shaped = pyDict(Object.entries(a as Record<string, PyValue>))
      shaped.shape = shapes[id]
      return [id, shaped]
    }))
  }
  const hidden = pyDict(Object.entries(stored))
  hidden.fog = 'hidden'
  addMap(state, mapId, hidden as unknown as MapData)
  return free
}

export function placeParty(state: State, command: Dict): Event[] {
  const reason = reasonOf(command, 'place_party')
  if (truthy(state.combat as PyValue)) throw new IllegalActionError('the party cannot be placed during combat; end the combat first')
  const mapId = command.map
  const known = maps(state)
  if (!hasKey(known, mapId)) {
    throw new IllegalActionError(`no map ${pyRepr(mapId)} (maps: ${Object.keys(known).join(', ') || 'none'})`)
  }
  const target = known[mapId as string]!
  const areaId = command.area
  if (!hasKey(target.areas, areaId)) {
    throw new IllegalActionError(`map '${mapId as string}' has no area ${pyRepr(areaId)} (areas: ${Object.keys(target.areas).join(', ')})`)
  }
  if (!reachedAreas(state, mapId as string).has(areaId as string)) {
    throw new IllegalActionError(
      `area '${areaId as string}' has no connection or link, so the party cannot stand there; pick an area that a connection or a link reaches`,
    )
  }
  const from = activeMapId(state)
  const [, scenery] = putParty(state, mapId as string, areaId as string)
  const did = `The party is at ${target.areas[areaId as string]!.name}, on ${target.name}`
  return [{
    type: 'mechanics', procedure: 'place_party', outcome: 'placed', ...noRoll(),
    reason, map: mapId, from_map: from, area: areaId, text: `${did}. Reason: ${reason}`,
  }, ...scenery]
}

function reasonOf(command: Dict, tool: string): string {
  const reason = pyStrip(pyStr(pyOr(command.reason, '')))
  if (!reason) throw new IllegalActionError(`${tool} needs a reason`)
  return reason
}

function positive(value: unknown): boolean {
  return typeof value === 'number' && value > 0
}

function numberPair(value: unknown): boolean {
  return Array.isArray(value) && value.length === 2 && value.every((n) => typeof n === 'number')
}

/**
 * Each problem of the area `areaId`: no name, a bad fog, a bad shape or feature, a shape outside `size` when it is
 * given.
 */
export function areaProblems(areaId: string, an: Dict, size: [number, number] | null): string[] {
  const problems: string[] = []
  if (!truthy(get(an, 'name') as PyValue)) problems.push(`area '${areaId}' needs a name`)
  const fog = Object.hasOwn(an, 'fog') ? an.fog : 'hidden'
  if (!FOGS.some((f) => pyEquals(f, fog as PyValue))) {
    problems.push(`area '${areaId}' fog must be one of ${FOGS.join(', ')}, got ${pyRepr(pyGet(an, 'fog'))}`)
  }
  const shape = pyList(pyOr(an.shape, []))
  const bad = shape.filter((part) => !partOk(part))
  if (bad.length) {
    problems.push(
      `area '${areaId}' has a bad shape part ${pyRepr(bad[0])}; use {"rect": [x, y, w, h]} with w and h above 0, ` +
        'or {"poly": [[x, y], ...]} with at least 3 points',
    )
  } else if (shape.length && size !== null) {
    const [x0, y0, x1, y1] = box(shape as ShapePart[])
    if (x0 < 0 || y0 < 0 || x1 > size[0] || y1 > size[1]) {
      const g = pyFormatG
      problems.push(
        `area '${areaId}' reaches (${g(x0)}, ${g(y0)}) to (${g(x1)}, ${g(y1)}), outside the map bounds ` +
          `${g(size[0])} x ${g(size[1])}; move it inside or make the map bigger`,
      )
    }
  }
  for (const feature of pyList(pyOr(an.features, []))) {
    if (!(isDict(feature) && truthy(feature.label as PyValue) && numberPair(pyGet(feature, 'at')))) {
      problems.push(`area '${areaId}' has a feature ${pyRepr(feature)} that needs a label and an \`at\` point [x, y]`)
    }
  }
  return problems
}

function partOk(part: unknown): boolean {
  if (!isDict(part)) return false
  if (Object.hasOwn(part, 'rect')) {
    const rect = part.rect
    return Array.isArray(rect) && rect.length === 4 && numberPair(rect.slice(0, 2)) && positive(rect[2]) && positive(rect[3])
  }
  if (Object.hasOwn(part, 'poly')) {
    const poly = part.poly
    return Array.isArray(poly) && poly.length >= 3 && poly.every(numberPair)
  }
  return false
}

export const mapMakeCommands: CommandFamily = {
  make_map: ({ state, command, registry, context }) => makeMap(state, command, registry, context),
  place_party: ({ state, command }) => placeParty(state, command),
}
