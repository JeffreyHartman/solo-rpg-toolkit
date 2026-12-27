/**
 * The OSE item kinds (ADR 0011): plain gear, a weapon with a damage die that an attack rolls while it is equipped, and
 * armour and a shield, which count in the armor class while they are worn. A member has at most one equipped weapon, one
 * worn armour and one worn shield.
 */
import { UNARMORED_AC } from '../../../packages/server/src/character.ts'
import { itemsOf } from '../../../packages/server/src/items.ts'
import { pyDict } from '../../../packages/server/src/python.ts'
import type { ItemKindData } from '../../../packages/server/src/item-kinds.ts'
import type { Item, State } from '../../../packages/server/src/state.ts'

export const WEAPON = 'weapon'
const ARMOUR = 'armour'
const SHIELD = 'shield'

/** The kind of an item that names none. */
export const DEFAULT_ITEM_KIND = 'item'

export const ITEM_KINDS = pyDict<ItemKindData>([
  [DEFAULT_ITEM_KIND, { label: 'Item' }],
  [WEAPON, {
    label: 'Weapon',
    fields: pyDict([
      ['damage', { type: 'string', label: 'Damage', dice: true }],
      ['equipped', { type: 'boolean', label: 'Equipped', one_per_carrier: true }],
    ]),
  }],
  [ARMOUR, {
    label: 'Armour',
    fields: pyDict([
      ['ac', { type: 'integer', label: 'Descending AC', default: UNARMORED_AC }],
      ['worn', { type: 'boolean', label: 'Worn', one_per_carrier: true }],
    ]),
  }],
  [SHIELD, {
    label: 'Shield',
    fields: pyDict([
      ['bonus', { type: 'integer', label: 'AC bonus' }],
      ['worn', { type: 'boolean', label: 'Worn', one_per_carrier: true }],
    ]),
  }],
])

/** The weapon that the member `memberId` carries and has equipped, or null. */
export function equippedWeapon(state: State, memberId: string): Item | null {
  return itemsOf(state, memberId).find((i) => i.kind === WEAPON && i.data.equipped === true) ?? null
}

/** The armor class that the worn armour and the worn shield of the member `memberId` give, in descending AC. */
export function wornArmorClass(state: State, memberId: string): number {
  const worn = (kind: string) => itemsOf(state, memberId).find((i) => i.kind === kind && i.data.worn === true)?.data
  return ((worn(ARMOUR)?.ac ?? UNARMORED_AC) as number) - ((worn(SHIELD)?.bonus ?? 0) as number)
}
