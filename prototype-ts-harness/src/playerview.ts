/** What the browser may see, ported from `playerview.py`: the state and events without the Referee's secrets. */
import { playerMaps } from './mapstate.ts'
import { WAKE, type Event, type State } from './state.ts'
import type { EngineState } from '../../web/src/lib/protocol.ts'

type Outcome = { hidden?: boolean }

function visibleOutcomes(outcomes: Outcome[]): Outcome[] {
  return outcomes.filter((o) => !o.hidden)
}

export function playerState(state: State): EngineState {
  const shown = structuredClone(state)
  const current = (shown.encounter as { current?: { outcomes: Outcome[] } } | undefined)?.current
  if (current) current.outcomes = visibleOutcomes(current.outcomes)
  playerMaps(shown)
  return shown as unknown as EngineState
}

/** `events` without the hidden ones and the wakes, and without hidden outcomes inside the rest. */
export function playerEvents(events: Event[]): Event[] {
  const shown: Event[] = []
  for (const event of events) {
    if (event.hidden || event.type === WAKE) continue
    shown.push(Array.isArray(event.outcomes) ? { ...event, outcomes: visibleOutcomes(event.outcomes as Outcome[]) } : event)
  }
  return shown
}
