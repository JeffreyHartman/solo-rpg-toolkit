/**
 * The `move` command, ported from `moves.py`: one step of the party token along a connection, or through a link, from
 * the area of the party (ADR 0005), and the move actions of the table.
 */
import { duration } from '@solo-rpg/shared/duration'
import type { Action } from '@solo-rpg/shared/protocol'
import { CombatMoveError, MoveBlockedError, NoConnectionError } from '../errors.ts'
import {
  activeMapId, area, exploreArea, hasMap, knownExits, knownLinks, maps, moveParty, partyArea, placeParty, tokensIn,
} from '../mapstate.ts'
import { pyGet, pyStr } from '../python.ts'
import { wake, type Event, type Link, type State } from '../state.ts'
import type { MoveBlock } from '../registry.ts'
import type { CommandFamily } from './command.ts'
import { farAreaName, linkTimeNote, wayName } from '../doors.ts'
import { shownState } from '../doorstate.ts'
import { passTime, type TimeUnit } from '../time.ts'
import { DoorRules } from './doors.ts'

/** The door rules of a ruleset with no door procedure. */
const NO_DOOR_RULES = new DoorRules()

/**
 * Move the party token along the connection from its area to `to`, and return the events of the step.
 *
 * With `connectionId` the step takes only that connection; without it, the first connection to `to`. It refuses the
 * step during combat, with no active map, with no connection, and when one of `blocks` gives a reason. A door on the
 * connection goes first (`DoorRules.cross`); when it holds, the party stays and only the door events return. A step
 * into an area that is not explored explores it and emits `area_revealed`. A step into an area that is not explored
 * or that holds a monster or NPC token emits one wake before `moved`.
 */
export function step(state: State, to: unknown, blocks: readonly MoveBlock[] = [], doors = NO_DOOR_RULES, connectionId: unknown = null): Event[] {
  if (state.combat) throw new CombatMoveError('the party cannot move during combat')
  if (!hasMap(state)) throw new NoConnectionError('the party is on no map')
  const here = partyArea(state)
  const noConnection = connectionId === null || connectionId === undefined
  const found = knownExits(state, here).find(([c, far]) => far === to && (noConnection || c.id === connectionId))
  if (found === undefined) {
    const via = noConnection ? '' : ` '${pyStr(connectionId)}'`
    throw new NoConnectionError(`no connection${via} from '${here}' to '${pyStr(to)}'`)
  }
  const [connection, far] = found
  const moved = movedEvent(state, here, far, connection.id)
  for (const block of blocks) {
    const reason = block(state, { ...moved })
    if (reason) throw new MoveBlockedError(reason)
  }
  const [passed, events] = doors.cross(state, connection, { ...moved })
  if (!passed) return events
  moveParty(state, far)
  return [...events, ...arrival(state, far, ...exploreArea(state, far)), moved]
}

/**
 * `area_revealed` on the first entry to `to` on the active map, the `area_known` events of `scenery`, and one wake for
 * a first entry or a monster or NPC token there.
 */
function arrival(state: State, to: string, firstEntry: boolean, scenery: Event[]): Event[] {
  const destination = area(state, to)!
  const events: Event[] = []
  const reasons: string[] = []
  if (firstEntry) {
    events.push({ type: 'area_revealed', area: to, text: `New area: ${destination.name}.` })
    reasons.push('an area it has not explored')
  }
  events.push(...scenery)
  const present = tokensIn(state, to).map((t) => t.label || t.ref)
  if (present.length) reasons.push(`where it meets ${present.join(', ')}`)
  if (reasons.length) events.push(wake(`the party enters ${destination.name}, ${reasons.join(', ')}`))
  return events
}

/**
 * Take the link `linkId` out of the party area, and return the events of the step.
 *
 * It refuses the link during combat, with no active map, with no such link, and when one of `blocks` gives a reason.
 * A door on the link goes first (`DoorRules.cross`); when it holds, the party stays and only the door events return.
 * A link with no target changes nothing else and emits a wake, so that the Referee makes the map. Otherwise the target
 * map becomes the active map and known, and the party token stands in the target area. The arrival emits
 * `area_revealed` and a wake as a step does, before `moved`. A link with a link time passes it first, and marks
 * `time_passed` and `moved` with `link_time`.
 */
