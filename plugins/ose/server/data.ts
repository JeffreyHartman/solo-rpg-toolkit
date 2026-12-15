/** The OSE plugin data in `state.ose` (ADR 0016). */
import type { Scores } from '../../../packages/server/src/character.ts'
import type { State } from '../../../packages/server/src/state.ts'

/** The kept scores of a roll that missed the class minimums. */
export interface KeptRoll {
  abilities: Scores
  qualifies_for: string[]
}

export interface OseData {
  kept_roll: KeptRoll | null
  /** Dungeon turns since the party last rested. A campaign saved before it lacks the key, which reads as 0. */
  turns_since_rest?: number
}

export function initialData(): OseData {
  return { kept_roll: null, turns_since_rest: 0 }
}

/** The OSE plugin data of `state`, which the engine seeds with `initialData` when the campaign opens. */
export function oseData(state: State): OseData {
  return state.ose as OseData
}
