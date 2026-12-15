/**
 * The FlexTale rule index (ADR 0008), ported from `plugins/flextale/rule_index.py`: the section and pages of each
 * QuickStart rule and table that a card cites.
 *
 * It holds names and page numbers only. The text lives in the player's rules library, under `flextale/`.
 */
import { pyDict, type PyDict } from '../../../packages/server/src/python.ts'
import type { RuleSpecData } from '../../../packages/server/src/rules.ts'

const BOOK = 'FlexTale Solo Adventuring Toolkit'

function section(name: string, pages: string): RuleSpecData {
  return pyDict([['book', BOOK], ['section', name], ['pages', pages], ['file', 'quickstart.md'], ['heading', name]])
}

export const RULES: PyDict<RuleSpecData> = pyDict([
  ['flextale.quickstart', section('Quick Start', '23-27')],
  ['flextale.simple_ai_outcomes', section('Simple AI Outcomes', '27')],
  ['flextale.simple_ai_targeting', section('Simple AI Targeting', '27')],
  ['flextale.map_generator', section('QuickStart Map Generator', '29')],
  ['flextale.hallway_encounter', section('QuickStart Hallway Encounter', '30')],
  ['flextale.chamber_encounter', section('QuickStart Chamber Encounter', '31')],
  ['flextale.dead_end_encounter', section('QuickStart Dead End Encounter Generator', '32')],
  ['flextale.trap', section('QuickStart Trap Generator', '33-36')],
  ['flextale.difficulty_class', section('QuickStart Difficulty Class Generator', '37')],
  ['flextale.obstacle', section('QuickStart Obstacle Generator', '47-48')],
  ['flextale.secret_door', section('QuickStart Secret Door Generator', '49-50')],
  ['flextale.treasure', section('QuickStart Treasure Generator', '51')],
  ['flextale.treasure_low_coin', section('QuickStart Treasure, Low Coin Generator', '52')],
  ['flextale.treasure_medium_coin', section('QuickStart Treasure, Medium Coin Generator', '53')],
  ['flextale.treasure_high_coin', section('QuickStart Treasure, High Coin Generator', '54')],
  ['flextale.treasure_low_gem', section('QuickStart Treasure, Low Gem Generator', '55')],
  ['flextale.treasure_medium_gem', section('QuickStart Treasure, Medium Gem Generator', '56')],
  ['flextale.treasure_high_gem', section('QuickStart Treasure, High Gem Generator', '57')],
  ['flextale.potion', section('QuickStart Potion Generator', '58')],
  ['flextale.mundane_items', section('QuickStart Mundane Item Generator', '59')],
  ['flextale.armor', section('QuickStart Armor Generator', '60')],
  ['flextale.weapon', section('QuickStart Weapon Generator', '61')],
  ['flextale.combat_encounter', section('QuickStart Combat Encounter Generator', '62')],
])

/** The rule each card `procedure` cites when the table it rolled has no rule of its own. */
export const CARD_RULES: Record<string, string> = {
  'flextale.encounter': 'flextale.quickstart',
  'flextale.encounter_detail': 'flextale.quickstart',
  'flextale.difficulty_class': 'flextale.difficulty_class',
  'flextale.encounter_check': 'flextale.quickstart',
  'flextale.simple_ai_action': 'flextale.simple_ai_outcomes',
  'flextale.simple_ai_target': 'flextale.simple_ai_targeting',
  'flextale.treasure': 'flextale.treasure',
}

// Longest prefix first, so `treasure-low-coin` wins over `treasure`.
const TABLE_RULES: [string, string][] = Object.keys(RULES)
  .map((key): [string, string] => [key.slice('flextale.'.length).replaceAll('_', '-'), key])
  .sort((a, b) => [...b[0]].length - [...a[0]].length)

/** The rule key of an imported QuickStart table, for example `quickstart/treasure-low-coin-a-osr`, or null. */
export function tableRule(table: string): string | null {
  const slug = table.startsWith('quickstart/') ? table.slice('quickstart/'.length) : table
  return TABLE_RULES.find(([prefix]) => slug.startsWith(`${prefix}-`) || slug === prefix)?.[1] ?? null
}
