/**
 * The Mythic GME module: the fate check, the chaos factor, the meaning tables, the event focus, random events, the
 * threads and characters lists, and Start scene and End scene. It reads no ruleset facts, so it works with any ruleset.
 *
 * Its plugin data lives in `state.mythic` (`chaos.ts`). Its web part is the Mythic dock panel in `plugins/mythic/web/`.
 */
import { BROADCAST } from '../../../packages/server/src/events.ts'
import { pyDict } from '../../../packages/server/src/python.ts'
import { AUTO, PLAYER, REFEREE, type Plugin, type Registry } from '../../../packages/server/src/registry.ts'
import { CHAOS_CARD, CHAOS_OUTCOMES, MYTHIC, SET_CHAOS, setChaos, startData } from './chaos.ts'
import { CHART, CHECK, FATE_CHECK, FATE_CHECK_TOOL, FATE_INPUTS, FATE_METHOD, FATE_OUTCOMES, fateCheck } from './fate.ts'
import {
  ADD_ENTRY, addEntry, CHARACTERS, DRAW_CHARACTER, DRAW_OUTCOMES, DRAW_THREAD, drawEntry, drawTool, EDIT_ENTRY, editEntry, LIST_CHANGED,
  REMOVE_ENTRY, removeEntry, THREADS,
} from './lists.ts'
import { MEANING, MEANING_OUTCOMES, meaningProcedure, meaningTables, meaningTool, tableInput } from './meaning.ts'
import {
  EVENT_FOCUS, EVENT_FOCUS_TOOL, eventFocus, FOCUS_OUTCOMES, RANDOM_EVENT, randomEvent, randomEventInputs, randomEventTool,
} from './random-event.ts'
import { END_OUTCOMES, END_SCENE, END_SCENE_CATEGORY, END_SCENE_TOOL, endScene, endSceneCommand } from './end-scene.ts'
import { procedureCommand } from './referee.ts'
import { ADJUSTMENT_OUTCOMES, SCENE_ADJUSTMENT, SCENE_OUTCOMES, START_INPUTS, START_SCENE, START_SCENE_TOOL, startScene } from './scenes.ts'
import {
  ADVENTURE_LISTS_RULE, CHAOS_FACTOR_RULE, EVENT_FOCUS_RULE, FATE_CHART_RULE, MEANING_RULE, RANDOM_EVENTS_RULE, END_OF_SCENE_RULE, RULES, SCENE_ADJUSTMENT_RULE, SCENE_CHECK_RULE,
} from './rule-index.ts'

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

  /**
   * `dataDir` holds `charts/mythic-fate.json` and the meaning and event focus tables under `tables/`, and `textDir`
   * the bundled Mythic 2e rule text (ADR 0020).
   */
  constructor(dataDir: string, textDir: string) {
    this.dataDir = dataDir
    this.textDir = textDir
  }

  register(registry: Registry): void {
    registry.addRules(RULES, this.textDir)
    registry.addStateDefault(MYTHIC, startData)
    registry.addSetting(MYTHIC, FATE_METHOD, 'Fate method: chart (d100) or check (2d10)', [CHART, CHECK], CHART)
    const tables = meaningTables(this.dataDir)
    registry.addProcedure(FATE_CHECK, fateCheck(this.dataDir, tables), AUTO, {
      label: 'Fate check', inputs: FATE_INPUTS, outcomes: FATE_OUTCOMES, rule: FATE_CHART_RULE,
    })
    registry.addCommand(FATE_CHECK, procedureCommand(registry, FATE_CHECK), [REFEREE], FATE_CHECK_TOOL)
    registry.addProcedure(MEANING, meaningProcedure(this.dataDir, tables), AUTO, {
      label: 'Meaning', inputs: pyDict([['table', tableInput(tables)]]), outcomes: MEANING_OUTCOMES, rule: MEANING_RULE,
    })
    registry.addCommand(MEANING, procedureCommand(registry, MEANING), [REFEREE], meaningTool(tables))
    registry.addProcedure(EVENT_FOCUS, eventFocus(this.dataDir), AUTO, {
      label: 'Event focus', outcomes: FOCUS_OUTCOMES, rule: EVENT_FOCUS_RULE,
    })
    registry.addCommand(EVENT_FOCUS, procedureCommand(registry, EVENT_FOCUS), [REFEREE], EVENT_FOCUS_TOOL)
    registry.addProcedure(RANDOM_EVENT, randomEvent(this.dataDir, tables), AUTO, {
      label: 'Random event', inputs: randomEventInputs(tables), outcomes: FOCUS_OUTCOMES, rule: RANDOM_EVENTS_RULE,
    })
    registry.addCommand(RANDOM_EVENT, procedureCommand(registry, RANDOM_EVENT), [REFEREE], randomEventTool(tables))
    registry.addCommand(SET_CHAOS, setChaos, [PLAYER])
    registry.addOutcomes(CHAOS_CARD, CHAOS_OUTCOMES, CHAOS_FACTOR_RULE)
    registerLists(registry)
    registry.addProcedure(START_SCENE, startScene(this.dataDir, tables), AUTO, {
      label: 'Start scene', inputs: START_INPUTS, outcomes: SCENE_OUTCOMES, rule: SCENE_CHECK_RULE,
    })
    registry.addCommand(START_SCENE, procedureCommand(registry, START_SCENE), [REFEREE], START_SCENE_TOOL)
    registry.addOutcomes(SCENE_ADJUSTMENT, ADJUSTMENT_OUTCOMES, SCENE_ADJUSTMENT_RULE)
    registry.addJudgmentCategory(END_SCENE_CATEGORY, 'End of scene: the chaos factor and list changes')
    registry.addProcedure(END_SCENE, endScene, AUTO, {
      label: 'End scene', judgmentCategories: [END_SCENE_CATEGORY], outcomes: END_OUTCOMES, rule: END_OF_SCENE_RULE,
    })
    registry.addCommand(END_SCENE, endSceneCommand(registry), [REFEREE], END_SCENE_TOOL)
  }
}
