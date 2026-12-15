/**
 * The Mythic fate check: a yes/no question with odds, read against the chaos factor, by the fate chart (d100) or the
 * 2d10 fate check, as the setting `mythic.fate_method` picks.
 *
 * The player starts it as the procedure `mythic.fate_check`. The Referee starts it as the command of the same name
 * (`referee.ts`), which is its tool `mythic-fate_check`.
 */
import { readFileSync } from 'node:fs'
import { PluginError } from '../../../packages/server/src/errors.ts'
import { loads, pyDict, pyPath, pyStr, type PyValue } from '../../../packages/server/src/python.ts'
import type { CommandContext, CommandHandler, CommandTool, InputSpec } from '../../../packages/server/src/registry.ts'
import type { CampaignSettings } from '../../../packages/server/src/settings.ts'
import type { Event } from '../../../packages/server/src/state.ts'
import { MYTHIC, mythicData } from './chaos.ts'
import { ACTIONS, type MeaningTable } from './meaning.ts'
import { randomEventCard } from './random-event.ts'
import { FATE_CHART_RULE, FATE_CHECK_RULE } from './rule-index.ts'

export const FATE_CHECK = 'mythic.fate_check'

/** The odds of a fate question, from Certain to Impossible: the rows of the fate chart. */
export const ODDS = [
  'certain', 'nearly_certain', 'very_likely', 'likely', '50_50', 'unlikely', 'very_unlikely', 'nearly_impossible', 'impossible',
] as const
type Odds = (typeof ODDS)[number]

const ODDS_LABELS: Record<Odds, string> = {
  certain: 'Certain', nearly_certain: 'Nearly certain', very_likely: 'Very likely', likely: 'Likely', '50_50': '50/50',
  unlikely: 'Unlikely', very_unlikely: 'Very unlikely', nearly_impossible: 'Nearly impossible', impossible: 'Impossible',
}

export const FATE_METHOD = 'fate_method'
export const CHART = 'chart'
export const CHECK = 'check'

export type Answer = 'exceptional_yes' | 'yes' | 'no' | 'exceptional_no'

const ANSWER_LABELS: Record<Answer, string> = {
  exceptional_yes: 'Exceptional yes', yes: 'Yes', no: 'No', exceptional_no: 'Exceptional no',
}

/** The four answers, each with the tone `mixed`, since a yes can be good or bad for the party. */
export const FATE_OUTCOMES = Object.entries(ANSWER_LABELS).map(([id, label]) => ({ id, label, tone: 'mixed' }))

export const FATE_INPUTS = pyDict<InputSpec>([
  ['question', { type: 'text', label: 'Question' }],
  ['odds', { type: 'string', label: 'Odds', choices: [...ODDS], labels: ODDS_LABELS, default: '50_50' }],
])

export const FATE_CHECK_TOOL: CommandTool = {
  description: 'Ask Mythic GME a yes/no fate question about the world. Give the question and its odds; the engine '
    + 'reads them against the chaos factor, rolls, and returns a card with the answer: yes, no, exceptional yes or '
    + 'exceptional no. When the player has set fate checks to Confirm, it becomes a proposal that waits for the player.',
  inputs: {
    type: 'object',
    properties: {
      question: { type: 'string', description: 'The yes/no question, for example "Is the door locked?"' },
      odds: { type: 'string', enum: [...ODDS], description: 'How likely a yes is, from certain to impossible' },
      reason: { type: 'string', description: 'Why you ask; a proposal shows it to the player' },
    },
    required: ['question', 'odds'],
  },
  label: 'Asking a Mythic fate question',
}

/** The cell of the fate chart for the yes chance `chance`: the exceptional yes and exceptional no bounds. */
export interface ChartCell {
  /** A roll of this or less is an exceptional yes; 0 is the book's "X", no exceptional yes. */
  exceptionalYes: number
  chance: number
  /** A roll of this or more is an exceptional no; 101 is the book's "X", no exceptional no. */
  exceptionalNo: number
}

/** Each exceptional range is the outer 20% of its yes or no range, rounded, which gives every cell the book prints. */
export function chartCell(chance: number): ChartCell {
  return { exceptionalYes: Math.round(chance / 5), chance, exceptionalNo: 101 - Math.round((100 - chance) / 5) }
}

export function chartAnswer(roll: number, cell: ChartCell): Answer {
  if (roll <= cell.exceptionalYes) return 'exceptional_yes'
  if (roll <= cell.chance) return 'yes'
  if (roll >= cell.exceptionalNo) return 'exceptional_no'
  return 'no'
}

/** The roll modifier of each odds on a 2d10 fate check. */
const ODDS_MODIFIERS: Record<Odds, number> = {
  certain: 5, nearly_certain: 4, very_likely: 2, likely: 1, '50_50': 0,
  unlikely: -1, very_unlikely: -2, nearly_impossible: -4, impossible: -5,
}
/** The roll modifier of chaos factor 1 to 9 on a 2d10 fate check. */
const CHAOS_MODIFIERS = [-5, -4, -2, -1, 0, 1, 2, 4, 5]

const CHECK_YES = 11

/** The answer of a modified 2d10 total. A total past 20 or under 2 is a plain yes or no. */
export function checkAnswer(total: number): Answer {
  if (total >= 18 && total <= 20) return 'exceptional_yes'
  if (total >= CHECK_YES) return 'yes'
  if (total >= 2 && total <= 4) return 'exceptional_no'
  return 'no'
}

