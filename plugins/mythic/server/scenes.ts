/**
 * Mythic scenes: Start scene, which tests the expected scene against the chaos factor, and the scene count in
 * `state.mythic`. An altered scene rolls the Scene Adjustment Table, and an interrupt scene raises a random event.
 */
import { pyDict, pyStr } from '../../../packages/server/src/python.ts'
import type { CommandHandler, CommandTool, InputSpec } from '../../../packages/server/src/registry.ts'
import type { DiceSource } from '../../../packages/server/src/rng.ts'
import type { Event, State } from '../../../packages/server/src/state.ts'
import { rollTable } from '../../../packages/server/src/tables.ts'
import { MYTHIC, mythicData } from './chaos.ts'
import { ACTIONS, type MeaningTable } from './meaning.ts'
import { randomEventCard } from './random-event.ts'
import { SCENE_ADJUSTMENT_RULE, SCENE_CHECK_RULE } from './rule-index.ts'

export const START_SCENE = 'mythic.start_scene'
/** The card `procedure` of a Scene Adjustment roll, which only Start scene makes. */
export const SCENE_ADJUSTMENT = 'mythic.scene_adjustment'
const ADJUSTMENT_TABLE = 'mythic/scene-adjustment'
const TWO_ADJUSTMENTS = 'Make 2 Adjustments'

/** The 7 results of the Scene Adjustment Table, in table order. */
const ADJUSTMENTS = [
  'Remove A Character', 'Add A Character', 'Reduce/Remove An Activity', 'Increase An Activity', 'Remove An Object',
  'Add An Object', TWO_ADJUSTMENTS,
]

function adjustmentId(label: string): string {
  return label.toLowerCase().replaceAll(/[^a-z0-9]+/g, '_')
}

export const ADJUSTMENT_OUTCOMES = ADJUSTMENTS.map((label) => ({ id: adjustmentId(label), label, tone: 'mixed' }))

type SceneOutcome = 'expected' | 'altered' | 'interrupted'

const SCENE_LABELS: Record<SceneOutcome, string> = { expected: 'Expected scene', altered: 'Altered scene', interrupted: 'Interrupt scene' }

export const SCENE_OUTCOMES = Object.entries(SCENE_LABELS).map(([id, label]) => ({ id, label, tone: 'mixed' }))

export const START_INPUTS = pyDict<InputSpec>([['expected', { type: 'text', label: 'Expected scene', default: '' }]])

export const START_SCENE_TOOL: CommandTool = {
  description: 'Start a Mythic scene: give the scene you expect, and the engine tests it against the chaos factor. '
    + 'It returns the expected scene, an altered scene with a Scene Adjustment result, or an interrupt scene with a '
    + 'random event, for you to interpret.',
  inputs: {
    type: 'object',
    properties: {
      expected: { type: 'string', description: 'The scene you expect next, for example "The party reaches the ferry."' },
      reason: { type: 'string', description: 'Why you start a scene; a proposal shows it to the player' },
    },
  },
  label: 'Starting a Mythic scene',
}

/** The scene count key of `state.mythic`. */
export interface SceneData {
  /** The number of scenes that End scene has closed. */
  scene_count: number
}

export function startScenes(): SceneData {
  return { scene_count: 0 }
}

/** The scene count, which a campaign saved before scenes existed lacks until End scene first sets it. */
export function sceneCount(state: State): number {
  return (state[MYTHIC] as Partial<SceneData>).scene_count ?? 0
}

function sceneOutcome(roll: number, chaos: number): SceneOutcome {
  if (roll > chaos) return 'expected'
  return roll % 2 === 1 ? 'altered' : 'interrupted'
}

function rollText(outcome: SceneOutcome, roll: number, chaos: number): string {
  if (outcome === 'expected') return `d10 ${roll} over chaos factor ${chaos}`
  return `d10 ${roll}, ${outcome === 'altered' ? 'odd' : 'even'}, within chaos factor ${chaos}`
}

/**
 * Roll the Scene Adjustment Table. Make 2 Adjustments rolls until it has two other results, and ignores another Make 2
 * Adjustments (p. 72).
 */
function adjustmentCard(dataDir: string, dice: DiceSource): Event {
  const first = rollTable(ADJUSTMENT_TABLE, dataDir, dice)
  const rolls = [first.roll]
  const adjustments: string[] = []
  if (first.result === TWO_ADJUSTMENTS) {
    while (adjustments.length < 2) {
      const next = rollTable(ADJUSTMENT_TABLE, dataDir, dice)
      rolls.push(next.roll)
      if (next.result !== TWO_ADJUSTMENTS) adjustments.push(next.result)
    }
  }
  const card: Event = {
    type: 'mechanics', procedure: SCENE_ADJUSTMENT, outcome: adjustmentId(first.result), dice: 'd10', rolls, total: null,
    rule: SCENE_ADJUSTMENT_RULE,
    text: `Scene adjustment: ${first.result}${adjustments.length ? `: ${adjustments.join(', ')}` : ''}.`,
  }
  if (adjustments.length) card.adjustments = adjustments
  return card
}

/** The handler of the procedure `mythic.start_scene`, with the Scene Adjustment and meaning tables in `dataDir`. */
export function startScene(dataDir: string, tables: MeaningTable[]): CommandHandler {
  return (state, command, ctx) => {
    const expected = pyStr((command.inputs as { expected?: unknown }).expected ?? '').trim()
    const chaos = mythicData(state).chaos_factor
    const scene = sceneCount(state) + 1
    const roll = ctx.dice.roll(1, 10)
    const outcome = sceneOutcome(roll, chaos)
    const card: Event = {
      type: 'mechanics', procedure: START_SCENE, outcome, dice: 'd10', rolls: [roll], total: roll,
      target: { value: chaos, compare: '<=' }, rule: SCENE_CHECK_RULE, chaos_factor: chaos, scene, expected,
      text: `Scene ${scene}: ${SCENE_LABELS[outcome].toLowerCase()} (${rollText(outcome, roll, chaos)}).${expected ? ` Expected: ${expected}` : ''}`,
    }
    if (outcome === 'altered') return [card, adjustmentCard(dataDir, ctx.dice)]
    if (outcome === 'interrupted') return [card, randomEventCard(dataDir, ctx.dice, tables, ACTIONS, 'interrupt scene')]
    return [card]
  }
}
