/** The Referee tools `create_character` and `edit`, ported from `referee/tools.py`. `ENGINE_TOOLS` lists them. */
import type { Engine } from '../engine.ts'
import { IllegalActionError } from '../errors.ts'
import { pyDict, pyGet, pyOr, pyStr, pyTypeName, type PyDict, type PyValue } from '../python.ts'
import { ValueError } from '../rng.ts'
import { REFEREE } from '../state.ts'
import type { EngineTool, ToolOutcome } from './tools.ts'

const EDIT_INPUT = { who: 'str', change: 'str', value: 'str', reason: 'str' }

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
  for (const key of Object.keys(EDIT_INPUT)) command[key] = pyGet(args, key, null)
  const events = engine.act(command, REFEREE)
  return { output: { events }, events }
}

export const CREATE_CHARACTER_TOOL: EngineTool = {
  name: 'create_character',
  description:
    "Make the player's character with the ruleset's creation procedure, once the player has agreed on its choices. " +
    '`inputs` holds the inputs that the state tool lists under `creation`. The engine rolls any dice, and the result ' +
    'lists the events and the party.',
  inputSchema: { inputs: 'dict' },
  label: () => 'Creating a character',
  run: createCharacter,
}

export const EDIT_TOOL: EngineTool = {
  name: 'edit',
  description:
    'Change a party member, a monster, or the party gear when no procedure fits, with a one-line reason the player sees. ' +
    "`who` is a member's id from the state tool, a monster id, or `party` for the party gear and coins. `change` is add_item, remove_item, " +
    "light (a member lights a torch or lantern that joins the party's light), hp, condition, clear_condition, or " +
    'coins (the party only). `value` is the item, the condition, for coins a signed amount and coin such as +30 gp, ' +
    'or for hp a signed change such as -3 or -1d6: the engine rolls any dice. Never pass a die result.',
  inputSchema: EDIT_INPUT,
  label: (_engine, args) => `Changing ${pyStr(pyOr(pyGet(args, 'who', null), 'the state'))}`,
  run: edit,
}
