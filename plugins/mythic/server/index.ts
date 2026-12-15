/**
 * The Mythic GME module: the fate check and the chaos factor. It reads no ruleset facts, so it works with any ruleset.
 *
 * Its plugin data lives in `state.mythic` (`chaos.ts`). Its web part is the Mythic dock panel in `plugins/mythic/web/`.
 */
import { AUTO, PLAYER, REFEREE, type Plugin, type Registry } from '../../../packages/server/src/registry.ts'
import { CHAOS_CARD, CHAOS_OUTCOMES, MYTHIC, SET_CHAOS, setChaos, startData } from './chaos.ts'
import { CHART, CHECK, FATE_CHECK, FATE_CHECK_TOOL, FATE_INPUTS, FATE_METHOD, FATE_OUTCOMES, fateCheck } from './fate.ts'
import { procedureCommand } from './referee.ts'
import { CHAOS_FACTOR_RULE, FATE_CHART_RULE, RULES } from './rule-index.ts'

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
  }
}
