/**
 * Rolls FlexTale tables from the imported data folder and turns a missing table into `FlextaleDataError`, ported from
 * `plugins/flextale/tabledata.py`.
 */
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { FlextaleDataError } from '../../../packages/server/src/errors.ts'
import { byCodePoint, pyStr, pyStrip, type PyValue } from '../../../packages/server/src/python.ts'
import type { CommandContext } from '../../../packages/server/src/registry.ts'
import type { DiceSource } from '../../../packages/server/src/rng.ts'
import type { CampaignSettings } from '../../../packages/server/src/settings.ts'
import type { Event, State } from '../../../packages/server/src/state.ts'
import { rollTable, tableResult, TableNotFoundError, type TableRoll } from '../../../packages/server/src/tables.ts'
import { tableRule } from './rule-index.ts'

export const CONTEXTS = ['A', 'B', 'C', 'D']

/** The map fact that sets the difficulty context of one map. With null the campaign setting applies. */
export const CONTEXT_FACT = 'flextale.difficulty_context'

/** The section of the FlexTale campaign settings. */
export const SETTINGS = 'flextale'

/** The table family that a campaign uses when the player has not picked one. */
export const DEFAULT_FAMILY = 'osr'

// The importer writes a per-family table as `<slug>-<context>-<family>.json`, for example `trap-a-osr.json`.
const FAMILY_TABLE = /^.+-[a-d]-([a-z0-9-]+)\.json$/u

/** Roll `quickstart/<name>`. A table the importer did not write throws `FlextaleDataError`. */
export function roll(dataDir: string, name: string, dice: DiceSource): TableRoll {
  return quickstart(dataDir, name, (table) => rollTable(table, dataDir, dice))
}

/** The result of `quickstart/<name>` on the total `value`, the row that a roll of that total reads. */
export function resultAt(dataDir: string, name: string, value: number): string {
  return quickstart(dataDir, name, (table) => tableResult(table, dataDir, value))
}

function quickstart<T>(dataDir: string, name: string, read: (table: string) => T): T {
  try {
    return read(`quickstart/${name}`)
  } catch (error) {
    if (!(error instanceof TableNotFoundError)) throw error
    throw new FlextaleDataError(
      `FlexTale table quickstart/${name} not found in ${dataDir}; run \`solo-flextale-import <pdf>\`. ` +
        'The importer skips a table whose book ranges are wrong; correct it in overrides.json and import again.',
      { cause: error },
    )
  }
}

/** The difficulty context setting, "A" when the campaign has no settings store. */
export function settingContext(settings: CampaignSettings | null): PyValue {
  return settings === null ? 'A' : settings.get(SETTINGS, 'difficulty_context', 'A')
}

/** The table family setting, the suffix of the per-family tables, `DEFAULT_FAMILY` when the campaign has no settings store. */
export function tableFamily(settings: CampaignSettings | null): string {
  return settings === null ? DEFAULT_FAMILY : pyStr(settings.get(SETTINGS, 'table_family', DEFAULT_FAMILY))
}

/** The table families that the importer wrote to `dataDir`, with `DEFAULT_FAMILY` always among them, in code point order. */
export function tableFamilies(dataDir: string): string[] {
  let files: string[]
  try {
    files = readdirSync(join(dataDir, 'tables', 'quickstart'))
  } catch {
    files = []
  }
  const families = new Set([DEFAULT_FAMILY])
  for (const file of files) {
    const match = FAMILY_TABLE.exec(file)
    if (match) families.add(match[1]!)
  }
  return [...families].sort(byCodePoint)
}

/** Python's `str(value).lower()` of a fact or setting value: `True` becomes `"true"` and `None` becomes `"none"`. */
export function lowerText(value: unknown): string {
  return pyStr(value).toLowerCase()
}

/** The difficulty context as a lowercase table suffix: the map fact of the active map, else the campaign setting. */
export function contextLetter(state: State, ctx: CommandContext): string {
  let value: unknown = ctx.fact(state, CONTEXT_FACT)
  if (value === null || value === undefined) value = settingContext(ctx.settings)
  return lowerText(value)
}

/** The name of a table row: its text up to the first `:`, `(` or bullet, or through the first `...`. */
export function rowName(row: string): string {
  return pyStrip(row.split(/[:(•]|(?<=\.\.\.)/u)[0]!)
}

/**
 * A mechanics card for one table roll. `text` names the row, `table_text` is the whole row, and `outcome` is what the
 * plugin read from it.
 * The card cites the rule that the table names, else the QuickStart section of the table, else the rule of `procedure`.
 */
export function card(procedure: string, rolled: TableRoll, label: string, outcome: string): Event {
  const event: Event = {
    type: 'mechanics',
    text: `${label}: ${rowName(rolled.result)}`,
    table_text: rolled.result,
    procedure,
    outcome,
    dice: rolled.dice,
    rolls: rolled.rolls,
    total: rolled.roll,
    detail: `${rolled.dice} ${rolled.roll} on ${rolled.table.startsWith('quickstart/') ? rolled.table.slice('quickstart/'.length) : rolled.table}`,
  }
  const rule = rolled.rule || tableRule(rolled.table)
  if (rule) event.rule = rule
  return event
}
