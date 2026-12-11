/**
 * PROTOTYPE (#131), never merge. A stand-in for a second module, so that the module panel shows two plugins. It has
 * the names that ADR 0018 gives the Ironsworn oracles module, but its words are invented and are not Ironsworn text.
 */
import { pyDict, pyStr, pyStrip, type PyDict, type PyValue } from '../../python.ts'
import { AUTO, type Plugin, type Registry } from '../../registry.ts'
import type { RuleSpecData } from '../../rules.ts'
import type { Event } from '../../state.ts'

const ODDS: [string, number][] = [['Small chance', 10], ['Unlikely', 25], ['50/50', 50], ['Likely', 75], ['Almost certain', 90]]
const ACTIONS = ['Guard', 'Hunt', 'Burn', 'Trade', 'Mourn', 'Follow', 'Break', 'Hide', 'Swear', 'Carry']
const THEMES = ['Debt', 'Winter', 'Kin', 'Iron', 'Omen', 'Border', 'Hunger', 'Oath', 'Ruin', 'Road']

const RULES: PyDict<RuleSpecData> = pyDict([
  ['ironsworn_oracles.stand_in', pyDict([
    ['book', 'Prototype oracles'], ['section', 'Stand-in tables'], ['pages', null],
    ['about', 'A stand-in for a second module in the module panel prototype. Its words are invented.'],
  ])],
])

export class OraclesPrototype implements Plugin {
  readonly name = 'ironsworn_oracles'
  readonly kind = 'generator' as const
  readonly label = 'Ironsworn oracles (stand-in)'

  register(registry: Registry): void {
    registry.addRules(RULES)
    registry.addProcedure('ironsworn_oracles.ask_the_oracle', (_state, command, ctx): Event[] => {
      const inputs = command.inputs as PyDict<PyValue>
      const [label, chance] = ODDS.find(([name]) => name === inputs.odds)!
      const roll = ctx.dice.roll(1, 100)
      const outcome = roll <= chance ? 'yes' : 'no'
      const question = pyStrip(pyStr(inputs.question ?? ''))
      return [{
        type: 'mechanics', procedure: 'ironsworn_oracles.ask_the_oracle', outcome, dice: 'd100', rolls: [roll], total: roll,
        ranges: [{ outcome: 'yes', min: 1, max: chance }, { outcome: 'no', min: chance + 1, max: 100 }].map((r) => pyDict(Object.entries(r))),
        text: `${question ? `“${question}” ` : ''}${label}: ${outcome === 'yes' ? 'Yes' : 'No'}.`,
      }]
    }, AUTO, {
      label: 'Ask the oracle', kind: 'ask', about: 'A yes or no question, with the odds.',
      inputs: pyDict([
        ['odds', { type: 'string', label: 'Odds', choices: ODDS.map(([name]) => name), default: '50/50', display: 'scale' }],
        ['question', { type: 'string', label: 'Question', default: '', placeholder: 'Does the ford hold?' }],
      ]),
      quick: [{ label: '50/50', inputs: { odds: '50/50' } }, { label: 'Likely', inputs: { odds: 'Likely' } }],
      outcomes: [{ id: 'yes', label: 'Yes', tone: 'mixed' }, { id: 'no', label: 'No', tone: 'mixed' }],
      rule: 'ironsworn_oracles.stand_in',
    })
    registry.addProcedure('ironsworn_oracles.action_theme', (_state, _command, ctx): Event[] => {
      const a = ctx.dice.roll(1, 10)
      const b = ctx.dice.roll(1, 10)
      const headline = `${ACTIONS[a - 1]} / ${THEMES[b - 1]}`
      return [{
        type: 'mechanics', procedure: 'ironsworn_oracles.action_theme', outcome: 'pair', headline, dice: 'd10', rolls: [a, b],
        total: null, text: `${headline}. Action and theme.`,
      }]
    }, AUTO, {
      label: 'Action and theme', kind: 'inspire', about: 'One action word and one theme word.',
      quick: [{ label: 'Action and theme', inputs: {} }],
      outcomes: [{ id: 'pair', label: 'Action and theme', tone: 'mixed' }], rule: 'ironsworn_oracles.stand_in',
    })
  }
}
