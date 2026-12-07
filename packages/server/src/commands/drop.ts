/** The `drop` command of the player: a drop of the party token on the active map. */
import { DropError, IllegalActionError, MoveBlockedError, NoConnectionError } from '../errors.ts'
import { hasMap, partyArea, setPartyPoint } from '../mapstate.ts'
import { pyGet, pyRepr, truthy, type PyValue } from '../python.ts'
import { dropArea, dropPoint, gapExit, route } from '../routes.ts'
import { WAKE, type Event, type Point, type State } from '../state.ts'
import type { CommandFamily, CommandRun } from './command.ts'
import { routeCard, step } from './moves.ts'

/**
 * Drop the party token at `command.at`: a move of the token inside its area, one step, or a route.
 *
 * An optional `command.snap` says whether the token snaps to the grid, in place of `snap` of the map grid.
 *
 * A drop on no known area, within one grid space of the gap of a known exit out of the party area, is one step
 * through that exit (`gapExit`), so the party can enter an area it has not seen.
 *
 * A route runs its steps in order, each with its triggers. It stops after a step that wakes the Referee, starts
 * combat, or leaves a proposal or a judgment call waiting, or when the ruleset blocks the next step. A refusal of the
 * first step refuses the whole drop. Each `moved` event of a route carries `route: true`, so the web app and the
 * digest show only the route card.
 */
function drop(run: CommandRun): Event[] {
  const { state: working, command, doors } = run
  if (!hasMap(working)) throw new NoConnectionError('the party is on no map')
  const point = dropAt(command)
  const blocks = run.registry.moveBlocks
  let to: string
  try {
    to = dropArea(working, point)
  } catch (error) {
    const way = error instanceof DropError ? gapExit(working, point) : null
    if (way === null) throw error
    const [connection, far] = way
    return run.withTriggers(step(working, far, blocks, doors, connection.id))
  }
  const at = dropPoint(working, to, point, pyGet(command, 'snap', null))
  const here = partyArea(working)
  if (to === here) {
    setPartyPoint(working, at)
    return []
  }
  const legs = route(working, to)
  const walked = [here]
  const events: Event[] = []
  let stop: string | null = null
  for (const [n, [connection, far]] of legs.entries()) {
    let stepped: Event[]
    try {
      stepped = step(working, far, blocks, doors, connection.id)
    } catch (error) {
      if (!(error instanceof MoveBlockedError) || n === 0) throw error
      stop = error.message
      break
    }
    if (legs.length > 1) for (const event of stepped) if (event.type === 'moved') event.route = true
    stepped = run.withTriggers(stepped)
    events.push(...stepped)
    if (partyArea(working) !== far) break
    walked.push(far)
    stop = n < legs.length - 1 ? stopReason(working, stepped) : null
    if (stop) break
  }
  if (partyArea(working) === to) setPartyPoint(working, at)
  if (legs.length === 1) return events
  return [routeCard(working, walked, to, stop), ...events]
}

/** The point `[x, y]` of a drop command. Throws `IllegalActionError` unless `at` is a list of two numbers. */
function dropAt(command: Record<string, unknown>): Point {
  const at = pyGet(command, 'at', null)
  if (!(Array.isArray(at) && at.length === 2 && at.every((v) => typeof v === 'number'))) {
    throw new IllegalActionError(`a drop needs a point [x, y] in map units, got ${pyRepr(at)}`)
  }
  return [at[0] as number, at[1] as number]
}

/** Why a route stops after a step with `events`, or null when it goes on. */
function stopReason(working: State, events: Event[]): string | null {
  if (truthy(working.combat as PyValue)) return 'combat started'
  if (events.some((e) => e.type === 'judgment_call')) return 'a judgment call waits for the player'
  if (events.some((e) => e.type === 'proposal')) return 'a proposal waits for the player'
  return (events.find((e) => e.type === WAKE)?.reason as string | undefined) ?? null
}

/** A drop runs the triggers of each step of its route itself, so the engine does not run them again. */
export const dropCommands: CommandFamily = { drop }
