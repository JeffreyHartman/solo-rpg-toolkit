/**
 * The Referee's `pass_time` and `set_time` tools (#166), which run the `pass_time` and `set_time` commands of
 * `commands/time.ts`, and the time rules of the Referee guide. A ruleset with no time units gets neither.
 */
import type { Engine } from '../engine.ts'
import { pyStr } from '../python.ts'
import { REFEREE } from '../state.ts'
import { unitKeys, type TimeUnit } from '../time.ts'
import type { EngineTool } from './tools.ts'

/** The Referee guide's time rules, which the system prompt holds when the ruleset declares time units. */
export const TIME_GUIDE = `Time:
- Pass time with \`mcp__engine__pass_time\` only for story time that no procedure counted, such as a long talk or a night at the inn.
- A procedure that passes time (a move, a link with a \`time\`, a search, a rest) already passed it. Never pass that time again.
- A long pass that something can stop part-way, such as a night of rest in the dungeon, is a plugin procedure: propose it, and do not use \`mcp__engine__pass_time\`.
- Use \`mcp__engine__set_time\` only to fix a mistake in the time. It burns no light and wakes no monster.`

function schema(units: readonly TimeUnit[], amount: string): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      amount: { type: 'integer', description: amount },
      unit: { type: 'string', description: `The key of a time unit of the ruleset: ${unitKeys(units)}.` },
    },
    required: ['amount', 'unit'],
  }
}

function amountText(engine: Engine, args: Record<string, unknown>): string {
  const unit = engine.timeUnits().find((u) => u.key === args.unit)
  const amount = pyStr(args.amount ?? '')
  return unit === undefined ? `${amount} ${pyStr(args.unit ?? '')}` : `${amount} ${args.amount === 1 ? unit.label : unit.plural}`
}

function runCommand(type: string): EngineTool['run'] {
  return (engine, args) => {
    const events = engine.act({ type, amount: args.amount, unit: args.unit }, REFEREE)
    return { output: { events }, events }
  }
}

/** The time tools of `engine`, or none when its ruleset declares no time units. */
export function timeTools(engine: Engine): EngineTool[] {
  const units = engine.timeUnits()
  if (!units.length) return []
  return [
    {
      name: 'pass_time',
      description:
        'Pass time forward by an amount of a ruleset time unit, for story time that no procedure counted. ' +
        'Triggers act on it: light burns and a wandering monster check can run.',
      inputSchema: schema(units, 'How many of the unit pass, 1 or more.'),
      label: (e, args) => `Passing ${amountText(e, args)}`,
      run: runCommand('pass_time'),
    },
    {
      name: 'set_time',
      description:
        'Set the time to an amount of a ruleset time unit since the campaign started, forward or back, to fix a ' +
        'mistake. It burns no light and runs no trigger.',
      inputSchema: schema(units, 'The time since the campaign started, in the unit, 0 or more.'),
      label: (e, args) => `Setting the time to ${amountText(e, args)}`,
      run: runCommand('set_time'),
    },
  ]
}
