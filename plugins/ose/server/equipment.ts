/** The OSE equipment list (ADR 0023): the gear of the rule book in `equipment.json`, and its lookup by name. */
import type { CatalogueItem } from '../../../packages/server/src/item-kinds.ts'
import { plural } from '../../../packages/server/src/words.ts'
import type { ShopRow } from './shop-view.ts'

export interface EquipmentRow extends CatalogueItem, Omit<ShopRow, 'data'> {
  /** Other names that people write for it. */
  aliases?: string[]
  /** The dungeon turns that it burns, for a light source. */
  burn_turns?: number
  /** The light source that it feeds. */
  feeds?: string
}

/** The row whose whole name or alias is `name`, in the singular or the plural, in any case, and with "armor" or "armour", or null. */
export function findEquipment(equipment: readonly EquipmentRow[], name: string): EquipmentRow | null {
  const wanted = name.toLowerCase().replace('armor', 'armour')
  return equipment.find((row) => [row.name, plural(row.name), ...(row.aliases ?? [])].some((known) => known.toLowerCase() === wanted)) ?? null
}
