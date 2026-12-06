/**
 * Doors on connections and links (ADR 0006), ported from `doors.py` for a ruleset with no door procedure.
 * The functions take the carrier, a connection or a link, so a link door works like a connection door.
 */
import { DoorLockedError } from './errors.ts'
import { wake, type Connection, type Door, type Event, type Link } from './state.ts'
import type { Action, PlayerDoor } from '../../web/src/lib/protocol.ts'

export type Carrier = Connection | Link

const CLOSE = 'close'
const SPRING = 'spring'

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

export function playerDoor(door: Door): PlayerDoor {
  const state = shownState(door)!
  if (door.trap?.state === 'found') return { state, trap: { state: 'found', text: door.trap.text } }
  return { state }
}

function name(carrier: Carrier): string {
  return carrier.label || 'door'
}

/** `{link: id}` for a link, which has an `area`, else `{connection: id}`. */
export function carrierKey(carrier: Carrier): { link: string } | { connection: string } {
  return 'area' in carrier ? { link: carrier.id } : { connection: carrier.id }
}

/**
 * Try the door of `carrier` before a step. Return whether the party passes, and the door events.
 * A closed door opens with no roll, since the slice has no ruleset door procedure. A locked door that the party does
 * not know of sets `lock_known` and holds the party. A door that the party knows is locked refuses the step.
 */
export function cross(carrier: Carrier, attempt: Event): [boolean, Event[]] {
  const door = carrier.door
  if (door === undefined) return [true, []]
  const where = { map: attempt.map, ...carrierKey(carrier) }
  const hiddenTrap = door.trap?.state === 'hidden'
  if (door.state === 'open') return [true, hiddenTrap ? spring(carrier, door, where) : []]
  if (door.state === 'locked') {
    if (door.lock_known) throw new DoorLockedError(`the ${name(carrier)} is locked`)
    door.lock_known = true
    return [false, [{ type: 'door_locked', ...where, text: `The ${name(carrier)} is locked.` }]]
  }
  door.state = 'open'
  const opened: Event = { type: 'door_opened', ...where, text: `The party opens the ${name(carrier)}.` }
  return [true, [opened, ...(hiddenTrap ? spring(carrier, door, where) : [])]]
}

function spring(carrier: Carrier, door: Door, where: Record<string, unknown>): Event[] {
  const trap = door.trap!
  trap.state = trap.resets ? 'found' : 'spent'
  return [
    { type: 'trap_sprung', ...where, text: `A trap springs on the ${name(carrier)}: ${trap.text}` },
    wake(`a trap springs on the ${name(carrier)}`),
  ]
}

/** The door actions of `carrier` other than the step: `close` for an open door and `spring` for a found trap. */
export function doorActions(carrier: Carrier, command: { type: 'door'; link: string } | { type: 'door'; connection: string }): Action[] {
  const found: Action[] = []
  if (shownState(carrier.door) === 'open') found.push(doorAction(CLOSE, `Close the ${name(carrier)}`, command))
  if (carrier.door?.trap?.state === 'found') found.push(doorAction(SPRING, `Set off the trap on the ${name(carrier)}`, command))
  return found
}

function doorAction(action: string, label: string, command: { type: 'door'; link: string } | { type: 'door'; connection: string }): Action {
  if ('link' in command) {
    return { id: `door:link:${command.link}:${action}`, label, link: command.link, command: { ...command, action } } as Action
  }
  return { id: `door:${command.connection}:${action}`, label, door: command.connection, command: { ...command, action } }
}
