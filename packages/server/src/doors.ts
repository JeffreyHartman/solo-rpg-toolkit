/**
 * Doors on connections and links (ADR 0006): the ways out of an area and their names, and the search for hidden doors and
 * traps. The door shape and what the player sees of it are in `doorstate.ts`, and the `door` command and the door rules
 * in `commands/doors.ts`.
 *
 * The functions here take the carrier itself, so a link door works like a connection door.
 */
import { openWay, secretUnfound } from './doorstate.ts'
import { activeMapId, area, areaBounds, areaLinks, exits, findMap, hasMap, knownExits, knownLinks, partyArea } from './mapstate.ts'
import { byCodePoint } from './python.ts'
import type { Area, Connection, Event, Link, State } from './state.ts'

/** A connection or a link, which can carry a `door`. */
export type Carrier = Connection | Link

/**
 * The name of `carrier` as the party sees it from `areaId` on the active map: its label, else its side of the area with
 * "door" or "passage". Of the known ways out with one name, each to an area that the player knows adds "(to <area>)",
 * and those that still share a name get a number in the order of their ids.
 */
export function carrierName(state: State, carrier: Carrier, areaId: string): string {
  // `carrier` is no known way when `set_map` has just hidden its secret door.
  const ways = new Set([carrier, ...knownWays(state, areaId)])
  const name = plainName(state, carrier, areaId)
  const alike = [...ways].filter((way) => plainName(state, way, areaId) === name)
  if (alike.length === 1) return name
  const longName = nameWithArea(state, carrier, areaId)
  const same = alike.filter((way) => nameWithArea(state, way, areaId) === longName)
  if (same.length === 1) return longName
  return `${longName} ${same.sort((a, b) => byCodePoint(a.id, b.id)).indexOf(carrier) + 1}`
}

/** The connections and links out of `areaId` on the active map that the party can pass now: with no door, or an open one. */
export function openWays(state: State, areaId: string): Carrier[] {
  return knownWays(state, areaId).filter((way) => openWay(way.door))
}

/**
 * The name of the area that `carrier` leads to from `areaId`, or null when the player does not know the area or another
 * way out leads to an area of that name.
 */
export function farAreaName(state: State, carrier: Carrier, areaId: string): string | null {
  const name = knownFarArea(state, carrier, areaId)?.name
  const alike = knownWays(state, areaId).filter((way) => knownFarArea(state, way, areaId)?.name === name)
  return name === undefined || alike.length > 1 ? null : name
}

/** Where `carrier` leads from `areaId`: its `farAreaName`, else "the" and the `carrierName`. */
export function destinationName(state: State, carrier: Carrier, areaId: string): string {
  return farAreaName(state, carrier, areaId) ?? `the ${carrierName(state, carrier, areaId)}`
}

function knownWays(state: State, areaId: string): Carrier[] {
  return [...knownExits(state, areaId).map(([c]) => c), ...knownLinks(state, areaId)]
}

function plainName(state: State, carrier: Carrier, areaId: string): string {
  if (carrier.label) return carrier.label
  const side = sideOf(area(state, areaId)!, farArea(state, carrier, areaId)!)
  const kind = carrier.door ? 'door' : 'passage'
  return side ? `${side} ${kind}` : kind
}

function nameWithArea(state: State, carrier: Carrier, areaId: string): string {
  const name = plainName(state, carrier, areaId)
  const far = knownFarArea(state, carrier, areaId)
  return far ? `${name} (to ${far.name})` : name
}

function knownFarArea(state: State, carrier: Carrier, areaId: string): Area | undefined {
  const far = farArea(state, carrier, areaId)
  return far?.fog === 'hidden' ? undefined : far
}

/** The area that `carrier` leads to from `areaId`, or undefined for a link that leads to no map yet or to a hidden map. */
function farArea(state: State, carrier: Carrier, areaId: string): Area | undefined {
  if (!('area' in carrier)) return area(state, carrier.a === areaId ? carrier.b : carrier.a)
  if (!carrier.target) return undefined
  const map = findMap(state, carrier.target.map)
  return map?.fog === 'hidden' ? undefined : map?.areas[carrier.target.area]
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

/** `{link: id}` for a link, which has an `area`, else `{connection: id}` for a connection, which has `a` and `b`. */
export function carrierKey(carrier: Carrier): { link: string } | { connection: string } {
  return 'area' in carrier ? { link: carrier.id } : { connection: carrier.id }
}

/**
 * Find each hidden secret door and hidden trap on the connections and links out of the party area, for a ruleset
 * search. It returns one event for each find, and none with no active map.
 */
export function searchDoors(state: State): Event[] {
  if (!hasMap(state)) return []
  const here = partyArea(state)
  const carriers = [...exits(state, here).map(([c]) => c), ...areaLinks(state, here)]
  // A found secret door can change the names of the other ways, so each one is found before any is named.
  const secrets = carriers.filter((carrier) => secretUnfound(carrier.door))
  for (const carrier of secrets) carrier.door!.secret = 'found'
  const events: Event[] = []
  for (const carrier of carriers) {
    const where = { map: activeMapId(state), ...carrierKey(carrier) }
    const name = carrierName(state, carrier, here)
    if (secrets.includes(carrier)) {
      events.push({ type: 'secret_door_found', ...where, text: `The search finds a secret door: the ${name}.` })
    }
    const trap = carrier.door?.trap
    if (trap?.state === 'hidden') {
      trap.state = 'found'
      events.push({ type: 'trap_found', ...where, text: `The search finds a trap on the ${name}: ${trap.text}` })
    }
  }
  return events
}
