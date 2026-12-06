/** The engine step of the party token, ported from `moves.py`: one move along a connection, or through a link (ADR 0005). */
import { cross, doorActions, shownState } from './doors.ts'
import { CombatMoveError, NoConnectionError } from './errors.ts'
import {
  activeMapId, areaOf, exploreArea, fog, hasMap, knownExits, knownLinks, moveParty, partyArea, placeParty, tokensIn,
} from './mapstate.ts'
import { show, wake, type Event, type Link, type State } from './state.ts'
import type { Action } from '../../web/src/lib/protocol.ts'

/**
 * Move the party token along the connection from its area to `to`, and return the events of the step. With
 * `connectionId` the step takes only that connection. A door on the connection goes first; when it holds, the party
 * stays and only the door events return. A step into an area that is not explored explores it.
 */
export function step(state: State, to: unknown, connectionId: unknown = undefined): Event[] {
  if (state.combat) throw new CombatMoveError('the party cannot move during combat')
  if (!hasMap(state)) throw new NoConnectionError('the party is on no map')
  const here = partyArea(state)
  const found = knownExits(state, here).find(([c, far]) => far === to && (connectionId == null || c.id === connectionId))
  if (found === undefined) {
    const via = connectionId != null ? ` '${show(connectionId)}'` : ''
    throw new NoConnectionError(`no connection${via} from '${here}' to '${show(to)}'`)
  }
  const [connection, far] = found
  const moved = movedEvent(state, here, far, connection.id)
  const [passed, events] = cross(connection, { ...moved })
  if (!passed) return events
  moveParty(state, far)
  return [...events, ...arrival(state, far, ...exploreArea(state, far)), moved]
}

function arrival(state: State, to: string, firstEntry: boolean, scenery: Event[]): Event[] {
  const destination = areaOf(state, to)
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
 * Take the link `linkId` out of the party area. A link with no target changes nothing else and emits a wake, so that
 * the Referee makes the map. Otherwise the target map becomes the active map and known, and the party token stands in
 * the target area.
 */
export function takeLink(state: State, linkId: unknown): Event[] {
  if (state.combat) throw new CombatMoveError('the party cannot take a link during combat')
  if (!hasMap(state)) throw new NoConnectionError('the party is on no map')
  const here = partyArea(state)
  const link = knownLinks(state, here).find((k) => k.id === linkId)
  if (link === undefined) throw new NoConnectionError(`no link '${show(linkId)}' in '${here}'`)
  const target = link.target ?? null
  const moved = linkMovedEvent(state, here, link)
  const [passed, doorEvents] = cross(link, { ...moved, map: moved.from_map })
  if (!passed) return doorEvents
  if (target === null) {
    return [...doorEvents, wake(
      `the party takes the ${link.label} in ${areaOf(state, here).name}, which leads to no map yet; ` +
      `make the map and set the target of link '${link.id}' on map '${activeMapId(state)}'`,
    )]
  }
  const targetMap = state.maps[target.map]
  if (targetMap === undefined || !(target.area in targetMap.areas)) {
    throw new NoConnectionError(`link '${link.id}' leads to ${target.map}/${target.area}, which does not exist`)
  }
  return [...doorEvents, ...arrival(state, target.area, ...placeParty(state, target.map, target.area)), moved]
}

export function linkMovedEvent(state: State, here: string, link: Link): Event {
  const target = link.target ?? { map: null, area: null }
  const toMap = target.map !== null ? state.maps[target.map] : undefined
  const toName = (target.area !== null ? toMap?.areas[target.area]?.name : undefined) ?? target.area
  return {
    type: 'moved',
    map: target.map,
    from_map: activeMapId(state),
    from: here,
    to: target.area,
    link: link.id,
    text: `The party takes the ${link.label} from ${areaOf(state, here).name} to ${toName}${toMap ? `, on ${toMap.name}` : ''}.`,
  }
}

export function movedEvent(state: State, here: string, to: string, connection: string): Event {
  return {
    type: 'moved',
    map: activeMapId(state),
    from: here,
    to,
    connection,
    text: `The party moves from ${areaOf(state, here).name} to ${areaOf(state, to).name}.`,
  }
}

/** The one move card of a route: the areas that the party walked through, in order, and where and why it stopped. */
export function routeCard(state: State, walked: string[], to: string, stop: string | null): Event {
  const names = walked.map((a) => areaOf(state, a).name)
  const between = names.length > 2 ? ` by way of ${names.slice(1, -1).join(', ')}.` : '.'
  const card: Event = { type: 'route', map: activeMapId(state), areas: [...walked], to }
  if (stop === null) {
    card.text = `The party goes from ${names[0]} to ${names.at(-1)}${between}`
  } else {
    card.text = `The party sets out from ${names[0]} for ${areaOf(state, to).name}${between} The route stops in ${names.at(-1)}: ${stop}.`
    card.stopped = { area: walked.at(-1), reason: stop }
  }
  return card
}

/**
 * One available action for each connection and each link out of the party area, also one into a hidden area, and the
 * door actions. A door that the party knows is locked offers no move. When two connections join the party area to the
 * same area, each move action names its connection in its id and its command.
 */
export function moveActions(state: State): Action[] {
  if (!hasMap(state)) return []
  const actions: Action[] = []
  const here = partyArea(state)
  const ways = knownExits(state, here)
  for (const [connection, far] of ways) {
    const shared = ways.filter(([, f]) => f === far).length > 1
    const shown = shownState(connection.door)
    const onDoor = shown ? { door: connection.id } : {}
    if (shown !== 'locked') {
      let label: string
      if (shown === 'closed') label = `Open the ${connection.label || 'door'}`
      else if (fog(state, far) === 'hidden') label = `Take the ${connection.label ?? 'unexplored exit'}`
      else label = `Go to ${areaOf(state, far).name}`
      const command = { type: 'move', to: far, ...(shared ? { connection: connection.id } : {}) }
      const id = shared ? `move:${far}:${connection.id}` : `move:${far}`
      actions.push({ id, label, ...onDoor, command })
    }
    actions.push(...doorActions(connection, { type: 'door', connection: connection.id }))
  }
  for (const link of knownLinks(state, here)) {
    const shown = shownState(link.door)
    if (shown !== 'locked') {
      const verb = shown === 'closed' ? 'Open' : 'Take'
      const onDoor = shown ? { link: link.id } : {}
      actions.push({ id: `link:${link.id}`, label: `${verb} the ${link.label}`, ...onDoor, command: { type: 'move', link: link.id } })
    }
    actions.push(...doorActions(link, { type: 'door', link: link.id }))
  }
  return actions
}
