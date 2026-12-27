/**
 * The Referee command `set_map`, ported from `mapedits.py`: one change to a stored map or to one of its areas
 * (ADR 0006).
 *
 *     {type: "set_map", map?: map id, change, reason, ...}
 *
 * `map` defaults to the active map. The changes and their fields:
 *
 *     fog          area?, fog: the fog of the area, or of the map with no `area`
 *     fact         key, value
 *     record       record: the name of the vault record of the map, or null
 *     add_area     area: {id, name, fog?, shape?, terrain?, features?, description?},
 *                  connections?: [{id, a, b, label?, door?}] that join the new area to the map
 *     add_link     link: {id, area, label, target?: {map, area}, at?, door?, time?: {amount, unit}}
 *     link_target  link: link id, target: {map, area} or null
 *     link_time    link: link id, time: {amount, unit} in a time unit of the ruleset, or null for an instant link
 *     remove_link  link: link id
 *     door         connection or link: its id, door: the door fields to set, each null to clear, or null for no door
 *     stocker      stocker: a registered stocker, or null
 *     settlement   settlement: true, which clears the stocker, or false, which leaves the map with none
 *
 * A card shows only what the player can see now: fog that becomes known on a known map, a new area that is not hidden
 * on a known map, and a door change in the visible area that changes the door the player sees. Every other change
 * returns a hidden event, so the player gets no card and the Referee log keeps it.
 */
import { duration } from '@solo-rpg/shared/duration'
import type { CommandFamily } from './command.ts'
import { wayKey, wayName, type Way } from '../doors.ts'
import { playerDoor, secretUnfound } from '../doorstate.ts'
import { doorProblems } from './doors.ts'
import { IllegalActionError } from '../errors.ts'
import { layOut, LayoutError } from '../geometry.ts'
import { AREA_KEYS, areaProblems, checkStocker, connectionProblems, linkData, linkProblems, linkTime } from './mapmake.ts'
import { activeMapId, findMap, isSettlement, maps, partyArea, setFog, visibleArea } from '../mapstate.ts'
import { checkHashable, pyDict, pyEquals, pyGet, pyList, pyOr, pyRepr, pyStr, pyStrip, truthy, type PyValue } from '../python.ts'
import type { Registry } from '../registry.ts'
import type { Area, Connection, Door, Event, GameMap, Link, ShapePart, State } from '../state.ts'
import { withArticle } from '../words.ts'

const MAP_FOGS = ['hidden', 'known'] as const
const AREA_FOGS = ['hidden', 'known', 'explored'] as const

type Dict = Record<string, unknown>
type Change = (state: State, mapId: string, map: GameMap, command: Dict, registry: Registry) => Dict

