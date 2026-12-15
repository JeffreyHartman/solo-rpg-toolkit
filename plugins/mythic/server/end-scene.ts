/**
 * Mythic End scene: the end of scene bookkeeping (pp. 111-114). The Referee suggests list changes and whether the
 * chaos factor goes up or down, each one is a judgment call that the player answers, and the chaos answer closes the
 * scene: it moves the chaos factor and adds 1 to the scene count.
 *
 * The player starts the procedure `mythic.end_scene`, which wakes the Referee for its suggestion. The Referee answers
 * with the command of the same name, its tool `mythic-end_scene`, which raises the judgment calls. With no Referee, the
 * procedure raises the chaos call itself, with no suggestion.
 */
import { raiseJudgment } from '../../../packages/server/src/commands/procedures.ts'
import { IllegalActionError } from '../../../packages/server/src/errors.ts'
import { judgmentRequest } from '../../../packages/server/src/judgment.ts'
import { pyDict, pyRepr, pyStr } from '../../../packages/server/src/python.ts'
import { REFEREE, type CommandContext, type CommandHandler, type CommandTool, type Registry } from '../../../packages/server/src/registry.ts'
import { wake, type Event, type State } from '../../../packages/server/src/state.ts'
import { MAX_CHAOS, MIN_CHAOS, mythicData } from './chaos.ts'
import { ADD_ENTRY, addEntry, CHARACTERS, listData, REMOVE_ENTRY, removeEntry, THREADS, type ListName } from './lists.ts'
import { procedureRun } from './referee.ts'
import { END_OF_SCENE_RULE } from './rule-index.ts'
import { sceneCount } from './scenes.ts'

export const END_SCENE = 'mythic.end_scene'
/** The judgment call category of End scene, which shares the procedure's name. */
export const END_SCENE_CATEGORY = 'mythic.end_scene'

const UP = 'up'
const DOWN = 'down'
const YES = 'yes'

export const END_OUTCOMES = [
  { id: 'asked', label: 'Scene ending', tone: 'mixed' },
  { id: UP, label: 'Chaos up', tone: 'mixed' },
  { id: DOWN, label: 'Chaos down', tone: 'mixed' },
]

const NOUNS: Record<ListName, string> = { threads: 'thread', characters: 'character' }

/** One judgment call of End scene. The chaos factor is always the last. */
type Step =
  | { kind: 'add'; list: ListName; text: string }
  | { kind: 'remove'; list: ListName; id: string; text: string }
  | { kind: 'chaos'; suggestion: string | null; reason: string }

const LIST_REASON = 'The Referee suggests this list change at the end of the scene.'

function question(scene: number, step: Step): string {
  const opening = `End of scene ${scene}:`
  if (step.kind === 'add') return `${opening} add the ${NOUNS[step.list]} "${step.text}" to the ${step.list} list?`
  if (step.kind === 'remove') return `${opening} remove the ${NOUNS[step.list]} "${step.text}" from the ${step.list} list?`
  return `${opening} does the chaos factor go up (the scene was out of the PCs' control) or down (in their control)?`
}

/** The judgment call of the first step of `queue`. The rest of the queue rides along in its data. */
function request(scene: number, queue: Step[]): Event {
  const step = queue[0]!
  const answers = step.kind === 'chaos'
    ? { suggestion: step.suggestion, reason: step.reason, options: [UP, DOWN] }
    : { suggestion: YES, reason: LIST_REASON, options: [YES, 'no'] }
  return judgmentRequest(END_SCENE_CATEGORY, question(scene, step), { ...answers, data: { queue } })
}

function closeScene(state: State, answer: string): Event {
  const data = mythicData(state)
  const old = data.chaos_factor
  const moved = old + (answer === UP ? 1 : -1)
  data.chaos_factor = Math.min(MAX_CHAOS, Math.max(MIN_CHAOS, moved))
  const scene = sceneCount(state) + 1
  data.scene_count = scene
  const chaos = data.chaos_factor === old ? `Chaos factor stays ${old}` : `Chaos factor ${old} → ${data.chaos_factor}`
  return {
    type: 'mechanics', procedure: END_SCENE, outcome: answer, dice: '', rolls: [], total: null, rule: END_OF_SCENE_RULE,
    scene, old, new: data.chaos_factor, text: `Scene ${scene} ends. ${chaos}.`,
  }
}

