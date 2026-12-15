/**
 * Mythic random events: the event focus check, which rolls the Random Event Focus Table alone, and the random event,
 * which rolls the focus and then a meaning table. A fate check raises a random event on doubles (`fate.ts`).
 */
import { PluginError } from '../../../packages/server/src/errors.ts'
import { pyDict, type PyDict } from '../../../packages/server/src/python.ts'
import type { CommandHandler, CommandTool, InputSpec } from '../../../packages/server/src/registry.ts'
import type { DiceSource } from '../../../packages/server/src/rng.ts'
import type { Event } from '../../../packages/server/src/state.ts'
import { rollTable } from '../../../packages/server/src/tables.ts'
import { ACTIONS, meaningText, rollMeaning, tableInput, tableSchema, type MeaningTable } from './meaning.ts'
import { EVENT_FOCUS_RULE, RANDOM_EVENTS_RULE } from './rule-index.ts'

export const EVENT_FOCUS = 'mythic.event_focus'
export const RANDOM_EVENT = 'mythic.random_event'
const FOCUS_TABLE = 'mythic/event-focus'

/** The 12 results of the Random Event Focus Table, in table order. */
const FOCUSES = [
  'Remote Event', 'Ambiguous Event', 'New NPC', 'NPC Action', 'NPC Negative', 'NPC Positive', 'Move Toward A Thread',
  'Move Away From A Thread', 'Close A Thread', 'PC Negative', 'PC Positive', 'Current Context',
]

function focusId(label: string): string {
  return label.toLowerCase().replaceAll(' ', '_')
}

/** The outcomes of an event focus card and of a random event card: one per focus, each with the tone `mixed`. */
export const FOCUS_OUTCOMES = FOCUSES.map((label) => ({ id: focusId(label), label, tone: 'mixed' }))

interface Focus {
  id: string
  label: string
  roll: number
}

function rollFocus(dataDir: string, dice: DiceSource): Focus {
  const rolled = rollTable(FOCUS_TABLE, dataDir, dice)
  if (!FOCUSES.includes(rolled.result)) throw new PluginError(`the event focus table gives '${rolled.result}', which is not a Mythic focus`)
  return { id: focusId(rolled.result), label: rolled.result, roll: rolled.roll }
}

export const EVENT_FOCUS_TOOL: CommandTool = {
  description: 'Roll the Mythic Random Event Focus Table alone, for what a random event or a new development is about: '
    + 'a remote event, an NPC action, a thread, the PC, the current context and so on.',
  inputs: { type: 'object', properties: {} },
  label: 'Rolling the Mythic event focus',
}

/** The handler of the procedure `mythic.event_focus`, with the focus table in `dataDir`. */
export function eventFocus(dataDir: string): CommandHandler {
  return (_state, _command, ctx) => {
    const focus = rollFocus(dataDir, ctx.dice)
    return [{
      type: 'mechanics', procedure: EVENT_FOCUS, outcome: focus.id, dice: 'd100', rolls: [focus.roll], total: focus.roll,
      rule: EVENT_FOCUS_RULE, focus: focus.label, text: `Event focus: ${focus.label}.`,
    }]
  }
}

/**
 * Roll a random event: the focus, then the meaning table `table` of `tables` (Actions by default). `cause` says what
 * raised it, such as `fate check doubles 44`, and goes on the card and in its text. Throws `IllegalActionError` for a
 * table that is not a meaning table.
 */
export function randomEventCard(dataDir: string, dice: DiceSource, tables: MeaningTable[], table: unknown = ACTIONS, cause = ''): Event {
  const focus = rollFocus(dataDir, dice)
  const meaning = rollMeaning(dataDir, dice, tables, table)
  const card: Event = {
    type: 'mechanics', procedure: RANDOM_EVENT, outcome: focus.id, dice: 'd100', rolls: [focus.roll, ...meaning.rolls],
    total: null, rule: RANDOM_EVENTS_RULE, focus: focus.label, table: meaning.table.key, words: [...meaning.words],
    detail: `Event focus ${focus.roll}: ${focus.label}; ${meaning.detail}`,
    text: `Random event${cause ? ` (${cause})` : ''}: ${focus.label}. ${meaningText(meaning)}.`,
  }
  if (cause) card.cause = cause
  return card
}

export function randomEventInputs(tables: MeaningTable[]): PyDict<InputSpec> {
  return pyDict([['table', tableInput(tables)]])
}

export function randomEventTool(tables: MeaningTable[]): CommandTool {
  return {
    description: 'Raise a Mythic random event: the engine rolls the event focus, then the meaning table you pick '
      + '(default actions), and returns a card with the focus and two meaning words to interpret.',
    inputs: { type: 'object', properties: { table: tableSchema(tables) } },
    label: 'Raising a Mythic random event',
  }
}

/** The handler of the procedure `mythic.random_event`, over the meaning tables `tables` in `dataDir`. */
export function randomEvent(dataDir: string, tables: MeaningTable[]): CommandHandler {
  return (_state, command, ctx) => [randomEventCard(dataDir, ctx.dice, tables, (command.inputs as { table: unknown }).table)]
}
