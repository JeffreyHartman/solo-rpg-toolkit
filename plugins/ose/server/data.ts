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
}

export function initialData(): OseData {
  return { kept_roll: null }
}

/** The OSE plugin data of `state`, which the engine seeds with `initialData` when the campaign opens. */
export function oseData(state: State): OseData {
  return state.ose as OseData
}
