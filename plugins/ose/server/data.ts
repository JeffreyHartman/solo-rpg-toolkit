/** The OSE plugin data in `state.ose` (ADR 0016). */
import type { ScoreMethod, Scores } from '../../../packages/server/src/character.ts'
import type { EngineEventFields } from '../../../packages/server/src/events.ts'
import type { State } from '../../../packages/server/src/state.ts'

/** The latest roll of the ability scores, until a character is made with it. */
export interface KeptScores {
  method: ScoreMethod
  abilities: Scores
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

/** The XP that the party has earned and not received yet. */
export interface EarnedXp {
  monsters: number
  /** The value of the found coins in cp. */
  treasure_cp: number
  /** The names of the dead monsters whose XP value no book gives. */
  unknown: string[]
}

export interface OseData {
  scores?: KeptScores
  /** Dungeon turns since the party last rested. A campaign saved before it lacks the key, which reads as 0. */
  turns_since_rest?: number
  /** The record of each encounter, by the id of its monster token. A campaign saved before it lacks the key. */
  encounters?: Record<string, EncounterRecord>
  /** Left out while the party has earned nothing since the last award. */
  earned_xp?: EarnedXp
}

export function initialData(): OseData {
  return { turns_since_rest: 0, encounters: {} }
}

/** The OSE plugin data of `state`, which the engine seeds with `initialData` when the campaign opens. */
export function oseData(state: State): OseData {
  return state.ose as OseData
}

/** The record of the encounter whose monster token is `tokenId`, or null for a token that no encounter placed. */
export function encounterOf(state: State, tokenId: string): EncounterRecord | null {
  return oseData(state).encounters?.[tokenId] ?? null
}
