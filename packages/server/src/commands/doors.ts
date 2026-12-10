/**
 * The `door` command and the door rules (ADR 0006), ported from `doors.py` and the `door` command of `engine.py`: the
 * step through a door and the door actions. The door shape and the door the player sees are in `doors.ts`.
 *
 * A trap springs when the party passes a door whose trap is hidden, or sets off a found trap on purpose; it then
 * becomes `found` if it resets, else `spent`.
 */
import type { Action } from '@solo-rpg/shared/protocol'
import { carrierKey, carrierName, shownState, type Carrier } from '../doors.ts'
import { IllegalActionError, DoorLockedError, NoConnectionError } from '../errors.ts'
import { activeMapId, hasMap, knownExits, knownLinks, partyArea } from '../mapstate.ts'
import { pyStr } from '../python.ts'
import { wake, type Event, type State } from '../state.ts'
import type { CommandFamily } from './command.ts'

export const DOOR_STATES = ['open', 'closed', 'locked'] as const
export const SECRET_STATES = ['hidden', 'found'] as const
export const TRAP_STATES = ['hidden', 'found', 'spent'] as const
/** The door action that closes an open door, with no roll and no card. */
export const CLOSE = 'close'
/** The door action that sets off a found trap on purpose. */
export const SPRING = 'spring'

/** The door command of a door action: it names its connection or its link. */
type DoorCommand = { type: 'door'; connection: string } | { type: 'door'; link: string }

/**
 * A door procedure that a ruleset registers: for a closed door, whether the party gets it open; for a locked door, a
 * door action by name, and whether it unlocks. The registry binds its command context into `handler`.
 */
export interface DoorProcedure {
  label: string
  handler: (state: State, attempt: Record<string, unknown>) => [boolean, Event[]]
}

