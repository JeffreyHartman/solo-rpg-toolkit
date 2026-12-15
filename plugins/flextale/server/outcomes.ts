/**
 * The outcomes of each FlexTale table roll, by the `procedure` name of its card, ported from
 * `plugins/flextale/outcomes.py`. The plugin reads the outcome from the table text with the same keywords that decide
 * what the roll does.
 */
import type { OutcomeSpec } from '../../../packages/server/src/outcomes.ts'
import type { Registry } from '../../../packages/server/src/registry.ts'
import { CARD_RULES } from './rule-index.ts'

function o(id: string, label: string, tone: string): OutcomeSpec {
  return { id, label, tone }
}

export const OUTCOMES: Record<string, OutcomeSpec[]> = {
  encounter: [
    o('none', 'No encounter', 'good'), o('trap', 'Trap', 'bad'), o('obstacle', 'Obstacle', 'mixed'),
    o('secret', 'Secret', 'good'), o('combat', 'Combat', 'bad'),
    o('combat+treasure', 'Combat and treasure', 'mixed'), o('twice', 'Roll twice', 'mixed'),
  ],
  'encounter-detail': [
    o('trap', 'Trap', 'bad'), o('obstacle', 'Obstacle', 'mixed'), o('secret', 'Secret', 'good'),
    o('combat', 'Monsters', 'bad'), o('reroll', 'Reroll', 'mixed'),
  ],
  'difficulty-class': [
    o('normal', 'Normal difficulty', 'mixed'), o('modified', 'Modified roll', 'mixed'),
    o('susceptible', 'Susceptible', 'bad'), o('resistant', 'Resistant', 'good'),
  ],
  encounter_check: [o('success', 'Success', 'good'), o('failure', 'Failure', 'bad')],
  'simple-ai-action': [o('attack', 'Attack', 'bad'), o('flee', 'Flee', 'good'), o('other', 'Other action', 'mixed')],
  'simple-ai-target': [
    o('weakest', 'Weakest member', 'bad'), o('strongest', 'Strongest member', 'bad'),
    o('first', 'First member standing', 'bad'),
  ],
  treasure: [
    o('nothing', 'No treasure', 'mixed'), o('poison', 'Contact poison', 'bad'),
    o('more', 'Additional treasure', 'good'), o('favorable', 'Favorable treasure', 'good'),
    o('coins', 'Coins', 'good'), o('gems', 'Gems', 'good'), o('item', 'Item', 'good'),
  ],
}

/** Outcomes that `addProcedure` registers with the procedure itself. */
const PROCEDURES = ['encounter_check', 'treasure']

/** Register the outcomes of every table roll that is not a procedure of its own. */
export function register(registry: Registry): void {
  for (const [name, outcomes] of Object.entries(OUTCOMES)) {
    if (!PROCEDURES.includes(name)) registry.addOutcomes(name, outcomes, CARD_RULES[name])
  }
}
