/**
 * What the browser may see, ported from `playerview.py`: the engine state and events without the secrets the Referee
 * keeps.
 *
 * A plugin takes the secrets out of its own data with `Registry.addPlayerView`. An event with `hidden: true`, and an
 * outcome with `hidden: true` in the `outcomes` of an event, stay in engine state and in what the Referee reads. A wake
 * is for the server, so the browser never gets one. `mapstate.playerMaps` decides what of the maps is shown.
 */
import type { EngineState } from '@solo-rpg/shared/protocol'
import { playerMaps } from './mapstate.ts'
import { pyCopy, truthy, type PyValue } from './python.ts'
import type { PlayerView } from './registry.ts'
import { WAKE, type Event, type State } from './state.ts'

/** An outcome in the `outcomes` of an event or of plugin data. The player does not see it while `hidden` is truthy. */
export interface Outcome {
  hidden?: PyValue
}

export function visibleOutcomes<T extends Outcome>(outcomes: T[]): T[] {
  return outcomes.filter((o) => !truthy(o.hidden))
}

/** A copy of `state` for the player, with the player view of each plugin applied to its data. */
export function playerState(state: State, views: Readonly<Record<string, PlayerView>> = {}): EngineState {
  const shown = pyCopy(state)
  for (const [key, view] of Object.entries(views)) {
    if (Object.hasOwn(shown, key)) view(shown[key])
  }
  playerMaps(shown)
  return shown as unknown as EngineState
}

/** `events` without the hidden ones and the wakes, and without hidden outcomes inside the rest. */
export function playerEvents(events: Event[]): Event[] {
  const shown: Event[] = []
  for (const event of events) {
    if (truthy(event.hidden as PyValue) || event.type === WAKE) continue
    shown.push('outcomes' in event ? { ...event, outcomes: visibleOutcomes(event.outcomes as Outcome[]) } : event)
  }
  return shown
}
