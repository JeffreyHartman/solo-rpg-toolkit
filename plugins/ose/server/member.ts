/** `oseMember` gives a party member with the types of the fields that OSE keeps on it. */
import { abilityModifier, type Scores } from '../../../packages/server/src/character.ts'
import type { Member } from '../../../packages/server/src/state.ts'

interface OseMember extends Member {
  /** The member of the demo campaign has no class, no XP and no ability scores. */
  class?: string
  xp?: number
  abilities?: Scores
  ac_modifier?: number
  thac0: number
}

export const oseMember = (member: Member) => member as OseMember

/** The modifier of `ability` of `member`, or 0 for a member with no ability scores. */
export function memberModifier(member: Member, ability: string): number {
  const scores = oseMember(member).abilities ?? {}
  return Object.hasOwn(scores, ability) ? abilityModifier(scores[ability]!, ability) : 0
}