function applyStep(state: State, step: Step, answer: string, ctx: CommandContext): Event[] {
  if (step.kind === 'chaos') return [closeScene(state, answer)]
  if (answer !== YES) return []
  if (step.kind === 'add') return addEntry(state, { type: ADD_ENTRY, list: step.list, text: step.text }, ctx)
  // The player may have removed the entry by hand while the call waited.
  if (!listData(state)[step.list].some((e) => e.id === step.id)) return []
  return removeEntry(state, { type: REMOVE_ENTRY, list: step.list, id: step.id }, ctx)
}

function asked(state: State, ctx: CommandContext): Event[] {
  const scene = sceneCount(state) + 1
  const card = (who: string): Event => ({
    type: 'mechanics', procedure: END_SCENE, outcome: 'asked', dice: '', rolls: [], total: null, rule: END_OF_SCENE_RULE, scene,
    text: `End of scene ${scene}: ${who} whether the chaos factor goes up or down.`,
  })
  if (!ctx.refereePresent) {
    return [card('with no Referee, you say'), request(scene, [{ kind: 'chaos', suggestion: null, reason: '' }])]
  }
  return [
    card('the Referee suggests'),
    wake(`the player ends scene ${scene}. Call mythic-end_scene with your suggestion: up if the scene was out of the `
      + `PCs' control, down if it was in their control, and any threads or characters to add or remove`),
  ]
}

/**
 * The handler of the procedure `mythic.end_scene`. Started with no judgment answer, it wakes the Referee. Each answer
 * applies its step and raises the judgment call of the next.
 */
export const endScene: CommandHandler = (state, command, ctx) => {
  if (!Object.hasOwn(command, 'judgment')) return asked(state, ctx)
  const { answer, data } = command.judgment as { answer: string; data: { queue: Step[] } }
  const [step, ...rest] = data.queue
  const events = applyStep(state, step!, answer, ctx)
  if (rest.length) events.push(request(sceneCount(state) + 1, rest))
  return events
}

function stringList(value: unknown, name: string): string[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string' && v.trim())) {
    throw new IllegalActionError(`${name} must be a list of non-empty strings, got ${pyRepr(value)}`)
  }
  return value.map((v: string) => v.trim())
}

function removeStep(state: State, id: string): Step {
  for (const list of [THREADS, CHARACTERS] as const) {
    const entry = listData(state)[list].find((e) => e.id === id)
    if (entry !== undefined) return { kind: 'remove', list, id, text: entry.text }
  }
  throw new IllegalActionError(`no entry ${pyRepr(id)} is on the threads or characters list`)
}

function steps(state: State, command: Record<string, unknown>): Step[] {
  const suggestion = command.suggestion
  if (suggestion !== UP && suggestion !== DOWN) {
    throw new IllegalActionError(`suggestion must be '${UP}' or '${DOWN}', got ${pyRepr(suggestion)}`)
  }
  return [
    ...stringList(command.add_threads, 'add_threads').map((text): Step => ({ kind: 'add', list: THREADS, text })),
    ...stringList(command.add_characters, 'add_characters').map((text): Step => ({ kind: 'add', list: CHARACTERS, text })),
    ...stringList(command.remove, 'remove').map((id) => removeStep(state, id)),
    { kind: 'chaos', suggestion, reason: pyStr(command.reason ?? '').trim() },
  ]
}

/** The handler of the Referee command `mythic.end_scene`: raise the first judgment call of the bookkeeping. */
export function endSceneCommand(registry: Registry): CommandHandler {
  return (state, command, ctx) => {
    const queue = steps(state, command)
    const resume = { procedure: END_SCENE, inputs: pyDict(), target: null, data: { queue } }
    return raiseJudgment(procedureRun(registry, state, ctx), request(sceneCount(state) + 1, queue), resume, REFEREE)
  }
}

export const END_SCENE_TOOL: CommandTool = {
  description: 'End the Mythic scene. Suggest whether the chaos factor goes up (the scene was out of the PCs\' control) '
    + 'or down (in their control), and any threads or characters to add to or remove from the lists. Each suggestion '
    + 'becomes a judgment call that the player answers; the chaos answer adds 1 to the scene count.',
  inputs: {
    type: 'object',
    properties: {
      suggestion: { type: 'string', enum: [UP, DOWN], description: 'Your chaos factor suggestion' },
      reason: { type: 'string', description: 'Why, from the scene that just ended; the player reads it' },
      add_threads: { type: 'array', items: { type: 'string' }, description: 'Threads to add, one entry each' },
      add_characters: { type: 'array', items: { type: 'string' }, description: 'Characters to add, one entry each' },
      remove: { type: 'array', items: { type: 'string' }, description: 'Entry ids (e1, e2...) to take off either list' },
    },
    required: ['suggestion', 'reason'],
  },
  label: 'Ending the Mythic scene',
}
