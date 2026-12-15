/**
 * The Referee command of a Mythic procedure. Only a command becomes a Referee tool (`referee/command-tools.ts`), so
 * each Mythic procedure that the Referee starts has a command of the same name, which runs the procedure at its
 * confirm level.
 */
import { confirmLevel } from '../../../packages/server/src/commands/procedures.ts'
import { keepProposal } from '../../../packages/server/src/commands/proposals.ts'
import { prepare } from '../../../packages/server/src/proposals.ts'
import { pyDict, pyStr, type PyValue } from '../../../packages/server/src/python.ts'
import { AUTO, REFEREE, type CommandHandler, type Registry } from '../../../packages/server/src/registry.ts'
import type { CampaignSettings } from '../../../packages/server/src/settings.ts'

/**
 * A command handler that runs the procedure `name` of `registry` with the command fields as its inputs: at once at
 * the confirm level Auto, and as a pending proposal at Confirm, with the field `reason` on the card. At Auto it calls
 * the handler directly, not `runProcedure`, so it suits only a procedure with no target number and no judgment call.
 */
export function procedureCommand(registry: Registry, name: string): CommandHandler {
  return (state, command, ctx) => {
    const procedure = registry.procedures[name]!
    const raw = pyDict(Object.entries(command).filter(([key]) => key !== 'type' && key !== 'reason')) as Record<string, PyValue>
    const [inputs, target] = prepare(procedure, state, raw, REFEREE, ctx)
    if (confirmLevel(registry, ctx.settings as CampaignSettings, name) === AUTO) {
      return procedure.handler(state, { type: 'procedure', name, inputs }, ctx)
    }
    return keepProposal(state, procedure, inputs, target, pyStr(command.reason ?? ''))
  }
}
