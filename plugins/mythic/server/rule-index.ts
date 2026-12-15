/**
 * The Mythic rule index (ADR 0008): the section and pages of each Mythic GME 2e rule that a card cites.
 *
 * Each `file` and `heading` names a section of the bundled rule text in `plugins/mythic/rules/` (ADR 0020).
 */
import { pyDict, type PyDict } from '../../../packages/server/src/python.ts'
import type { RuleSpecData } from '../../../packages/server/src/rules.ts'

const BOOK = 'Mythic GME 2e'

function section(name: string, pages: string, file: string): RuleSpecData {
  return pyDict([['book', BOOK], ['section', name], ['pages', pages], ['file', file], ['heading', name]])
}

export const FATE_CHART_RULE = 'mythic.fate_chart'
export const FATE_CHECK_RULE = 'mythic.fate_check'
export const CHAOS_FACTOR_RULE = 'mythic.chaos_factor'
export const RANDOM_EVENTS_RULE = 'mythic.random_events'
export const EVENT_FOCUS_RULE = 'mythic.event_focus'
export const MEANING_RULE = 'mythic.meaning_tables'
export const ELEMENTS_RULE = 'mythic.elements_tables'
export const ADVENTURE_LISTS_RULE = 'mythic.adventure_lists'
export const SCENE_CHECK_RULE = 'mythic.scene_check'
export const SCENE_ADJUSTMENT_RULE = 'mythic.scene_adjustment'
export const END_OF_SCENE_RULE = 'mythic.end_of_scene'

export const RULES: PyDict<RuleSpecData> = pyDict([
  [FATE_CHART_RULE, section('The Fate Chart', '18-25', 'fate-questions.md')],
  [FATE_CHECK_RULE, section('The Fate Check', '25-26', 'fate-questions.md')],
  [CHAOS_FACTOR_RULE, section('The Chaos Factor', '19-23', 'fate-questions.md')],
  [RANDOM_EVENTS_RULE, section('Random Events', '35-51', 'random-events.md')],
  [EVENT_FOCUS_RULE, section('Event Focus', '36-41', 'random-events.md')],
  [MEANING_RULE, section('Event Meaning', '46-51', 'random-events.md')],
  [ELEMENTS_RULE, section('Elements Meaning Tables', '51', 'random-events.md')],
  [ADVENTURE_LISTS_RULE, section('Lists As Random Tables', '44-46', 'random-events.md')],
  [SCENE_CHECK_RULE, section('Testing The Expected Scene', '67', 'scenes.md')],
  [SCENE_ADJUSTMENT_RULE, section('Scene Adjustment Table', '70-72', 'scenes.md')],
  [END_OF_SCENE_RULE, section('End Of Scene Bookkeeping', '111-114', 'scenes.md')],
])