export function takeLink(state: State, linkId: unknown, units: readonly TimeUnit[], blocks: readonly MoveBlock[] = [], doors = NO_DOOR_RULES): Event[] {
  if (state.combat) throw new CombatMoveError('the party cannot take a link during combat')
  if (!hasMap(state)) throw new NoConnectionError('the party is on no map')
  const here = partyArea(state)
  const link = knownLinks(state, here).find((k) => k.id === linkId)
  if (link === undefined) throw new NoConnectionError(`no link '${pyStr(linkId)}' in '${here}'`)
  const target = link.target ?? null
  const moved = linkMovedEvent(state, here, link)
  for (const block of blocks) {
    const reason = block(state, { ...moved })
    if (reason) throw new MoveBlockedError(reason)
  }
  const [passed, doorEvents] = doors.cross(state, link, { ...moved, map: moved.from_map })
  if (!passed) return doorEvents
  if (target === null) {
    return [...doorEvents, wake(
      `the party takes the ${wayName(state, link, here)} in ${area(state, here)!.name}, which leads to no map yet; ` +
      `make the map and set the target of link '${link.id}' on map '${pyStr(activeMapId(state))}'`,
    )]
  }
  const targetMap = pyGet(maps(state), target.map)
  if (targetMap === undefined || !Object.hasOwn(targetMap.areas, target.area)) {
    throw new NoConnectionError(`link '${link.id}' leads to ${target.map}/${target.area}, which does not exist`)
  }
  const linkTime: Event[] = []
  if (link.time) {
    linkTime.push(passTime(state, link.time, units, { linkTime: true, text: `The party travels for ${duration(link.time)}.` }))
    moved.link_time = true
  }
  return [...doorEvents, ...linkTime, ...arrival(state, target.area, ...placeParty(state, target.map, target.area)), moved]
}

/**
 * The `moved` event of taking `link` out of `here` on the active map. `map` is the map the party arrives on,
 * `from_map` the map it leaves, and `link` the link id.
 */
export function linkMovedEvent(state: State, here: string, link: Link): Event {
  const target = link.target ?? { map: null, area: null }
  const toMap = pyGet(maps(state), target.map)
  const toName = (toMap === undefined ? undefined : pyGet(toMap.areas, target.area)?.name) ?? target.area
  return {
    type: 'moved',
    map: target.map,
    from_map: activeMapId(state),
    from: here,
    to: target.area,
    link: link.id,
    text: `The party takes the ${wayName(state, link, here)} from ${area(state, here)!.name} to ${pyStr(toName)}${toMap ? `, on ${toMap.name}` : ''}.`,
  }
}

/** The `moved` event of one step from `here` to `to` through `connection` on the active map. */
export function movedEvent(state: State, here: string, to: string, connection: string): Event {
  return {
    type: 'moved',
    map: activeMapId(state),
    from: here,
    to,
    connection,
    text: `The party moves from ${area(state, here)!.name} to ${area(state, to)!.name}.`,
  }
}

/** The one move card of a route: the areas that the party walked through, in order, and where and why it stopped. */
export function routeCard(state: State, walked: string[], to: string, stop: string | null): Event {
  const names = walked.map((a) => area(state, a)!.name)
  const between = names.length > 2 ? ` by way of ${names.slice(1, -1).join(', ')}.` : '.'
  const card: Event = { type: 'route', map: activeMapId(state), areas: [...walked], to }
  if (stop === null) {
    card.text = `The party goes from ${names[0]} to ${names.at(-1)}${between}`
  } else {
    card.text = `The party sets out from ${names[0]} for ${area(state, to)!.name}${between} The route stops in ${names.at(-1)}: ${stop}.`
    card.stopped = { area: walked.at(-1), reason: stop }
  }
  return card
}

/**
 * One available action for each connection and each link out of the party area, also one into a hidden area, and the
 * door actions.
 *
 * A door that the party knows is locked offers no move, and a fight offers none. When two connections join the party area
 * to the same area, each move action names its connection in its id and its command. Each action of a
 * connection door names its connection in `door`, and each action of a link door names its link in `link`.
 */
export function moveActions(state: State, doors = NO_DOOR_RULES): Action[] {
  if (!hasMap(state)) return []
  const actions: Action[] = []
  const here = partyArea(state)
  const ways = knownExits(state, here)
  for (const [connection, far] of ways) {
    const shared = ways.filter(([, f]) => f === far).length > 1
    const shown = shownState(connection.door)
    const name = wayName(state, connection, here)
    const onDoor = shown ? { door: connection.id } : {}
    if (!state.combat && shown !== 'locked') {
      const farName = farAreaName(state, connection, here)
      let label: string
      if (shown === 'closed') label = `Open the ${name}`
      else if (farName === null) label = `Take the ${name}`
      else label = `Go to ${farName}`
      const command = { type: 'move', to: far, ...(shared ? { connection: connection.id } : {}) }
      const id = shared ? `move:${far}:${connection.id}` : `move:${far}`
      actions.push({ id, label, ...onDoor, command })
    }
    actions.push(...doors.actions(connection, name, { type: 'door', connection: connection.id }))
  }
  for (const link of knownLinks(state, here)) {
    const shown = shownState(link.door)
    const name = wayName(state, link, here)
    if (!state.combat && shown !== 'locked') {
      const verb = shown === 'closed' ? 'Open' : 'Take'
      const onDoor = shown ? { link: link.id } : {}
      actions.push({ id: `link:${link.id}`, label: `${verb} the ${name}${linkTimeNote(link)}`, ...onDoor, command: { type: 'move', link: link.id } })
    }
    actions.push(...doors.actions(link, name, { type: 'door', link: link.id }))
  }
  return actions
}

export const moveCommands: CommandFamily = {
  move: ({ state, command, registry, doors }) => {
    if ('link' in command) return takeLink(state, command.link, registry.timeUnits, registry.moveBlocks, doors)
    return step(state, command.to, registry.moveBlocks, doors, command.connection ?? null)
  },
}
