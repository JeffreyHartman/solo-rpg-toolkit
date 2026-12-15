/** The Referee tools `monster_action` and `start_fight`, ported from `referee/tools.py`. `ENGINE_TOOLS` lists them. */
import type { Engine } from '../engine.ts'
import { pyGet, pyOr, pyStr, pyStrip } from '../python.ts'
import { REFEREE } from '../state.ts'
import type { EngineTool, ToolOutcome } from './tools.ts'

const MONSTER_ACTION_INPUT = { monster: 'str', kind: 'str', action: 'str', target: 'str', reason: 'str' }

const START_FIGHT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    tokens: {
      type: 'array', items: { type: 'string' },
      description: "Ids of monster tokens in the party's area, from the token tool or the state.",
    },
    reason: { type: 'string', description: 'Why the fight starts.' },
  },
  required: ['tokens', 'reason'],
}

function startFight(engine: Engine, args: Record<string, unknown>): ToolOutcome {
  const command = { type: 'ose.start_fight', tokens: pyGet(args, 'tokens', null), reason: pyGet(args, 'reason', null) }
  const events = engine.act(command, REFEREE)
  return { output: { events, combat: pyGet(engine.state(), 'combat', null) }, events }
}

function monsterAction(engine: Engine, args: Record<string, unknown>): ToolOutcome {
  const command: Record<string, unknown> = { type: 'ose.monster_action' }
  for (const key of Object.keys(MONSTER_ACTION_INPUT)) command[key] = pyGet(args, key, null)
  const events = engine.act(command, REFEREE)
  return { output: { events, combat: pyGet(engine.state(), 'combat', null) }, events }
}

export const MONSTER_ACTION_TOOL: EngineTool = {
  name: 'monster_action',
  description:
    'Take the turn of a monster that waits for you, where the ruleset guide says, when no plugin runs the monsters. ' +
    '`kind` is attack (the id of the party member in `target`, from the state tool), flee, or other (pass target ""). ' +
    "`action` says what it does, and `reason` why. The engine rolls any attack and damage with the campaign's rules.",
  inputSchema: MONSTER_ACTION_INPUT,
  label: (_engine, args) => pyStrip(`Acting for monster ${pyStr(pyOr(pyGet(args, 'monster', null), ''))}`),
  run: monsterAction,
}

export const START_FIGHT_TOOL: EngineTool = {
  name: 'start_fight',
  description:
    "Start a fight against monster tokens in the party's area, where the ruleset guide says: the monsters join the " +
    'combat frame and the engine rolls their hit points and initiative. During a fight, the tokens join it. Place each ' +
    'token first with the token tool.',
  inputSchema: START_FIGHT_SCHEMA,
  label: () => 'Starting a fight',
  run: startFight,
}