type FateInputs = { question: string; odds: Odds }

/** The yes chance of `odds` at chaos factor `chaos`, from the fate chart in `dataDir`. */
function yesChance(dataDir: string, odds: Odds, chaos: number): number {
  const chart = loads(readFileSync(pyPath(dataDir, 'charts', 'mythic-fate.json'), 'utf8')) as { thresholds?: Record<string, PyValue[]> }
  const chance = chart.thresholds?.[odds]?.[chaos - 1]
  if (typeof chance !== 'number') throw new PluginError(`the fate chart has no yes chance for ${odds} at chaos factor ${chaos}`)
  return chance
}

function signed(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`
}

function fateMethod(ctx: CommandContext): string {
  return ctx.settings === null ? CHART : pyStr((ctx.settings as CampaignSettings).get(MYTHIC, FATE_METHOD, CHART))
}

function chartCard(dataDir: string, inputs: FateInputs, chaos: number, ctx: CommandContext): Event {
  const cell = chartCell(yesChance(dataDir, inputs.odds, chaos))
  const roll = ctx.dice.roll(1, 100)
  const answer = chartAnswer(roll, cell)
  const ranges: Record<string, PyValue>[] = []
  if (cell.exceptionalYes > 0) ranges.push({ outcome: 'exceptional_yes', min: 1, max: cell.exceptionalYes })
  ranges.push({ outcome: 'yes', min: cell.exceptionalYes + 1, max: cell.chance })
  if (cell.exceptionalNo > cell.chance + 1) ranges.push({ outcome: 'no', min: cell.chance + 1, max: cell.exceptionalNo - 1 })
  if (cell.exceptionalNo <= 100) ranges.push({ outcome: 'exceptional_no', min: cell.exceptionalNo, max: 100 })
  return {
    type: 'mechanics', procedure: FATE_CHECK, outcome: answer, dice: 'd100', rolls: [roll], total: roll,
    target: { value: cell.chance, compare: '<=' }, ranges, rule: FATE_CHART_RULE,
    question: inputs.question, odds: inputs.odds, chaos_factor: chaos,
    detail: `Fate chart, ${ODDS_LABELS[inputs.odds]} at chaos factor ${chaos}: yes on ${cell.chance} or less`,
    text: `${opening(inputs, chaos)}: d100 ${roll} vs ${cell.chance}. ${ANSWER_LABELS[answer]}.`,
  }
}

function checkCard(inputs: FateInputs, chaos: number, ctx: CommandContext): Event {
  const rolls = [ctx.dice.roll(1, 10), ctx.dice.roll(1, 10)]
  const oddsModifier = ODDS_MODIFIERS[inputs.odds]
  const chaosModifier = CHAOS_MODIFIERS[chaos - 1]!
  const total = rolls[0]! + rolls[1]! + oddsModifier + chaosModifier
  const answer = checkAnswer(total)
  return {
    type: 'mechanics', procedure: FATE_CHECK, outcome: answer, dice: '2d10', rolls, total,
    target: { value: CHECK_YES, compare: '>=' },
    ranges: [
      { outcome: 'exceptional_yes', min: 18, max: 20 }, { outcome: 'yes', min: CHECK_YES },
      { outcome: 'no', max: CHECK_YES - 1 }, { outcome: 'exceptional_no', min: 2, max: 4 },
    ],
    rule: FATE_CHECK_RULE, question: inputs.question, odds: inputs.odds, chaos_factor: chaos,
    detail: `2d10 ${rolls.join(' + ')}, ${ODDS_LABELS[inputs.odds]} ${signed(oddsModifier)}, chaos factor ${chaos} ${signed(chaosModifier)}`,
    text: `${opening(inputs, chaos)}: 2d10 ${rolls.join(' + ')} ${signed(oddsModifier + chaosModifier)} = ${total}. ${ANSWER_LABELS[answer]}.`,
  }
}

function opening(inputs: FateInputs, chaos: number): string {
  return `Fate check: ${inputs.question} (${ODDS_LABELS[inputs.odds]}, chaos factor ${chaos})`
}

/**
 * The single digit of a doubles roll on a fate card, or null for none. A d100 double is 11 to 99 (100 is not one); a
 * 2d10 double is two equal dice.
 */
function doublesDigit(card: Event): number | null {
  const rolls = card.rolls as number[]
  if (card.dice === 'd100') return rolls[0]! % 11 === 0 && rolls[0]! < 100 ? rolls[0]! / 11 : null
  return rolls[0] === rolls[1] ? rolls[0]! : null
}

function doublesText(card: Event): string {
  return `fate check doubles ${(card.rolls as number[]).join(' and ')}`
}

/**
 * The handler of the procedure `mythic.fate_check`, with the fate chart and the meaning tables `tables` in `dataDir`.
 * Doubles whose digit is the chaos factor or less add a random event card, on Actions, after the answer.
 */
export function fateCheck(dataDir: string, tables: MeaningTable[]): CommandHandler {
  return (state, command, ctx) => {
    const inputs = command.inputs as FateInputs
    const chaos = mythicData(state).chaos_factor
    const card = fateMethod(ctx) === CHECK ? checkCard(inputs, chaos, ctx) : chartCard(dataDir, inputs, chaos, ctx)
    const digit = doublesDigit(card)
    if (digit === null || digit > chaos) return [card]
    card.flags = ['random event']
    return [card, randomEventCard(dataDir, ctx.dice, tables, ACTIONS, doublesText(card))]
  }
}
