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
  /** Other names that people write for it. */
  aliases?: string[]
  /** The light source that it is. */
  light_source?: string
  /** The light source that it feeds. */
  feeds?: string
}

function equipment(dataDir: string): EquipmentRow[] {
  return loads(pyReadTextStrict(pyPath(dataDir, 'equipment.json'))) as unknown as EquipmentRow[]
}

/** The row whose whole name or alias is `name`, in the singular or the plural, in any case, and with "armor" or "armour", or null. */
export function findEquipment(dataDir: string, name: string): EquipmentRow | null {
  const wanted = name.toLowerCase().replace('armor', 'armour')
  return equipment(dataDir).find((row) => [row.name, plural(row.name), ...(row.aliases ?? [])].some((known) => known.toLowerCase() === wanted)) ?? null
}

/** The rows that lighting `source` needs: the light source, and its fuel, or null for one that burns up itself. */
export function lightGear(dataDir: string, source: string): { source: EquipmentRow; fuel: EquipmentRow | null } {
  const rows = equipment(dataDir)
  return { source: rows.find((row) => row.light_source === source)!, fuel: rows.find((row) => row.feeds === source) ?? null }
}
