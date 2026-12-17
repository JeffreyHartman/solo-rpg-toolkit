/**
 * The Referee command of a Mythic procedure. Only a command becomes a Referee tool (`referee/command-tools.ts`), so
 * each Mythic procedure that the Referee starts has a command of the same name, which runs the procedure at its
 * confirm level.
 */
import { confirmLevel, runProcedure, type JudgmentRun } from '../../../packages/server/src/commands/procedures.ts'
import { keepProposal } from '../../../packages/server/src/commands/proposals.ts'
import { checkProcedure } from '../../../packages/server/src/death.ts'
import { prepare } from '../../../packages/server/src/proposals.ts'
import { pyDict, pyStr, type PyValue } from '../../../packages/server/src/python.ts'
import {
  AUTO, REFEREE, type CommandContext, type CommandHandler, type CommandTool, type ProcedureOptions, type Registry,
} from '../../../packages/server/src/registry.ts'
import { WAKE, type State } from '../../../packages/server/src/state.ts'

/** The procedure run of a plugin command, for `runProcedure` and `raiseJudgment`. */
export function procedureRun(registry: Registry, state: State, ctx: CommandContext): JudgmentRun {
  return { state, registry, settings: ctx.settings, context: ctx }
}

/**
 * A command handler that runs the procedure `name` of `registry` with the command fields as its inputs: at once at
 * the confirm level Auto, and as a pending proposal at Confirm, with the field `reason` on the card. A run at Auto
 * drops the wake of `mythic.interpretation`, since the Referee reads the result in the turn that started it.
 */
export function procedureCommand(registry: Registry, name: string): CommandHandler {
  return (state, command, ctx) => {
    const procedure = registry.procedures[name]!
    const raw = pyDict(Object.entries(command).filter(([key]) => key !== 'type' && key !== 'reason')) as Record<string, PyValue>
    checkProcedure(state, name, raw, registry.creationProcedure)
    const [inputs, target] = prepare(procedure, state, raw, REFEREE, ctx)
    if (confirmLevel(registry, ctx.settings, name) === AUTO) {
      return runProcedure(procedureRun(registry, state, ctx), procedure, inputs, target, REFEREE).filter((e) => e.type !== WAKE)
    }
    return keepProposal(state, procedure, inputs, target, pyStr(command.reason ?? ''))
  }
}

/** Adds the Auto procedure `name` with `handler`, and its Referee command of the same name with the tool `tool`. */
export function addRefereeProcedure(registry: Registry, name: string, handler: CommandHandler, options: ProcedureOptions, tool: CommandTool): void {
  registry.addProcedure(name, handler, AUTO, options)
  registry.addCommand(name, procedureCommand(registry, name), [REFEREE], tool)
}