/** What is wrong with the `door` of the connection or link `owner`, for the structure check of a map. */
export function doorProblems(owner: string, door: unknown): string[] {
  const given = door as Partial<Record<string, unknown>> | null
  if (!isObject(given) || !(DOOR_STATES as readonly unknown[]).includes(given.state)) {
    return [`${owner} has a door with no state; give it a state of ${DOOR_STATES.join(', ')}`]
  }
  const problems: string[] = []
  if ('secret' in given && !(SECRET_STATES as readonly unknown[]).includes(given.secret)) {
    problems.push(`${owner} has a door whose secret is not one of ${SECRET_STATES.join(', ')}`)
  }
  const trap = given.trap as Partial<Record<string, unknown>> | null | undefined
  if (trap !== undefined && trap !== null && (!isObject(trap) || !(TRAP_STATES as readonly unknown[]).includes(trap.state) || typeof trap.text !== 'string')) {
    problems.push(`${owner} has a door trap that needs a state of ${TRAP_STATES.join(', ')} and a text`)
  }
  return problems
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The door procedures that the ruleset registered, by door state and name. */
export class DoorRules {
  readonly procedures: Partial<Record<'closed' | 'locked', Record<string, DoorProcedure>>>

  constructor(procedures: Partial<Record<'closed' | 'locked', Record<string, DoorProcedure>>> = {}) {
    this.procedures = procedures
  }

  /**
   * Try the door of `carrier` before a step. Return whether the party passes, and the door events. `attempt` is the
   * `moved` event that the step would emit. A closed door runs the closed-door procedure, or opens with no roll when
   * the ruleset has none. A locked door that the party does not know of sets `lock_known` and holds the party. A door
   * that the party knows is locked refuses the step.
   */
  cross(state: State, carrier: Carrier, attempt: Event): [boolean, Event[]] {
    const door = carrier.door
    if (door === undefined) return [true, []]
    const where = { map: attempt.map, ...carrierKey(carrier) }
    const hiddenTrap = door.trap?.state === 'hidden'
    if (door.state === 'open') return [true, hiddenTrap ? spring(carrier, where) : []]
    if (door.state === 'locked') {
      if (door.lock_known) throw new DoorLockedError(`the ${carrierName(carrier)} is locked`)
      door.lock_known = true
      return [false, [{ type: 'door_locked', ...where, text: `The ${carrierName(carrier)} is locked.` }]]
    }
    let events: Event[] = []
    const procedure = Object.values(this.procedures.closed ?? {})[0]
    if (procedure !== undefined) {
      let opened: boolean
      ;[opened, events] = procedure.handler(state, { ...attempt, label: carrierName(carrier), door: { ...door } })
      if (!opened) return [false, [...events, { type: 'door_held', ...where, text: `The ${carrierName(carrier)} does not open.` }]]
    }
    door.state = 'open'
    events.push({ type: 'door_opened', ...where, text: `The party opens the ${carrierName(carrier)}.` })
    return [true, [...events, ...(hiddenTrap ? spring(carrier, where) : [])]]
  }

  /** Run the door action `action` on the door of `carrier`: `close`, `spring` for a found trap, or a locked-door procedure by name. */
  act(state: State, carrier: Carrier, action: unknown, mapId: string | null): Event[] {
    const door = carrier.door
    if (door === undefined) throw new IllegalActionError(`the ${carrierName(carrier)} has no door`)
    const where = { map: mapId, ...carrierKey(carrier) }
    const shown = shownState(door)
    if (action === CLOSE) {
      if (shown !== 'open') throw new IllegalActionError(`the ${carrierName(carrier)} is not open`)
      door.state = 'closed'
      return [{ type: 'door_closed', ...where, text: `The party closes the ${carrierName(carrier)}.` }]
    }
    if (action === SPRING) {
      if (door.trap?.state !== 'found') throw new IllegalActionError(`the party knows of no trap on the ${carrierName(carrier)}`)
      return spring(carrier, where)
    }
    const locked = this.procedures.locked ?? {}
    const procedure = typeof action === 'string' && Object.hasOwn(locked, action) ? locked[action] : undefined
    if (procedure === undefined) throw new IllegalActionError(`no door action '${pyStr(action)}'`)
    if (shown !== 'locked') throw new IllegalActionError(`the ${carrierName(carrier)} is not a door the party knows is locked`)
    const [unlocked, events] = procedure.handler(state, { ...where, label: carrierName(carrier), door: { ...door } })
    if (!unlocked) return events
    door.state = 'closed'
    return [...events, { type: 'door_unlocked', ...where, text: `The ${carrierName(carrier)} is no longer locked.` }]
  }

  /**
   * The door actions of `carrier` other than the step: `close` for an open door, each locked-door procedure for a door
   * that the party knows is locked, and `spring` for a found trap. `command` names the carrier in the door command.
   */
  actions(carrier: Carrier, command: DoorCommand): Action[] {
    const shown = shownState(carrier.door)
    const found: Action[] = []
    if (shown === 'open') found.push(doorAction(CLOSE, `Close the ${carrierName(carrier)}`, command))
    else if (shown === 'locked') {
      for (const [action, p] of Object.entries(this.procedures.locked ?? {})) found.push(doorAction(action, p.label, command))
    }
    if (carrier.door?.trap?.state === 'found') found.push(doorAction(SPRING, `Set off the trap on the ${carrierName(carrier)}`, command))
    return found
  }
}

/** Spring the trap on the door of `carrier`: it becomes `found` if it resets, else `spent`, and it wakes the Referee. */
function spring(carrier: Carrier, where: Record<string, unknown>): Event[] {
  const trap = carrier.door!.trap!
  trap.state = trap.resets ? 'found' : 'spent'
  return [
    { type: 'trap_sprung', ...where, text: `A trap springs on the ${carrierName(carrier)}: ${trap.text}` },
    wake(`a trap springs on the ${carrierName(carrier)}`),
  ]
}

/**
 * A door action. A connection door names its connection in `door`, and a link door names its link in `link`, with
 * `link:` in its id, so a link and a connection with one id do not share an action id.
 */
function doorAction(action: string, label: string, command: DoorCommand): Action {
  if ('link' in command) {
    return { id: `door:link:${command.link}:${action}`, label, link: command.link, command: { ...command, action } }
  }
  return { id: `door:${command.connection}:${action}`, label, door: command.connection, command: { ...command, action } }
}

/** Run a door action on a connection or a link out of the party area, with no step. */
function door(state: State, command: Record<string, unknown>, doors: DoorRules): Event[] {
  if (!hasMap(state)) throw new NoConnectionError('the party is on no map')
  const here = partyArea(state)
  let carrier: Carrier | undefined
  if ('link' in command) {
    carrier = knownLinks(state, here).find((k) => k.id === command.link)
    if (carrier === undefined) throw new NoConnectionError(`no link '${pyStr(command.link)}' out of '${here}'`)
  } else {
    carrier = knownExits(state, here).map(([c]) => c).find((c) => c.id === command.connection)
    if (carrier === undefined) throw new NoConnectionError(`no connection '${pyStr(command.connection)}' out of '${here}'`)
  }
  return doors.act(state, carrier, command.action, activeMapId(state))
}

export const doorCommands: CommandFamily = {
  door: ({ state, command, doors }) => door(state, command, doors),
}
