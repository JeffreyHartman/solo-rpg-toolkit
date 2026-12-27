/**
 * What the player may see, in the browser and in the vault (ADR 0021), ported from `playerview.py`: the engine state and
 * events without the secrets the Referee keeps. The Referee gets those secrets, each with a mark on its line, but not the
 * hidden rolls of an area that the party is not in.
 *
 * A plugin takes the secrets out of its own data, or adds what its panel shows, with `Registry.addPlayerView`. An event
 * with `hidden: true`, and an outcome with `hidden: true` in the `outcomes` of an event, stay in engine state and in what
 * the Referee reads. A wake is for the server, so the player never gets one. `mapstate.playerMaps` decides what of the
 * maps is shown.
 *
 * A plugin cuts the Referee's copy of its data with `Registry.addRefereeView`, and names the `{map, area}` of a hidden
 * roll in the `rolled_in` of its card.
 */
import type { EngineState } from '@solo-rpg/shared/protocol'
import { activeMapId, hasMap, partyArea, playerMaps } from './mapstate.ts'
import { pyCopy, pyOr, pyStr, pyStrip, truthy, type PyValue } from './python.ts'
import type { PlayerView, RefereeView } from './registry.ts'
import { WAKE, type Event, type State } from './state.ts'

/** The end of each line that the Referee gets for a hidden event. */
export const HIDDEN_MARK = '(hidden from the player)'

/** An outcome in the `outcomes` of an event or of plugin data. The player does not see it while `hidden` is truthy. */
export interface Outcome {
  hidden?: PyValue
}

export function visibleOutcomes<T extends Outcome>(outcomes: T[]): T[] {
  return outcomes.filter((o) => !truthy(o.hidden))
}

/** A copy of `state` with each of `views` applied to the plugin data under its key. */
export function viewed(state: State, views: Readonly<Record<string, RefereeView>>): State {
  const shown = pyCopy(state)
  for (const [key, view] of Object.entries(views)) {
    if (Object.hasOwn(shown, key)) view(shown[key], shown)
  }
  return shown
}

/** A copy of `state` for the player, with the player view of each plugin applied to its data. */
export function playerState(state: State, views: Readonly<Record<string, PlayerView>> = {}): EngineState {
  const shown = viewed(state, views)
  playerMaps(shown)
  return shown as unknown as EngineState
}

export function isHidden(event: Event): boolean {
  return truthy(event.hidden as PyValue)
}

/**
 * `events` without the hidden ones and the wakes, and without hidden outcomes inside the rest. An encounter loses its
 * outcome index, because the index counts the hidden outcomes too.
 */
export function playerEvents(events: Event[]): Event[] {
  const shown: Event[] = []
  for (const event of events) {
    if (isHidden(event) || event.type === WAKE) continue
    if (event.type === 'encounter' || event.type === 'encounter_ended') {
      const { outcome: _outcome, ...rest } = event
      shown.push(rest)
    } else {
      shown.push('outcomes' in event ? { ...event, outcomes: visibleOutcomes(event.outcomes as Outcome[]) } : event)
    }
  }
  return shown
}

/** `events` without the hidden rolls of each area but the one where `state` has the party. */
export function refereeEvents(events: Event[], state: State): Event[] {
  return events.filter((event) => {
    const place = event.rolled_in as { map: string; area: string } | undefined
    return place === undefined || (hasMap(state) && place.map === activeMapId(state) && place.area === partyArea(state))
  })
}

/** `events` without those that have no text, such as `check_resolved`, whose card tells the outcome. */
export function toldEvents(events: Event[]): Event[] {
  return events.filter((event) => pyStrip(pyStr(pyOr(event.text, ''))))
}

/** The line of `event`, one of the `toldEvents`: its text. */
export function eventLine(event: Event): string {
  return pyStr(event.text)
}

/** The line of `event` for the Referee, with the whole table row of a table card. */
export function refereeLine(event: Event): string {
  const line = event.table_text ? `${eventLine(event)} [table row: ${pyStr(event.table_text)}]` : eventLine(event)
  return isHidden(event) ? `${line} ${HIDDEN_MARK}` : line
}
