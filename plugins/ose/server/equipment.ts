/** The OSE equipment list (ADR 0023): the gear of the rule book in `<dataDir>/equipment.json`, and its lookup by name. */
import type { CatalogueItem } from '../../../packages/server/src/item-kinds.ts'
import { loads, pyPath, pyReadTextStrict } from '../../../packages/server/src/python.ts'
import { plural } from '../../../packages/server/src/words.ts'

export interface EquipmentRow extends CatalogueItem {
  /** The name in the singular. */
  name: string
  /** What one purchase costs, in gp. */
  price: number
  /** How many one purchase gives. */
  count: number
}

function equipment(dataDir: string): EquipmentRow[] {
  return loads(pyReadTextStrict(pyPath(dataDir, 'equipment.json'))) as unknown as EquipmentRow[]
}

/** The row whose whole name is `name`, in the singular or the plural, in any case, and with "armor" or "armour", or null. */
export function findEquipment(dataDir: string, name: string): EquipmentRow | null {
  const wanted = name.toLowerCase().replace('armor', 'armour')
  return equipment(dataDir).find((row) => [row.name, plural(row.name)].some((known) => known.toLowerCase() === wanted)) ?? null
}
