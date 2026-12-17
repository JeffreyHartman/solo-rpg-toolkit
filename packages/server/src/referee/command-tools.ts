/** The Referee tools that `RefereeTools` makes from the plugin commands that the Referee can start (#189). */
import type { Engine } from '../engine.ts'
import type { CommandTool } from '../registry.ts'
import { REFEREE } from '../state.ts'
import type { EngineTool } from './tools.ts'

/** The Referee tool of the plugin command `commandType`, named with `-` for the dot, such as `ose-monster_action`. */
export function commandTool(commandType: string, tool: CommandTool): EngineTool {
  return {
    name: commandType.replace('.', '-'),
    description: tool.description,
    inputSchema: tool.inputs,
    label: () => tool.label ?? `Running ${commandType}`,
    run: (engine, args) => {
      const events = engine.act({ ...args, type: commandType }, REFEREE)
      return { output: { events }, events }
    },
  }
}

/** The Referee tools of the plugin commands of `engine`, in the order the plugins registered them. */
export function commandTools(engine: Engine): EngineTool[] {
  return engine.commandTools().map(([commandType, tool]) => commandTool(commandType, tool))
}