function isDict(value: unknown): value is Dict {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Apply one `set_map` change and return its `map_changed` event, then the `area_known` event of each area of scenery
 * that an explored area makes known.
 */
function setMap(state: State, command: Dict, registry: Registry): Event[] {
  const change = command.change
  if (!(CHANGES as unknown[]).includes(change)) {
    throw new IllegalActionError(`set_map change must be one of ${CHANGES.join(', ')}, got ${pyRepr(change)}`)
  }
  const reason = pyStrip(pyStr(pyOr(command.reason, '')))
  if (!reason) throw new IllegalActionError(`set_map ${change as string} needs a reason`)
  const mapId = pyOr(command.map, activeMapId(state))
  checkHashable(mapId)
  const map = findMap(state, mapId)
  if (map === undefined) {
    throw new IllegalActionError(`no map ${pyRepr(mapId)} (maps: ${Object.keys(maps(state)).join(', ') || 'none'})`)
  }
  const event = CHANGE_HANDLERS[change as string]!(state, mapId as string, map, command, registry)
  const then = (event.then ?? []) as Event[]
  delete event.then
  const changed = pyDict<unknown>([['type', 'map_changed'], ['change', change], ['map', mapId], ...Object.entries(event)])
  changed.reason = reason
  changed.text = `${event.text as string} Reason: ${reason}`
  return [changed as unknown as Event, ...then]
}

function unless(seen: boolean): Dict {
  return seen ? {} : { hidden: true }
}

function fog(state: State, mapId: string, map: GameMap, command: Dict): Dict {
  const value = command.fog
  const areaId = pyGet(command, 'area', null)
  if (areaId === null) {
    if (!(MAP_FOGS as readonly unknown[]).includes(value)) {
      throw new IllegalActionError(`the fog of a map must be one of ${MAP_FOGS.join(', ')}, got ${pyRepr(value)}`)
    }
    if (value === 'hidden' && mapId === activeMapId(state)) {
      throw new IllegalActionError(`map '${mapId}' cannot become hidden while the party is on it`)
    }
    map.fog = value as GameMap['fog']
    return { fog: value, text: `${map.name} is now ${value as string}.`, ...unless(value === 'known') }
  }
  const an = areaOf(map, mapId, areaId)
  if (!(AREA_FOGS as readonly unknown[]).includes(value)) {
    throw new IllegalActionError(`the fog of an area must be one of ${AREA_FOGS.join(', ')}, got ${pyRepr(value)}`)
  }
  if (value === 'hidden' && an.fog === 'explored') {
    throw new IllegalActionError(`area '${areaId as string}' is explored, so it cannot become hidden`)
  }
  const scenery = setFog(state, mapId, areaId as string, value as Area['fog'])
  const seen = value === 'known' && map.fog !== 'hidden'
  return {
    area: areaId, fog: value, text: `${an.name}, on ${map.name}, is now ${value as string}.`, then: scenery, ...unless(seen),
  }
}

function fact(_state: State, _mapId: string, map: GameMap, command: Dict, registry: Registry): Dict {
  const key = pyStrip(pyStr(pyOr(command.key, '')))
  if (!key) throw new IllegalActionError('a fact change needs a key, for example ose.dungeon_level')
  const value = pyGet(command, 'value', null)
  const [problem] = registry.factProblems({ [key]: value })
  if (problem !== undefined) throw new IllegalActionError(problem)
  map.facts[key] = value
  return { key, value, text: `The fact ${key} of ${map.name} is now ${pyRepr(value)}.`, hidden: true }
}

function record(_state: State, _mapId: string, map: GameMap, command: Dict): Dict {
  const given = pyGet(command, 'record', null)
  if (given !== null && !(typeof given === 'string' && pyStrip(given))) {
    throw new IllegalActionError('the record of a map is the name of a vault record, or null for none')
  }
  map.record = given ? pyStrip(given) : null
  const told = given ? `is now [[${map.record}]]` : 'is now none'
  return { record: map.record, text: `The record of ${map.name} ${told}.`, hidden: true }
}

function stocker(state: State, mapId: string, map: GameMap, command: Dict, registry: Registry): Dict {
  const named = pyGet(command, 'stocker', null)
  checkStocker(named, Object.keys(registry.stockers), isSettlement(state, mapId))
  map.stocker = named as string | null
  return { stocker: named, text: `The stocker of ${map.name} is now ${pyStr(pyOr(named, 'none'))}.`, hidden: true }
}

function settlement(_state: State, _mapId: string, map: GameMap, command: Dict): Dict {
  const value = pyGet(command, 'settlement', null)
  if (typeof value !== 'boolean') throw new IllegalActionError(`settlement must be true or false, got ${pyRepr(value)}`)
  if (value) {
    map.settlement = true
    map.stocker = null
  } else {
    delete map.settlement
  }
  return { settlement: value, text: `${map.name} is ${value ? 'now' : 'no longer'} a settlement.`, hidden: true }
}

function addArea(_state: State, mapId: string, map: GameMap, command: Dict): Dict {
  const raw = command.area
  if (!isDict(raw)) {
    throw new IllegalActionError('add_area needs an area {id, name, fog?, shape?, terrain?, features?, description?}')
  }
  const areaId = pyStr(pyOr(raw.id, ''))
  const fresh = pyDict<unknown>(AREA_KEYS.filter((key) => Object.hasOwn(raw, key)).map((key) => [key, raw[key]]))
  if (!Object.hasOwn(fresh, 'fog')) fresh.fog = 'hidden'
  const joins = pyList(pyOr(command.connections, [])).filter(isDict)
  const changedAreas = pyDict<unknown>(Object.entries(map.areas))
  changedAreas[areaId] = fresh
  const changed = pyDict<unknown>(Object.entries(map))
  changed.areas = changedAreas
  changed.connections = [...map.connections, ...joins]
  const problems: string[] = []
  if (!areaId) problems.push('the new area has no id')
  else if (Object.hasOwn(map.areas, areaId)) problems.push(`area id '${areaId}' is taken on map '${mapId}'; pick another id`)
  problems.push(...areaProblems(areaId, fresh, (map.size ?? null)))
  const before = connectionProblems(map as unknown as Dict)
  problems.push(...connectionProblems(changed).filter((p) => !before.includes(p)))
  for (const c of joins) {
    if (!pyEquals(areaId, c.a as PyValue) && !pyEquals(areaId, c.b as PyValue)) {
      problems.push(`connection '${pyStr(pyGet(c, 'id', null))}' does not join the new area`)
    }
  }
  if (!truthy(fresh.shape as PyValue) && !truthy(map.size)) {
    problems.push(`map '${mapId}' has no size, so the engine cannot lay the area out; give it a shape`)
  }
  refuse(`area ${pyRepr(areaId)} was not added`, problems)
  if (!truthy(fresh.shape as PyValue)) {
    const fixed = pyDict<ShapePart[]>(Object.entries(map.areas).filter(([, a]) => truthy(a.shape as PyValue)).map(([k, a]) => [k, a.shape!]))
    const links = (changed.connections as Dict[]).map((c) => [c.a, c.b] as [string, string])
    let shapes
    try {
      shapes = layOut(map.size!, fixed, [areaId], links)
    } catch (error) {
      if (!(error instanceof LayoutError)) throw error
      throw new IllegalActionError(`area ${pyRepr(areaId)} was not added: ${error.message}; give it a shape`)
    }
    fresh.shape = shapes[areaId]
  }
  map.areas[areaId] = fresh as unknown as Area
  map.connections.push(...(joins as unknown as Connection[]))
  const seen = fresh.fog !== 'hidden' && map.fog !== 'hidden'
  return {
    area: areaId, connections: joins.map((c) => c.id), shape: fresh.shape,
    text: `${pyStr(fresh.name)} appears on ${map.name}.`, ...unless(seen),
  }
}

function addLink(state: State, mapId: string, map: GameMap, command: Dict, registry: Registry): Dict {
  const raw = command.link
  if (!isDict(raw)) throw new IllegalActionError('add_link needs a link {id, area, label, target?, at?, door?, time?}')
  const link = linkData(raw, registry.timeUnits)
  checkLinks(state, mapId, map, [...map.links, link], `link ${pyRepr(pyGet(link, 'id', null))} was not added`)
  map.links.push(link as unknown as Link)
  return { link: link.id, text: `In ${map.areas[link.area as string]!.name}, ${withArticle(pyStr(link.label))} appears.`, hidden: true }
}

function linkTarget(state: State, mapId: string, map: GameMap, command: Dict): Dict {
  const link = linkOf(map, mapId, pyGet(command, 'link', null))
  const target = pyGet(command, 'target', null)
  const changed = map.links.map((k) => {
    if (k !== link) return k
    const copy = pyDict<unknown>(Object.entries(k))
    copy.target = target
    return copy
  })
  checkLinks(state, mapId, map, changed, `the target of link '${link.id}' was not set`)
  link.target = truthy(target as PyValue) ? pyDict(Object.entries(target as Dict)) as unknown as Link['target'] : null
  const where = truthy(target as PyValue) ? `${pyStr((target as Dict).map)}/${pyStr((target as Dict).area)}` : 'no map'
  return { link: link.id, target: link.target, text: `The ${link.label} now leads to ${where}.`, hidden: true }
}

function setLinkTime(_state: State, mapId: string, map: GameMap, command: Dict, registry: Registry): Dict {
  const link = linkOf(map, mapId, pyGet(command, 'link', null))
  const given = pyGet(command, 'time', null)
  if (given === null) delete link.time
  else link.time = linkTime(given, registry.timeUnits)
  const time = link.time ?? null
  return { link: link.id, time, text: `The ${link.label} now takes ${time === null ? 'no time' : duration(time)}.`, hidden: true }
}

function removeLink(_state: State, mapId: string, map: GameMap, command: Dict): Dict {
  const link = linkOf(map, mapId, pyGet(command, 'link', null))
  map.links.splice(map.links.indexOf(link), 1)
  return { link: link.id, text: `The ${link.label} is gone from ${map.name}.`, hidden: true }
}

function door(state: State, mapId: string, map: GameMap, command: Dict): Dict {
  let way: Way
  let owner: string
  let areas: string[]
  if (Object.hasOwn(command, 'link')) {
    const link = linkOf(map, mapId, command.link)
    way = link
    owner = `link '${pyStr(command.link)}'`
    areas = [link.area]
  } else {
    const wanted = pyGet(command, 'connection', null)
    const found = map.connections.find((c) => pyEquals(c.id, wanted as PyValue))
    if (found === undefined) throw new IllegalActionError(`map '${mapId}' has no connection ${pyRepr(wanted)}`)
    way = found
    owner = `connection '${found.id}'`
    areas = [found.a, found.b]
  }
  const fields = pyGet(command, 'door', null)
  if (fields !== null && !isDict(fields)) {
    throw new IllegalActionError('door needs the door fields to set, {state?, secret?, trap?, lock_known?}, or null for no door')
  }
  const before = seenDoor(way)
  let changed: Door | null = null
  if (fields !== null) {
    const merged = pyDict<unknown>(Object.entries((way.door ?? {}) as Dict))
    for (const [key, value] of Object.entries(fields)) merged[key] = value
    for (const key of Object.keys(merged)) if (merged[key] === null) delete merged[key]
    changed = merged as unknown as Door
    refuse(`the door of ${owner} was not changed`, doorProblems(owner, changed))
    way.door = changed
  } else {
    delete way.door
  }
  const seen = areas.includes(visibleArea(state, mapId) as string) && !pyEquals(seenDoor(way) as PyValue, before as PyValue)
  const name = seen ? `The ${wayName(state, way, partyArea(state))}` : `The door of ${owner}`
  const told = changed ? `is now ${playerDoor(changed).state}` : 'is now an open way with no door'
  // A card goes to the browser, so it carries only the door the player sees; a hidden event keeps the whole door.
  const shown = seen && changed ? playerDoor(changed) : changed
  return { ...wayKey(way), door: shown, text: `${name} ${told}.`, ...unless(seen) }
}

/** What the player sees of the door of `way`: null for an unfound secret door, else its player door, or "none". */
function seenDoor(way: Way): unknown {
  const shut = way.door
  if (secretUnfound(shut)) return null
  return truthy(shut as unknown as PyValue) ? playerDoor(shut!) : 'none'
}

const CHANGE_HANDLERS: Record<string, Change> = {
  fog, fact, record, add_area: addArea, add_link: addLink, link_target: linkTarget, link_time: setLinkTime,
  remove_link: removeLink, door, settlement, stocker,
}
export const CHANGES = Object.keys(CHANGE_HANDLERS)

function linkOf(map: GameMap, mapId: string, linkId: unknown): Link {
  const found = map.links.find((k) => pyEquals(k.id, linkId as PyValue))
  if (found === undefined) {
    const known = map.links.map((k) => k.id).join(', ') || 'none'
    throw new IllegalActionError(`map '${mapId}' has no link ${pyRepr(linkId)} (links: ${known})`)
  }
  return found
}

/** Refuse `links` as the links of `map` when they add a structure problem that the stored links do not have. */
function checkLinks(state: State, mapId: string, map: GameMap, links: unknown[], what: string): void {
  const before = linkProblems(state, mapId, map as unknown as Dict)
  const changed = pyDict<unknown>(Object.entries(map))
  changed.links = links
  refuse(what, linkProblems(state, mapId, changed).filter((p) => !before.includes(p)))
}

function refuse(what: string, problems: string[]): void {
  if (problems.length) throw new IllegalActionError(`${what}: ${problems.join('; ')}`)
}

function areaOf(map: GameMap, mapId: string, areaId: unknown): Area {
  checkHashable(areaId)
  if (typeof areaId !== 'string' || !Object.hasOwn(map.areas, areaId)) {
    throw new IllegalActionError(`map '${mapId}' has no area ${pyRepr(areaId)} (areas: ${Object.keys(map.areas).join(', ')})`)
  }
  return map.areas[areaId]!
}

export const mapEditCommands: CommandFamily = {
  set_map: ({ state, command, registry }) => setMap(state, command, registry),
}
