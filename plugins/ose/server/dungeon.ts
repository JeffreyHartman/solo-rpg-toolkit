/** The OSE wandering monster check, ported from `dungeon.py`. */
import { pyIntOf, truthy, type PyValue } from '../../../packages/server/src/python.ts'
import type { DiceSource } from '../../../packages/server/src/rng.ts'
import { rollTable, type TableRoll } from '../../../packages/server/src/tables.ts'

/** The wandering config of a map is not usable. */
export class DungeonError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DungeonError'
  }
}

export interface WanderingReport {
  checked: boolean
  reason?: string
  check?: { roll: number; needs: string }
  encounter?: boolean
  monster?: TableRoll
}

/** `config.get(key, fallback)` of Python. */
function get(config: Record<string, PyValue>, key: string, fallback: PyValue): PyValue {
  return Object.hasOwn(config, key) ? config[key] : fallback
}

/**
 * Roll the wandering check of `state.wandering` on each turn that its interval divides. A hit then rolls the monster
 * table.
 */
export function checkWandering(state: { turn: number; wandering?: Record<string, PyValue> | null }, dataDir: string, dice: DiceSource): WanderingReport {
  const config = state.wandering
  if (!truthy(config)) return { checked: false, reason: 'no wandering table on this level' }
  const table = get(config!, 'table', get(config!, 'wandering_table', null))
  if (!truthy(table)) {
    throw new DungeonError(
      'wandering config in state/clock.json needs a "table" (for example {"table": "ose/my-level-1", "interval": 2})',
    )
  }
  const interval = pyIntOf(get(config!, 'interval', get(config!, 'wandering_interval_turns', 2)))
  if (interval < 1 || state.turn % interval !== 0) return { checked: false, reason: `checked every ${interval} turns` }

  const die = pyIntOf(get(config!, 'die', 6))
  const chance = pyIntOf(get(config!, 'chance', 1))
  const check = dice.roll(1, die)
  const report: WanderingReport = { checked: true, check: { roll: check, needs: `${chance}-in-${die}` }, encounter: check <= chance }
  if (!report.encounter) return report

  report.monster = rollTable(table as string, dataDir, dice)
  return report
}
