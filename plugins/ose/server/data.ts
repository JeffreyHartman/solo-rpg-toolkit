/** The OSE plugin data in `state.ose` (ADR 0016). */
import type { Track } from '@solo-rpg/shared/protocol'
import type { ScoreMethod, Scores } from '../../../packages/server/src/character.ts'
import type { EngineEventFields } from '../../../packages/server/src/events.ts'
import type { State } from '../../../packages/server/src/state.ts'

/** The optional rule that shows and compares each armour class in its ascending form. */
export const ASCENDING_AC = 'ascending_ac'
/** What a descending armour class and its ascending form add up to, and a THAC0 and its attack bonus. */
export const ASCENDING_SUM = 19

/** The latest roll of the ability scores, until a character is made with it. */
interface KeptScores {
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
  /** Whether each monster that is out of the fight fled, or only some. Missing when none fled. */
  fled?: 'all' | 'some'
}

/** The hit points of the monsters that were left when a fight against their group ended. */
interface KeptHitPoints {
  /** The engine time when that fight ended. */
  time: number
  /** One track for each monster, in the order of their rows. */
  hp: Track[]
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
  /** The kept hit points of each group that fought before, by the id of its monster token, outside a fight of that group. */
  kept_hp?: Record<string, KeptHitPoints>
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
