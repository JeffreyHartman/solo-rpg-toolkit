/** The armour class of an OSE member, from its worn gear, its Dexterity and its AC modifier, descending and ascending. */
import { UNARMORED_AC } from '../../../packages/server/src/character.ts'
import { itemsOf } from '../../../packages/server/src/items.ts'
import type { Member, State } from '../../../packages/server/src/state.ts'
import { ARMOUR, SHIELD } from './items.ts'
import { memberModifier, oseMember } from './member.ts'

/** The optional rule that shows and compares each armour class in its ascending form. */
export const ASCENDING_AC = 'ascending_ac'

/** The armour class of `member`, in descending AC: worn gear, less the Dexterity modifier and the AC modifier. */
export function armourClass(state: State, member: Member): number {
  const worn = (kind: string) => itemsOf(state, member.id).find((i) => i.kind === kind && i.data.worn === true)?.data
  const gear = ((worn(ARMOUR)?.ac ?? UNARMORED_AC) as number) - ((worn(SHIELD)?.bonus ?? 0) as number)
  return gear - memberModifier(member, 'DEX') - (oseMember(member).ac_modifier ?? 0)
}

/** The armour class of `member` as the character sheet shows it: ascending when the optional `rules` of the campaign hold that rule. */
export function shownArmourClass(rules: Set<string>, state: State, member: Member): number {
  const ac = armourClass(state, member)
  return rules.has(ASCENDING_AC) ? ascending(ac) : ac
}

/** The ascending AC of the descending `ac`. */
export function ascending(ac: number): number {
  return 19 - ac
}
