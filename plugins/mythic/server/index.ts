/**
 * The Mythic GME module: the fate check, the chaos factor, and the threads and characters lists. It reads no ruleset facts, so it works with any ruleset.
 *
 * Its plugin data lives in `state.mythic` (`chaos.ts`). Its web part is the Mythic dock panel in `plugins/mythic/web/`.
 */
import { BROADCAST } from '../../../packages/server/src/events.ts'
import { AUTO, PLAYER, REFEREE, type Plugin, type Registry } from '../../../packages/server/src/registry.ts'
import { CHAOS_CARD, CHAOS_OUTCOMES, MYTHIC, SET_CHAOS, setChaos, startData } from './chaos.ts'
import { CHART, CHECK, FATE_CHECK, FATE_CHECK_TOOL, FATE_INPUTS, FATE_METHOD, FATE_OUTCOMES, fateCheck } from './fate.ts'
import {
  ADD_ENTRY, addEntry, CHARACTERS, DRAW_CHARACTER, DRAW_OUTCOMES, DRAW_THREAD, drawEntry, drawTool, EDIT_ENTRY, editEntry, LIST_CHANGED,
  REMOVE_ENTRY, removeEntry, THREADS,
} from './lists.ts'
import { procedureCommand } from './referee.ts'
import { ADVENTURE_LISTS_RULE, CHAOS_FACTOR_RULE, FATE_CHART_RULE, RULES } from './rule-index.ts'

function registerLists(registry: Registry): void {
  registry.addEvent(LIST_CHANGED, BROADCAST, 'The player added, edited or removed an entry of the threads or characters list.')
  registry.addCommand(ADD_ENTRY, addEntry, [PLAYER])
  registry.addCommand(EDIT_ENTRY, editEntry, [PLAYER])
  registry.addCommand(REMOVE_ENTRY, removeEntry, [PLAYER])
  for (const [list, name, label] of [[THREADS, DRAW_THREAD, 'Draw a thread'], [CHARACTERS, DRAW_CHARACTER, 'Draw a character']] as const) {
    registry.addProcedure(name, drawEntry(list, name, ADVENTURE_LISTS_RULE), AUTO, { label, outcomes: DRAW_OUTCOMES, rule: ADVENTURE_LISTS_RULE })
    registry.addCommand(name, procedureCommand(registry, name), [REFEREE], drawTool(list))
  }
}

export class MythicPlugin implements Plugin {
  readonly name = MYTHIC
  readonly kind = 'module' as const
  private readonly dataDir: string
  private readonly textDir: string

  /** `dataDir` holds `charts/mythic-fate.json`, and `textDir` the bundled Mythic 2e rule text (ADR 0020). */
  constructor(dataDir: string, textDir: string) {
    this.dataDir = dataDir
    this.textDir = textDir
  }

  register(registry: Registry): void {
    registry.addRules(RULES, this.textDir)
    registry.addStateDefault(MYTHIC, startData)
    registry.addSetting(MYTHIC, FATE_METHOD, 'Fate method: chart (d100) or check (2d10)', [CHART, CHECK], CHART)
    registry.addProcedure(FATE_CHECK, fateCheck(this.dataDir), AUTO, {
      label: 'Fate check', inputs: FATE_INPUTS, outcomes: FATE_OUTCOMES, rule: FATE_CHART_RULE,
    })
    registry.addCommand(FATE_CHECK, procedureCommand(registry, FATE_CHECK), [REFEREE], FATE_CHECK_TOOL)
    registry.addCommand(SET_CHAOS, setChaos, [PLAYER])
    registry.addOutcomes(CHAOS_CARD, CHAOS_OUTCOMES, CHAOS_FACTOR_RULE)
    registerLists(registry)
  }
}
