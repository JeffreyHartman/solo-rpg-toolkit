/**
 * Doors on connections and links (ADR 0006): the ways out of an area and their names, and the search for hidden doors and
 * traps. The door shape and what the player sees of it are in `doorstate.ts`, and the `door` command and the door rules
 * in `commands/doors.ts`.
 *
 * The functions here take the way itself, so a link door works like a connection door.
 */
import { duration } from '@solo-rpg/shared/duration'
import { openWay, secretUnfound } from './doorstate.ts'
import { activeMapId, area, areaBounds, areaLinks, exits, findMap, hasMap, knownExits, knownLinks, partyArea } from './mapstate.ts'
import { byCodePoint } from './python.ts'
import type { Area, Connection, Event, Link, State } from './state.ts'

/** A connection or a link, which can carry a `door`. */
export type Way = Connection | Link

/** How a command, an event or plugin data names a way: `{link: id}` or `{connection: id}`. */
export type WayKey = { link: string } | { connection: string }

/**
 * The name of `way` as the party sees it from `areaId` on the active map: its label, else its side of the area with
 * "door" or "passage". Of the known ways out with one name, each to an area that the player knows adds "(to <area>)",
 * and those that still share a name get a number in the order of their ids.
 */
export function wayName(state: State, way: Way, areaId: string): string {
  // `way` is no known way when `set_map` has just hidden its secret door.
  const ways = new Set([way, ...knownWays(state, areaId)])
  const name = plainName(state, way, areaId)
  const alike = [...ways].filter((other) => plainName(state, other, areaId) === name)
  if (alike.length === 1) return name
  const longName = nameWithArea(state, way, areaId)
  const same = alike.filter((other) => nameWithArea(state, other, areaId) === longName)
  if (same.length === 1) return longName
  return `${longName} ${same.sort((a, b) => byCodePoint(a.id, b.id)).indexOf(way) + 1}`
}

/**
 * The connections and links out of `areaId` on the active map that take the party to another area now: with no door or an
 * open one, and for a link, with a target.
 */
export function openWays(state: State, areaId: string): Way[] {
  return knownWays(state, areaId).filter((way) => openWay(way.door) && !('area' in way && !way.target))
}

/**
 * The name of the area that `way` leads to from `areaId`, or null when the player does not know the area or another
 * way out leads to an area of that name.
 */
export function farAreaName(state: State, way: Way, areaId: string): string | null {
  const name = knownFarArea(state, way, areaId)?.name
  const alike = knownWays(state, areaId).filter((other) => knownFarArea(state, other, areaId)?.name === name)
  return name === undefined || alike.length > 1 ? null : name
}

/** Where `way` leads from `areaId`: its `farAreaName`, else "the" and the `wayName`. */
export function destinationName(state: State, way: Way, areaId: string): string {
  return farAreaName(state, way, areaId) ?? `the ${wayName(state, way, areaId)}`
}

/** The travel time of `way` at the end of an action label, such as " (4 hours)", or "" for a way that takes none. */
export function travelNote(way: Way): string {
  return 'area' in way && way.time ? ` (${duration(way.time)})` : ''
}

function knownWays(state: State, areaId: string): Way[] {
  return [...knownExits(state, areaId).map(([c]) => c), ...knownLinks(state, areaId)]
}

function plainName(state: State, way: Way, areaId: string): string {
  if (way.label) return way.label
  const side = sideOf(area(state, areaId)!, farArea(state, way, areaId)!)
  const kind = way.door ? 'door' : 'passage'
  return side ? `${side} ${kind}` : kind
}

function nameWithArea(state: State, way: Way, areaId: string): string {
  const name = plainName(state, way, areaId)
  const far = knownFarArea(state, way, areaId)
  return far ? `${name} (to ${far.name})` : name
}

function knownFarArea(state: State, way: Way, areaId: string): Area | undefined {
  const far = farArea(state, way, areaId)
  return far?.fog === 'hidden' ? undefined : far
}

/** The area that `way` leads to from `areaId`, or undefined for a link that leads to no map yet or to a hidden map. */
function farArea(state: State, way: Way, areaId: string): Area | undefined {
  if (!('area' in way)) return area(state, way.a === areaId ? way.b : way.a)
  if (!way.target) return undefined
  const map = findMap(state, way.target.map)
  return map?.fog === 'hidden' ? undefined : map?.areas[way.target.area]
}

/** The main direction from the centre of `here` to the centre of `far`, or null when one of them has no shape. */
function sideOf(here: Area, far: Area): string | null {
  const from = areaBounds(here)
  const to = areaBounds(far)
  if (!from || !to) return null
  const dx = to[0] + to[2] / 2 - (from[0] + from[2] / 2)
  const dy = to[1] + to[3] / 2 - (from[1] + from[3] / 2)
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 'east' : 'west'
  return dy > 0 ? 'south' : 'north'
}

/** The key of `way`: a link has an `area`, and a connection has `a` and `b`. */
export function wayKey(way: Way): WayKey {
  return 'area' in way ? { link: way.id } : { connection: way.id }
}

/**
 * Find each hidden secret door and hidden trap on the connections and links out of the party area, for a ruleset
 * search. It returns one event for each find, and none with no active map.
 */
export function searchDoors(state: State): Event[] {
  if (!hasMap(state)) return []
  const here = partyArea(state)
  const ways = [...exits(state, here).map(([c]) => c), ...areaLinks(state, here)]
  // A found secret door can change the names of the other ways, so each one is found before any is named.
  const secrets = ways.filter((way) => secretUnfound(way.door))
  for (const way of secrets) way.door!.secret = 'found'
  const events: Event[] = []
  for (const way of ways) {
    const where = { map: activeMapId(state), ...wayKey(way) }
    const name = wayName(state, way, here)
    if (secrets.includes(way)) {
      events.push({ type: 'secret_door_found', ...where, text: `The search finds a secret door: the ${name}.` })
    }
    const trap = way.door?.trap
    if (trap?.state === 'hidden') {
      trap.state = 'found'
      events.push({ type: 'trap_found', ...where, text: `The search finds a trap on the ${name}: ${trap.text}` })
    }
  }
  return events
}
