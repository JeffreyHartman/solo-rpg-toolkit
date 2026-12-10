/**
 * Doors on connections and links (ADR 0006): the door shape, the door the player sees, and the search for hidden
 * doors and traps. The `door` command and the door rules are in `commands/doors.ts`.
 *
 * A door is `{state: "open" | "closed" | "locked", lock_known?, secret?: "hidden" | "found", trap?: {state: "hidden" |
 * "found" | "spent", text, resets?}}` under the key `door` of a connection or a link, its carrier. A carrier with no
 * `door` is an open gap. The functions here take the carrier itself, so a link door works like a connection door.
 */
import type { PlayerDoor } from '@solo-rpg/shared/protocol'
import type { Connection, Door, Event, Link } from './state.ts'

export type Carrier = Connection | Link

/** The state the player sees: a locked door looks closed until the party knows of the lock. Null for no door. */
export function shownState(door: Door | undefined): Door['state'] | null {
  if (door === undefined) return null
  if (door.state === 'locked' && !door.lock_known) return 'closed'
  return door.state
}

/** True for a secret door that the party has not found: the player does not see its connection. */
export function secretUnfound(door: Door | undefined): boolean {
  return door !== undefined && door.secret === 'hidden'
}

/** True when a route may pass the carrier of `door`: no door, or an open door that is not an unfound secret. */
export function openWay(door: Door | undefined): boolean {
  return door === undefined || (door.state === 'open' && !secretUnfound(door))
}

/** The door as the player view carries it: its shown state, and its trap only when the trap is found. */
export function playerDoor(door: Door): PlayerDoor {
  const state = shownState(door)!
  if (door.trap?.state === 'found') return { state, trap: { state: 'found', text: door.trap.text } }
  return { state }
}

/** The label of `carrier`, or `door` when it has none. */
export function carrierName(carrier: Carrier): string {
  return carrier.label || 'door'
}

/** `{link: id}` for a link, which has an `area`, else `{connection: id}` for a connection, which has `a` and `b`. */
export function carrierKey(carrier: Carrier): { link: string } | { connection: string } {
  return 'area' in carrier ? { link: carrier.id } : { connection: carrier.id }
}

/** Set the hidden secret door and the hidden trap of `carrier` to `found`, and return one event for each find. */
export function find(carrier: Carrier, mapId: string | null): Event[] {
  const door = carrier.door
  if (door === undefined) return []
  const where = { map: mapId, ...carrierKey(carrier) }
  const events: Event[] = []
  if (door.secret === 'hidden') {
    door.secret = 'found'
    events.push({ type: 'secret_door_found', ...where, text: `The search finds a secret door: the ${carrierName(carrier)}.` })
  }
  if (door.trap !== undefined && door.trap !== null && door.trap.state === 'hidden') {
    door.trap.state = 'found'
    events.push({ type: 'trap_found', ...where, text: `The search finds a trap on the ${carrierName(carrier)}: ${door.trap.text}` })
  }
  return events
}
