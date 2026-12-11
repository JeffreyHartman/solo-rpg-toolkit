/**
 * What the browser may see, ported from `playerview.py`: the engine state and events without the secrets the Referee
 * keeps.
 *
 * An encounter outcome with `hidden: true` (an unfound trap or a secret) and an event with `hidden: true` stay in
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

/** A copy of `state` for the player. PROTOTYPE (G2): `hidden` lists paths under `state` that the player does not see. */
export function playerState(state: State, hidden: readonly string[] = []): EngineState {
  const shown = pyCopy(state)
  for (const path of hidden) {
    const keys = path.split('.')
    let at = shown as Record<string, unknown> | undefined
    for (const key of keys.slice(0, -1)) at = at?.[key] as Record<string, unknown> | undefined
    if (at && typeof at === 'object') delete at[keys.at(-1)!]
  }
  const current = (shown.encounter as { current?: { outcomes: Outcome[] } | null } | undefined)?.current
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
