/**
 * The route of a drop of the party token, ported from `routes.py` without the drop itself. A route runs from the
 * area of the party through explored areas, along connections with no door or an open door (ADR 0005).
 */
import { openWay, secretUnfound, shownState } from './doors.ts'
import { NoRouteError } from './errors.ts'
import { activeMap, areaOf, exits, fog, partyArea } from './mapstate.ts'
import type { Connection, State } from './state.ts'
import type { Route } from '../../web/src/lib/protocol.ts'

/** One step of a route: the connection, and the area on its far side. */
export type Leg = [Connection, string]

/**
 * The legs from the area of the party to `to`. A connected area is one leg, whatever its door; of two connections to
 * it, an open way goes before a door. Any other area gets the shortest route through explored areas over open ways.
 */
export function route(state: State, to: string): Leg[] {
  const here = partyArea(state)
  const direct = exits(state, here).filter(([c, far]) => far === to && !secretUnfound(c.door)).map(([c]) => c)
  if (direct.length) return [[direct.find((c) => openWay(c.door)) ?? direct[0]!, to]]
  const found = shortest(state, here, to, (c) => openWay(c.door))
  if (found.length) return found
  const name = areaOf(state, to).name
  const shut = shortest(state, here, to, (c) => !secretUnfound(c.door))
  if (!shut.length) throw new NoRouteError(`no route through explored areas leads to ${name}`)
  const [connection] = shut.find(([c]) => !openWay(c.door))!
  throw new NoRouteError(`no open route leads to ${name}: the ${connection.label || 'door'} is ${shownState(connection.door)}`)
}

/** For each known or explored area of the active map other than the party area, what a drop there would run. */
export function routes(state: State): Record<string, Route> {
  const here = partyArea(state)
  const out: Record<string, Route> = {}
  for (const [areaId, an] of Object.entries(activeMap(state).areas)) {
    if (areaId === here || an.fog === 'hidden') continue
    try {
      const legs = route(state, areaId)
      out[areaId] = { areas: [here, ...legs.map(([, far]) => far)], connections: legs.map(([c]) => c.id) }
    } catch (error) {
      if (!(error instanceof NoRouteError)) throw error
      out[areaId] = { refused: error.message }
    }
  }
  return out
}

/** The fewest legs from `here` to `to` over connections that `passes`, through explored areas only, or []. */
function shortest(state: State, here: string, to: string, passes: (c: Connection) => boolean): Leg[] {
  const came = new Map<string, Leg | null>([[here, null]])
  const queue = [here]
  while (queue.length) {
    let at = queue.shift()!
    if (at === to) {
      const legs: Leg[] = []
      for (let leg = came.get(at); leg; leg = came.get(at)) {
        const [connection] = leg
        legs.push([connection, at])
        at = connection.b === at ? connection.a : connection.b
      }
      return legs.reverse()
    }
    if (at !== here && fog(state, at) !== 'explored') continue
    for (const [connection, far] of exits(state, at)) {
      if (!came.has(far) && fog(state, far) !== 'hidden' && passes(connection)) {
        came.set(far, [connection, at])
        queue.push(far)
      }
    }
  }
  return []
}
