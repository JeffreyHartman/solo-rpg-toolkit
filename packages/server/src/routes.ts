/**
 * The drop of the party token on the active map, ported from `routes.py`: the area under the drop point, the token
 * position, and the route. A route runs from the area of the party through explored areas, along connections with no
 * door or an open door (ADR 0005). Only its last area can be known and not explored. A link is not a connection, so no
 * route takes one.
 */
import type { Route } from '@solo-rpg/shared/protocol'
import { carrierName } from './doors.ts'
import { openWay, secretUnfound, shownState } from './doorstate.ts'
import { DropError, NoRouteError } from './errors.ts'
import { inShape, pointSegmentDistance } from './geometry.ts'
import { activeMap, area, areas, exits, fog, knownExits, partyArea, playerGap } from './mapstate.ts'
import { pyDict, pyRepr, pyStr, truthy } from './python.ts'
import type { Connection, Point, State } from './state.ts'

/** The refusal of a drop on rock and of a drop on a hidden area: the same words, so a refusal never tells of a hidden area. */
export const NOTHING_THERE = 'the party knows of no area there'

/** One step of a route: the connection, and the area on its far side. */
export type Leg = [Connection, string]

/** The id of the known or explored area under `point` on the active map. Throws `DropError` on rock or a hidden area. */
export function dropArea(state: State, point: Point): string {
  for (const [areaId, an] of Object.entries(areas(state))) {
    if (an.shape?.length && an.fog !== 'hidden' && inShape(an.shape, point)) return areaId
  }
  throw new DropError(NOTHING_THERE)
}

/**
 * The known exit out of the party area whose gap, as the player view shows it, lies within one grid space of `point`,
 * or null. The nearest gap wins, and the first of two at the same distance.
 */
export function gapExit(state: State, point: Point): Leg | null {
  const map = activeMap(state)
  let nearest: [number, Leg] | null = null
  for (const [connection, far] of knownExits(state, partyArea(state))) {
    const shown = playerGap(map, connection)
    if (!shown) continue
    const distance = pointSegmentDistance(point, shown.a, shown.b)
    if (distance <= map.grid.size && (nearest === null || distance < nearest[0])) nearest = [distance, [connection, far]]
  }
  return nearest === null ? null : nearest[1]
}

/**
 * Where a token dropped at `point` in `areaId` stands: the centre of the grid space under `point` when the map has a
 * square grid that snaps and that centre lies in the area, else `point` itself.
 *
 * `snap` is the player's choice for this map; null uses `snap` of the map grid. Throws `DropError` when it is not a boolean.
 */
export function dropPoint(state: State, areaId: string, point: Point, snap: unknown = null): Point {
  if (snap !== null && snap !== undefined && typeof snap !== 'boolean') throw new DropError(`snap must be true or false, got ${pyRepr(snap)}`)
  const grid = activeMap(state).grid
  const [x, y] = point
  const snaps = snap === null || snap === undefined ? (Object.hasOwn(grid, 'snap') ? grid.snap : true) : snap
  if (grid.type !== 'square' || !truthy(snaps)) return [x, y]
  const size = grid.size
  const snapped: Point = [(Math.floor(x / size) + 0.5) * size, (Math.floor(y / size) + 0.5) * size]
  return inShape(area(state, areaId)!.shape!, snapped) ? snapped : [x, y]
}

/**
 * The legs from the area of the party to `to`.
 *
 * A connected area is one leg, whatever its door: the step runs the door rules. Of two connections to it, an open way
 * goes before a door. Any other area gets the shortest route through explored areas over open ways. Throws
 * `NoRouteError`, which names the first door on the shortest way that the closed and locked doors would open, or says
 * that no way leads there.
 */
export function route(state: State, to: string): Leg[] {
  const here = partyArea(state)
  const direct = exits(state, here).filter(([c, far]) => far === to && !secretUnfound(c.door)).map(([c]) => c)
  if (direct.length) return [[direct.find((c) => openWay(c.door)) ?? direct[0]!, to]]
  const found = shortest(state, here, to, (c) => openWay(c.door))
  if (found.length) return found
  const name = area(state, to)!.name
  const shut = shortest(state, here, to, (c) => !secretUnfound(c.door))
  if (!shut.length) throw new NoRouteError(`no route through explored areas leads to ${name}`)
  const [connection, far] = shut.find(([c]) => !openWay(c.door))!
  const near = connection.a === far ? connection.b : connection.a
  const where = near === here ? '' : `in ${area(state, near)!.name}, `
  throw new NoRouteError(`no open route leads to ${name}: ${where}the ${carrierName(state, connection, near)} is ${pyStr(shownState(connection.door))}`)
}

/**
 * For each known or explored area of the active map other than the party area, what a drop there would run:
 * `{areas: [area ids from the party area], connections: [connection ids]}`, or `{refused: reason}`.
 */
export function routes(state: State): Record<string, Route> {
  const here = partyArea(state)
  const out = pyDict<Route>()
  for (const [areaId, an] of Object.entries(areas(state))) {
    if (areaId === here || an.fog === 'hidden') continue
    let legs: Leg[]
    try {
      legs = route(state, areaId)
    } catch (error) {
      if (!(error instanceof NoRouteError)) throw error
      out[areaId] = { refused: error.message }
      continue
    }
    out[areaId] = { areas: [here, ...legs.map(([, far]) => far)], connections: legs.map(([c]) => c.id) }
  }
  return out
}

/** The fewest legs from `here` to `to` over connections that `passes`, through explored areas only, or []. */
function shortest(state: State, here: string, to: string, passes: (c: Connection) => boolean): Leg[] {
  const came = new Map<string, Leg | null>([[here, null]])
  const queue = [here]
  for (let next = 0; next < queue.length; next++) {
    let at = queue[next]!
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
