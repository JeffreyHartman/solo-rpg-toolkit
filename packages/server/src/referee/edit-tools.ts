/** The Referee tools `create_character` and `edit`, ported from `referee/tools.py`. `ENGINE_TOOLS` lists them. */
import { subjectName } from '../commands/edits.ts'
import type { Engine } from '../engine.ts'
import { IllegalActionError } from '../errors.ts'
import { pyDict, pyGet, pyOr, pyStr, pyTypeName, type PyDict, type PyValue } from '../python.ts'
import { ValueError } from '../rng.ts'
import { REFEREE, type Event } from '../state.ts'
import type { EngineTool, ToolOutcome } from './tools.ts'

const EDIT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    who: { type: 'string' },
    change: { type: 'string' },
    value: { type: 'string' },
    quantity: { type: 'integer', description: 'add_item: how many (default 1). remove_item: how many to take (default all).' },
    kind: { type: 'string', description: 'add_item: an item kind of the ruleset. With no kind, a name of the equipment list gets its own kind.' },
    data: {
      type: 'object',
      description:
        'add_item: fields of the kind, such as {"damage": "1d8"} for a weapon. With no kind, they go over the fields that the equipment list gives the name.',
    },
    correction: {
      type: 'boolean',
      description: 'light: true only when the light was wrong or burned already, such as a torch taken from a wall. It uses no item and no turn.',
    },
    reason: { type: 'string' },
  },
  required: ['who', 'change', 'value', 'reason'],
}

/** Python's `dict(value)` of a JSON value: a copy of a dict, or a dict of a list of key and value pairs. */
function dictOf(value: unknown): PyDict<PyValue> {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) return pyDict(Object.entries(value as Record<string, PyValue>))
  if (!Array.isArray(value) && typeof value !== 'string') throw new TypeError(`'${pyTypeName(value)}' object is not iterable`)
  const pairs = [...value].map((pair: unknown, n) => {
    if (typeof pair !== 'string' && !Array.isArray(pair)) {
      throw new TypeError(`cannot convert dictionary update sequence element #${n} to a sequence`)
    }
    if (pair.length !== 2) throw new ValueError(`dictionary update sequence element #${n} has length ${pair.length}; 2 is required`)
    return [pyStr(pair[0]), pair[1] as PyValue] as const
  })
  return pyDict(pairs)
}

function createCharacter(engine: Engine, args: Record<string, unknown>): ToolOutcome {
  const form = engine.creationForm()
  if (form === null) throw new IllegalActionError("this campaign's ruleset has no creation procedure")
  const command = { type: 'procedure', name: form.procedure, inputs: dictOf(pyOr(args.inputs, pyDict())) }
  const events = engine.act(command, REFEREE)
  return { output: { events, party: engine.state().party.members }, events }
}

function edit(engine: Engine, args: Record<string, unknown>): ToolOutcome {
  const command: Record<string, unknown> = { type: 'edit' }
  for (const key of ['who', 'change', 'value', 'reason']) command[key] = pyGet(args, key, null)
  for (const key of ['quantity', 'kind', 'data', 'correction']) if (Object.hasOwn(args, key)) command[key] = args[key]
  const events = engine.act(command, REFEREE)
  const capped = events.find((e) => e.type === 'hp_changed' && e.over_max)
  return { output: capped === undefined ? { events } : { events, note: atMaximum(capped) }, events }
}

function atMaximum(changed: Event): string {
  const note = `The hit points are at the maximum, ${pyStr(changed.hp)}.`
  return changed.side === 'member' ? `${note} The change max_hp raises the maximum.` : note
}

export const CREATE_CHARACTER_TOOL: EngineTool = {
  name: 'create_character',
  description:
    "Make the player's character with the ruleset's creation procedure, once the player has agreed on its choices. " +
    '`inputs` holds the inputs that the state tool lists under `creation`. The engine rolls any dice. The result lists the events and the party.',
  inputSchema: { inputs: 'dict' },
  label: () => 'Creating a character',
  run: createCharacter,
}

export const EDIT_TOOL: EngineTool = {
  name: 'edit',
  description:
    "Change a party member, a monster, or the party's items and coins when no procedure fits, with a one-line reason the player sees. " +
    "`who` is a member's id from the state tool, a monster id, or `party` for the party's items and coins. `change` is " +
    'add_item (a new item on a member or the party), remove_item, ' +
    'light (a member lights a light source, which uses its item, and in a fight the turn of the member), hp, max_hp (the maximum hit points of a member), ' +
    'ac_modifier (the AC modifier of a member, where a positive number makes the AC better), xp (the XP of a member), condition, clear_condition, or ' +
    'coins (on a member or the party). `value` is the name of a new item, the id of an item to remove from `state.items`, ' +
    'the light source, the condition, for coins a signed amount and coin such as +30 gp, ' +
    'for max_hp and ac_modifier the new number, for xp a whole number to add such as 50, ' +
    'or for hp a signed change such as -3 or -1d6: the engine rolls any dice. Never pass a die result.',
  inputSchema: EDIT_SCHEMA,
  label: (engine, args) => {
    const who = pyGet(args, 'who', null)
    return `Changing ${who === null ? 'the state' : subjectName(engine.state(), pyStr(who))}`
  },
  run: edit,
}
