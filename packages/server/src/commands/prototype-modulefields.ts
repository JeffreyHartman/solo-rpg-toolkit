/**
 * PROTOTYPE (#131), never merge. The `set_module_field` command: an edit of a campaign field of one module, for the
 * module panel. It takes the fields of `set_field` (`field`, `part`, `value`, and the list shapes `op`, `row` and
 * `cell`), with `plugin` in place of `who`. The values are in `state[plugin]`.
 */
import { IllegalActionError } from '../errors.ts'
import { pyDict, pyOr, pyStr } from '../python.ts'
import type { CommandFamily } from './command.ts'
import { editSubject } from './fieldedits.ts'

export const moduleFieldCommands: CommandFamily = {
  set_module_field: (run) => {
    const plugin = pyStr(pyOr(run.command.plugin, ''))
    const specs = run.registry.campaignFields.filter((f) => f.plugin === plugin)
    if (specs.length === 0) throw new IllegalActionError(`the plugin '${plugin}' has no campaign fields`)
    if (!Object.hasOwn(run.state, plugin)) run.state[plugin] = pyDict()
    const label = run.registry.pluginInfo.find((p) => p.name === plugin)?.label ?? plugin
    const events = editSubject(run.state, label, run.state[plugin] as Record<string, unknown>, specs, run.command)
    return events.map((event) => ({ ...event, plugin }))
  },
}
