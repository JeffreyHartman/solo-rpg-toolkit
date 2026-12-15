/**
 * What the browser may see, ported from `playerview.py`: the engine state and events without the secrets the Referee
 * keeps.
 *
 * A FlexTale encounter outcome with `hidden: true` (an unfound trap or a secret) and an event with `hidden: true` stay in
 * engine state and in what the Referee reads. A wake is for the server, so the browser never gets one.
 * `mapstate.playerMaps` decides what of the maps is shown.
 */
import type { EngineState } from '@solo-rpg/shared/protocol'
import { playerMaps } from './mapstate.ts'
import { pyCopy, truthy, type PyValue } from './python.ts'
import { WAKE, type Event, type State } from './state.ts'

type Outcome = { hidden?: PyValue; [key: string]: unknown }

export function visibleOutcomes(outcomes: Outcome[]): Outcome[] {
  return outcomes.filter((o) => !truthy(o.hidden))
}

/** A copy of `state` for the player. */
export function playerState(state: State): EngineState {
  const shown = pyCopy(state)
  const current = (shown.flextale as { encounter?: { current?: { outcomes: Outcome[] } | null } } | undefined)?.encounter?.current
  if (truthy(current as PyValue)) current!.outcomes = visibleOutcomes(current!.outcomes)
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
