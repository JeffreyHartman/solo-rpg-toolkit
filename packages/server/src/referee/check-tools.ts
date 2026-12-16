/** The Referee's `resolve_check` tool, which runs the `resolve_check` command of `commands/checks.ts`. */
import { CHECK_REQUESTED, checkName, RESOLVE_CHECK } from '../commands/checks.ts'
import type { Engine } from '../engine.ts'
import type { CheckRequest } from '../events.ts'
import { REFEREE } from '../state.ts'
import type { EngineTool } from './tools.ts'

const RESOLVE_CHECK_TOOL: EngineTool = {
  name: RESOLVE_CHECK,
  description:
    'Rule on a check that a module asked for when no plugin of the campaign rolls it: the wake names the request id, ' +
    'and `check_requests` in the state holds the member, the difficulty step, the reason and the procedure that asked. ' +
    'Give `outcome` success or failure and a short `reason`. The engine tells the module that asked.',
  inputSchema: {
    type: 'object',
    properties: {
      request: { type: 'string', description: 'The id of the check request, such as r1.' },
      outcome: { type: 'string', enum: ['success', 'failure'] },
      reason: { type: 'string', description: 'Why the check succeeds or fails.' },
    },
    required: ['request', 'outcome', 'reason'],
  },
  label: (engine, args) => {
    const state = engine.state()
    const request = ((state.check_requests ?? []) as (CheckRequest & { id: string })[]).find((c) => c.id === args.request)
    return request === undefined ? 'Ruling on a check' : `Ruling on ${checkName(state, request)}`
  },
  run: (engine, args) => {
    const events = engine.act({ type: RESOLVE_CHECK, request: args.request, outcome: args.outcome, reason: args.reason }, REFEREE)
    return { output: { events }, events }
  },
}

/** The `resolve_check` tool, or none when a plugin of `engine` answers `check_requested`, so no request is ever kept. */
export function checkTools(engine: Engine): EngineTool[] {
  return engine.hasResponder(CHECK_REQUESTED) ? [] : [RESOLVE_CHECK_TOOL]
}
