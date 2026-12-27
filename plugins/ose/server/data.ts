/** The OSE plugin data in `state.ose` (ADR 0016). */
import type { Scores } from '../../../packages/server/src/character.ts'
import type { EngineEventFields } from '../../../packages/server/src/events.ts'
import type { State } from '../../../packages/server/src/state.ts'

/** The kept scores of a roll that missed the class minimums. */
export interface KeptRoll {
  abilities: Scores
  qualifies_for: string[]
}

export interface EncounterRecord {
  /** The map and the area where the encounter began. */
  map: string
  area: string
  cause: EngineEventFields['encounter']['cause']
  /** The text of the stocker that names the monsters. */
  monsters: string
  /** The outcome index that the stocker passed in the `encounter` event. */
  outcome?: number
  distance_feet: number
  surprise: { party: boolean; monsters: boolean }
  reaction: 'hostile' | 'unfriendly' | 'neutral' | 'indifferent' | 'friendly'
  /** The engine time when the party met the monsters. */
  time: number
}

export interface OseData {
  kept_roll: KeptRoll | null
  /** Dungeon turns since the party last rested. A campaign saved before it lacks the key, which reads as 0. */
  turns_since_rest?: number
  /** The record of each encounter, by the id of its monster token. A campaign saved before it lacks the key. */
  encounters?: Record<string, EncounterRecord>
}

export function initialData(): OseData {
  return { kept_roll: null, turns_since_rest: 0, encounters: {} }
}

/** The OSE plugin data of `state`, which the engine seeds with `initialData` when the campaign opens. */
export function oseData(state: State): OseData {
  return state.ose as OseData
}

/** The record of the encounter whose monster token is `tokenId`, or null for a token that no encounter placed. */
export function encounterOf(state: State, tokenId: string): EncounterRecord | null {
  return oseData(state).encounters?.[tokenId] ?? null
}
