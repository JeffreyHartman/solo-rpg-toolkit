/**
 * The Mythic meaning tables: Actions and Descriptions, each a pair of tables, and the 45 element tables, each rolled
 * twice. The procedure `mythic.meaning` rolls one of them for a pair of words.
 */
import type { InputSpec } from '@solo-rpg/shared/protocol'
import { readdirSync } from 'node:fs'
import { IllegalActionError } from '../../../packages/server/src/errors.ts'
import { pyDict, pyPath, pyRepr } from '../../../packages/server/src/python.ts'
import type { CommandHandler, CommandTool } from '../../../packages/server/src/registry.ts'
import type { DiceSource } from '../../../packages/server/src/rng.ts'
import type { Event } from '../../../packages/server/src/state.ts'
import { loadTable, rollTable } from '../../../packages/server/src/tables.ts'
import { ELEMENTS_RULE, MEANING_RULE } from './rule-index.ts'

export const MEANING = 'mythic.meaning'
export const ACTIONS = 'actions'
const DESCRIPTIONS = 'descriptions'
export const MEANING_OUTCOMES = [{ id: 'meaning', label: 'Meaning', tone: 'mixed' }]

/** One meaning table as the `table` input names it: its label, its two data tables, and the rule its card cites. */
export interface MeaningTable {
  key: string
  label: string
  tables: [string, string]
  rule: string
}

/** A pair of meaning words, with the d100 roll behind each. */
export interface Meaning {
  table: MeaningTable
  words: [string, string]
  rolls: [number, number]
  /** Each data table, its roll and its word, for the card `detail`. */
  detail: string
}

/** Actions, Descriptions, then each element table of `<dataDir>/tables/elements/` by file name, in name order. */
export function meaningTables(dataDir: string): MeaningTable[] {
  const elements = readdirSync(pyPath(dataDir, 'tables', 'elements'))
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.slice(0, -'.json'.length))
    .sort()
    .map((key): MeaningTable => {
      const name = `elements/${key}`
      const table = loadTable(name, dataDir)
      return { key, label: table.display_name ?? key, tables: [name, name], rule: ELEMENTS_RULE }
    })
  return [
    { key: ACTIONS, label: 'Actions', tables: ['action1', 'action2'], rule: MEANING_RULE },
    { key: DESCRIPTIONS, label: 'Descriptions', tables: ['descriptor1', 'descriptor2'], rule: MEANING_RULE },
    ...elements,
  ]
}

/** The `table` input of a procedure that rolls a meaning pair, default Actions, with a label for each table. */
export function tableInput(tables: MeaningTable[]): InputSpec {
  return {
    type: 'string', label: 'Meaning table', choices: tables.map((t) => t.key), default: ACTIONS,
    labels: pyDict(tables.map((t) => [t.key, t.label])),
  }
}

/** The JSON Schema of the `table` field of a Referee tool that rolls a meaning pair. */
export function tableSchema(tables: MeaningTable[]): Record<string, unknown> {
  return {
    type: 'string', enum: tables.map((t) => t.key),
    description: 'The meaning table: actions or descriptions, or an element table such as '
      + `${tables.slice(2, 5).map((t) => `${t.key} (${t.label})`).join(', ')}. Default actions.`,
  }
}

function findTable(tables: MeaningTable[], key: unknown): MeaningTable {
  const table = tables.find((t) => t.key === key)
  if (table === undefined) throw new IllegalActionError(`${pyRepr(key)} is not a Mythic meaning table`)
  return table
}

/** Roll the meaning table `key` of `tables` for a pair of words. Throws `IllegalActionError` for an unknown table. */
export function rollMeaning(dataDir: string, dice: DiceSource, tables: MeaningTable[], key: unknown): Meaning {
  const table = findTable(tables, key)
  const [first, second] = table.tables.map((name) => rollTable(name, dataDir, dice)) as [ReturnType<typeof rollTable>, ReturnType<typeof rollTable>]
  return {
    table,
    words: [first.result, second.result],
    rolls: [first.roll, second.roll],
    detail: [first, second].map((r) => `${r.display_name} ${r.roll}: ${r.result}`).join('; '),
  }
}

export function meaningText(meaning: Meaning): string {
  return `${meaning.table.label}: ${meaning.words.join(' / ')}`
}

export function meaningTool(tables: MeaningTable[]): CommandTool {
  return {
    description: 'Roll a Mythic meaning table for two words to interpret, for example to describe a place, a person '
      + 'or what an NPC does. Actions and Descriptions roll their two tables; an element table rolls one table twice.',
    inputs: { type: 'object', properties: { table: tableSchema(tables) }, required: ['table'] },
    label: 'Rolling a Mythic meaning table',
  }
}

/** The handler of the procedure `mythic.meaning`, over the meaning tables `tables` in `dataDir`. */
export function meaningProcedure(dataDir: string, tables: MeaningTable[]): CommandHandler {
  return (_state, command, ctx) => {
    const meaning = rollMeaning(dataDir, ctx.dice, tables, (command.inputs as { table: unknown }).table)
    const card: Event = {
      type: 'mechanics', procedure: MEANING, outcome: 'meaning', dice: 'd100', rolls: [...meaning.rolls], total: null,
      rule: meaning.table.rule, table: meaning.table.key, words: [...meaning.words], detail: meaning.detail,
      text: `Meaning, ${meaningText(meaning)}.`,
    }
    return [card]
  }
}
