/**
 * Tests for the Mythic scenes (#192): Start scene with its scene check, Scene Adjustment and interrupts, and End scene
 * with its judgment calls on the chaos factor and the lists. Expected results come from the Mythic 2e scene check
 * (p. 67) and Scene Adjustment Table (p. 70).
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { ActorError } from '../src/errors.ts'
import type { RefereeEvent, ToolResultEvent } from '../src/referee/events.ts'
import { Call, ScriptedReferee } from '../src/referee/scripted.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { Event } from '../src/state.ts'
import { makeCampaign, one, reopen, tempFolder } from './fixtures.ts'

function mythicEngine(t: TestContext, rolls: number[] = [], mythic: Record<string, unknown> = {}): Engine {
  const changes = Object.keys(mythic).length ? { mythic: { chaos_factor: 5, ...mythic } } : {}
  const root = makeCampaign(join(tempFolder(t), 'mythic'), { plugins: ['fake', 'mythic'], changes })
  return reopen(root, new ScriptedDice(rolls))
}

function cards(events: Event[]): Event[] {
  return events.filter((e) => e.type === 'mechanics')
}

async function refereeCalls(engine: Engine, tool: string, input: Record<string, unknown>): Promise<ToolResultEvent> {
  const referee = new ScriptedReferee(engine, engine.paths, [[Call(`mcp__engine__${tool}`, input)]])
  const events: RefereeEvent[] = []
  for await (const event of referee.turn('Go on.')) events.push(event)
  return one(events.filter((e): e is ToolResultEvent => e.type === 'tool_result'))
}

function startScene(engine: Engine, expected = ''): Event[] {
  return cards(engine.act({ type: 'procedure', name: 'mythic.start_scene', inputs: { expected } }))
}

test('start scene over the chaos factor gives the expected scene', (t) => {
  const engine = mythicEngine(t, [6], { chaos_factor: 5 })

  const [card, ...rest] = startScene(engine, 'The party reaches the gate.')

  assert.equal(rest.length, 0)
  assert.equal(card!.procedure, 'mythic.start_scene')
  assert.equal(card!.outcome, 'expected')
  assert.equal(card!.outcome_label, 'Expected scene')
  assert.deepEqual(card!.rolls, [6])
  assert.equal(card!.expected, 'The party reaches the gate.')
  assert.equal(card!.text, 'Scene 1: expected scene (d10 6 over chaos factor 5). Expected: The party reaches the gate.')
  assert.equal((card!.cite as { rule: string }).rule, 'mythic.scene_check')
})

test('an odd roll within the chaos factor alters the scene and rolls the Scene Adjustment Table', (t) => {
  const engine = mythicEngine(t, [3, 2], { chaos_factor: 5 })

  const [card, adjustment, ...rest] = startScene(engine)

  assert.equal(rest.length, 0)
  assert.equal(card!.outcome, 'altered')
  assert.equal(card!.text, 'Scene 1: altered scene (d10 3, odd, within chaos factor 5).')
  assert.equal(adjustment!.procedure, 'mythic.scene_adjustment')
  assert.equal(adjustment!.outcome, 'add_a_character')
  assert.equal(adjustment!.outcome_label, 'Add A Character')
  assert.deepEqual(adjustment!.rolls, [2])
  assert.equal(adjustment!.text, 'Scene adjustment: Add A Character.')
  assert.equal((adjustment!.cite as { rule: string }).rule, 'mythic.scene_adjustment')
})

test('make 2 adjustments rolls two more results and rerolls another make 2 adjustments', (t) => {
  const engine = mythicEngine(t, [1, 8, 10, 4, 5], { chaos_factor: 5 })

  const adjustment = startScene(engine)[1]!

  assert.equal(adjustment.outcome, 'make_2_adjustments')
  assert.deepEqual(adjustment.rolls, [8, 10, 4, 5])
  assert.deepEqual(adjustment.adjustments, ['Increase An Activity', 'Remove An Object'])
  assert.equal(adjustment.text, 'Scene adjustment: Make 2 Adjustments: Increase An Activity, Remove An Object.')
})

test('an even roll within the chaos factor interrupts the scene with a random event', (t) => {
  const engine = mythicEngine(t, [4, 21, 1, 100], { chaos_factor: 5 })

  const [card, event, ...rest] = startScene(engine)

  assert.equal(rest.length, 0)
  assert.equal(card!.outcome, 'interrupted')
  assert.equal(card!.text, 'Scene 1: interrupt scene (d10 4, even, within chaos factor 5).')
  assert.equal(event!.procedure, 'mythic.random_event')
  assert.equal(event!.text, 'Random event (interrupt scene): NPC Action. Actions: Abandon / Around.')
})

test('a roll equal to the chaos factor is within it', (t) => {
  const engine = mythicEngine(t, [4, 21, 1, 100], { chaos_factor: 4 })

  assert.equal(startScene(engine)[0]!.outcome, 'interrupted')
})

test('a new campaign with mythic starts with scene count 0', (t) => {
  const engine = mythicEngine(t)

  assert.equal((engine.state().mythic as { scene_count: number }).scene_count, 0)
})

test('the referee starts a scene with mythic-start_scene', async (t) => {
  const engine = mythicEngine(t, [3, 6], { chaos_factor: 5 })

  const result = await refereeCalls(engine, 'mythic-start_scene', { expected: 'The ferry waits.' })

  assert.ok(result.ok, result.error)
  assert.deepEqual(cards(result.events).map((c) => c.outcome), ['altered', 'add_an_object'])
})

type Mythic = { chaos_factor: number; scene_count: number; threads: { id: string; text: string }[]; characters: { id: string; text: string }[] }
type Judgment = { id: string; question: string; suggestion: string | null; reason: string; options: string[] }

const mythic = (engine: Engine) => engine.state().mythic as Mythic

function pending(engine: Engine): Judgment[] {
  return engine.state().judgments!.pending as Judgment[]
}

function answer(engine: Engine, value: string): Event[] {
  return engine.act({ type: 'answer_judgment', id: pending(engine)[0]!.id, answer: value })
}

test('the player ends the scene, which asks the Referee for its chaos suggestion and changes nothing yet', (t) => {
  const engine = mythicEngine(t, [], { chaos_factor: 5, scene_count: 2 })

  const events = engine.act({ type: 'procedure', name: 'mythic.end_scene', inputs: {} })

  const card = one(cards(events))
  assert.equal(card.outcome, 'asked')
  assert.equal(card.text, 'End of scene 3: the Referee suggests whether the chaos factor goes up or down.')
  assert.ok(events.some((e) => e.type === 'wake' && String(e.reason).includes('mythic-end_scene')))
  assert.deepEqual([mythic(engine).chaos_factor, mythic(engine).scene_count], [5, 2])
})

test('with no Referee, ending the scene asks the player the chaos call with no suggestion and wakes nobody', (t) => {
  const engine = mythicEngine(t, [], { chaos_factor: 5, scene_count: 2 })
  engine.setRefereePresent(false)

  const events = engine.act({ type: 'procedure', name: 'mythic.end_scene', inputs: {} })

  assert.equal(one(cards(events)).text, 'End of scene 3: with no Referee, you say whether the chaos factor goes up or down.')
  assert.ok(!events.some((e) => e.type === 'wake'))
  const call = one(pending(engine))
  assert.deepEqual([call.suggestion, call.reason, call.options], [null, '', ['up', 'down']])
  assert.equal(events.at(-1)!.text, "Judgment call (End of scene: the chaos factor and list changes): End of scene 3: does the chaos factor go up (the scene was out of the PCs' control) or down (in their control)?")
})

test('with no Referee, the answer to the chaos call ends the scene and moves the scene count', (t) => {
  const engine = mythicEngine(t, [], { chaos_factor: 5, scene_count: 2 })
  engine.setRefereePresent(false)
  engine.act({ type: 'procedure', name: 'mythic.end_scene', inputs: {} })

  const card = one(cards(answer(engine, 'up')))

  assert.equal(card.text, 'Scene 3 ends. Chaos factor 5 → 6.')
  assert.deepEqual([mythic(engine).chaos_factor, mythic(engine).scene_count], [6, 3])
})

test('with no Referee, a call that the Referee owns still goes to the player, since nobody suggests an answer', (t) => {
  const engine = mythicEngine(t, [], { chaos_factor: 5 })
  engine.setRefereePresent(false)
  engine.changeSetting('judgment', 'mythic.end_scene', 'referee')

  const events = engine.act({ type: 'procedure', name: 'mythic.end_scene', inputs: {} })

  assert.ok(!events.some((e) => e.type === 'judgment_decided'))
  assert.equal(one(pending(engine)).suggestion, null)
})

test('the referee suggestion becomes a judgment call, and the chaos factor waits for the answer', async (t) => {
  const engine = mythicEngine(t)

  const result = await refereeCalls(engine, 'mythic-end_scene', { suggestion: 'up', reason: 'The ambush caught the party off guard.' })

  assert.ok(result.ok, result.error)
  const call = one(pending(engine))
  assert.equal(call.question, 'End of scene 1: does the chaos factor go up (the scene was out of the PCs\' control) or down (in their control)?')
  assert.deepEqual([call.suggestion, call.reason, call.options], ['up', 'The ambush caught the party off guard.', ['up', 'down']])
  assert.deepEqual([mythic(engine).chaos_factor, mythic(engine).scene_count], [5, 0])
})

test('end scene moves the chaos factor by the player answer, not the suggestion, and adds 1 to the scene count', async (t) => {
  const engine = mythicEngine(t, [], { chaos_factor: 5, scene_count: 2 })
  await refereeCalls(engine, 'mythic-end_scene', { suggestion: 'up', reason: 'r' })

  const card = one(cards(answer(engine, 'down')))

  assert.deepEqual([mythic(engine).chaos_factor, mythic(engine).scene_count], [4, 3])
  assert.equal(card.procedure, 'mythic.end_scene')
  assert.equal(card.outcome, 'down')
  assert.equal(card.text, 'Scene 3 ends. Chaos factor 5 → 4.')
  assert.equal((card.cite as { rule: string }).rule, 'mythic.end_of_scene')
})

test('end scene keeps the chaos factor from 1 to 9', async (t) => {
  const high = mythicEngine(t, [], { chaos_factor: 9 })
  const low = mythicEngine(t, [], { chaos_factor: 1 })
  await refereeCalls(high, 'mythic-end_scene', { suggestion: 'up', reason: 'r' })
  await refereeCalls(low, 'mythic-end_scene', { suggestion: 'down', reason: 'r' })

  assert.equal(one(cards(answer(high, 'up'))).text, 'Scene 1 ends. Chaos factor stays 9.')
  answer(low, 'down')

  assert.deepEqual([mythic(high).chaos_factor, mythic(low).chaos_factor], [9, 1])
  assert.deepEqual([mythic(high).scene_count, mythic(low).scene_count], [1, 1])
})

test('the referee end scene tool refuses a suggestion that is not up or down', async (t) => {
  const engine = mythicEngine(t, [], { chaos_factor: 5 })

  const result = await refereeCalls(engine, 'mythic-end_scene', { suggestion: 'sideways', reason: 'r' })

  assert.equal(result.ok, false)
  assert.deepEqual(pending(engine), [])
})

test('the referee suggests list changes, and each waits for a yes or no before the chaos factor', async (t) => {
  const maud = { id: 'e1', text: 'Old Maud', lines: 1, record: null }
  const engine = mythicEngine(t, [], { chaos_factor: 5, threads: [], characters: [maud], next_entry: 2 })
  await refereeCalls(engine, 'mythic-end_scene', {
    suggestion: 'down', reason: 'r', add_threads: ['Find the heir'], add_characters: ['The ferryman'], remove: ['e1'],
  })

  assert.equal(one(pending(engine)).question, 'End of scene 1: add the thread "Find the heir" to the threads list?')
  assert.equal(one(answer(engine, 'yes').filter((e) => e.type === 'mythic.list_changed')).text, 'Thread added: Find the heir (1 line).')
  assert.equal(one(pending(engine)).question, 'End of scene 1: add the character "The ferryman" to the characters list?')
  assert.equal(answer(engine, 'no').filter((e) => e.type === 'mythic.list_changed').length, 0)
  assert.equal(one(pending(engine)).question, 'End of scene 1: remove the character "Old Maud" from the characters list?')
  answer(engine, 'yes')
  assert.equal(one(pending(engine)).suggestion, 'down')
  answer(engine, 'down')

  assert.deepEqual(mythic(engine).threads.map((e) => e.text), ['Find the heir'])
  assert.deepEqual(mythic(engine).characters, [])
  assert.deepEqual([mythic(engine).chaos_factor, mythic(engine).scene_count], [4, 1])
})

test('the referee end scene tool refuses to remove an entry that is on no list', async (t) => {
  const engine = mythicEngine(t, [], { chaos_factor: 5 })

  const result = await refereeCalls(engine, 'mythic-end_scene', { suggestion: 'up', reason: 'r', remove: ['e9'] })

  assert.equal(result.ok, false)
  assert.match(result.error ?? '', /no entry 'e9'/)
})

test('only the last answer of an end scene wakes the referee', async (t) => {
  const engine = mythicEngine(t, [], { chaos_factor: 5 })
  await refereeCalls(engine, 'mythic-end_scene', { suggestion: 'up', reason: 'r', add_threads: ['Find the heir'] })

  const first = answer(engine, 'yes')
  const last = answer(engine, 'up')

  assert.equal(first.filter((e) => e.type === 'wake').length, 0)
  assert.equal(last.filter((e) => e.type === 'wake').length, 1)
})

test('a campaign saved before the scene count existed counts its first ended scene as 1', async (t) => {
  // The `mythic` state of `mythicEngine` holds only the keys it is given, as a campaign saved before #192 does.
  const engine = mythicEngine(t, [], { chaos_factor: 5 })
  await refereeCalls(engine, 'mythic-end_scene', { suggestion: 'up', reason: 'r' })

  answer(engine, 'up')

  assert.equal(mythic(engine).scene_count, 1)
})

test('only the referee sends the end scene command that carries a suggestion', (t) => {
  const engine = mythicEngine(t, [], { chaos_factor: 5 })

  assert.throws(() => engine.act({ type: 'mythic.end_scene', suggestion: 'up', reason: 'r' }), ActorError)
})
