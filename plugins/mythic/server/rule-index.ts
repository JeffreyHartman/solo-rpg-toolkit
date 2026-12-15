/**
 * The Mythic rule index (ADR 0008): the section and pages of each Mythic GME 2e rule that a card cites.
 *
 * It holds names and page numbers only.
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

export const RULES: PyDict<RuleSpecData> = pyDict([
  [FATE_CHART_RULE, section('The Fate Chart', '18-24', 'fate-questions.md')],
  [FATE_CHECK_RULE, section('The Fate Check', '25-26', 'fate-questions.md')],
  [CHAOS_FACTOR_RULE, section('Chaos Factor', '9-10', 'mythic-adventures.md')],
  [RANDOM_EVENTS_RULE, section('Random Events', '35-36', 'random-events.md')],
  [EVENT_FOCUS_RULE, section('Event Focus', '36-43', 'random-events.md')],
  [MEANING_RULE, section('Event Meaning', '46-48', 'random-events.md')],
  [ELEMENTS_RULE, section('Meaning Tables: Elements', '87-105', 'discovering-meaning.md')],
  [ADVENTURE_LISTS_RULE, section('Adventure Lists', '44-45', 'random-events.md')],
])
