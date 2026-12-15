/**
 * Tests for the Mythic meaning tables, the event focus check and random events (#191), with scripted dice. Expected
 * words and focuses come from the Mythic 2e Meaning Tables and Random Event Focus Table in `data/tables/`.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { IllegalActionError } from '../src/errors.ts'
import type { RefereeEvent, ToolResultEvent } from '../src/referee/events.ts'
import { Call, ScriptedReferee } from '../src/referee/scripted.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { Event } from '../src/state.ts'
import { makeCampaign, one, reopen, tempFolder } from './fixtures.ts'

function mythicEngine(t: TestContext, rolls: number[] = [], chaos?: number): Engine {
  const changes = chaos === undefined ? {} : { mythic: { chaos_factor: chaos } }
  const root = makeCampaign(join(tempFolder(t), 'mythic'), { plugins: ['fake', 'mythic'], changes })
  return reopen(root, new ScriptedDice(rolls))
}

function cards(events: Event[]): Event[] {
  return events.filter((e) => e.type === 'mechanics')
}

function meaning(engine: Engine, table: string): Event {
  return one(cards(engine.act({ type: 'procedure', name: 'mythic.meaning', inputs: { table } })))
}

test('meaning on actions rolls Actions 1 and Actions 2 and shows both words', (t) => {
  const engine = mythicEngine(t, [1, 100])

  const card = meaning(engine, 'actions')

  assert.equal(card.procedure, 'mythic.meaning')
  assert.deepEqual(card.words, ['Abandon', 'Around'])
  assert.deepEqual(card.rolls, [1, 100])
  assert.equal(card.text, 'Meaning, Actions: Abandon / Around.')
})

test('meaning on descriptions rolls Descriptions 1 and Descriptions 2', (t) => {
  const engine = mythicEngine(t, [2, 3])

  assert.deepEqual(meaning(engine, 'descriptions').words, ['Aggressively', 'Artificial'])
})

test('meaning on an element table rolls that one table twice', (t) => {
  const engine = mythicEngine(t, [1, 5])

  const card = meaning(engine, 'dungeon')

  assert.deepEqual(card.words, ['Abandoned', 'Ancient'])
  assert.equal(card.text, 'Meaning, Dungeon Description: Abandoned / Ancient.')
  assert.equal((card.cite as { rule: string }).rule, 'mythic.elements_tables')
})

test('meaning refuses a table that is not a meaning table', (t) => {
  const engine = mythicEngine(t, [1, 1])

  assert.throws(() => meaning(engine, 'event-focus'), IllegalActionError)
})

test('the meaning table input offers Actions, Descriptions and the 45 element tables, each with its label', (t) => {
  const engine = mythicEngine(t)

  const input = engine.procedureMenu().find((p) => p.name === 'mythic.meaning')!.inputs.find((i) => i.name === 'table')!

  assert.equal(input.choices!.length, 47)
  assert.deepEqual(input.choices!.slice(0, 3), ['actions', 'descriptions', 'adventuretone'])
  assert.equal(input.default, 'actions')
  assert.equal(input.labels!.characteract, 'Character Action, General')
})

test('the event focus check rolls the focus table: 21-40 is NPC Action', (t) => {
  const engine = mythicEngine(t, [21, 40, 86])

  const focuses = [21, 40, 86].map(() => one(cards(engine.act({ type: 'procedure', name: 'mythic.event_focus', inputs: {} }))))

  assert.deepEqual(focuses.map((c) => c.outcome_label), ['NPC Action', 'NPC Action', 'Current Context'])
  assert.deepEqual(focuses.map((c) => c.outcome), ['npc_action', 'npc_action', 'current_context'])
  assert.equal(focuses[0]!.text, 'Event focus: NPC Action.')
  assert.equal((focuses[0]!.cite as { rule: string }).rule, 'mythic.event_focus')
})

function randomEvent(engine: Engine, inputs: Record<string, string> = {}): Event {
  return one(cards(engine.act({ type: 'procedure', name: 'mythic.random_event', inputs })))
}

test('a random event rolls the focus, then Actions by default, and its card shows both', (t) => {
  const engine = mythicEngine(t, [72, 1, 100])

  const card = randomEvent(engine)

  assert.equal(card.procedure, 'mythic.random_event')
  assert.equal(card.outcome_label, 'PC Negative')
  assert.equal(card.focus, 'PC Negative')
  assert.deepEqual(card.words, ['Abandon', 'Around'])
  assert.deepEqual(card.rolls, [72, 1, 100])
  assert.equal(card.text, 'Random event: PC Negative. Actions: Abandon / Around.')
  assert.equal((card.cite as { rule: string }).rule, 'mythic.random_events')
})

test('a random event rolls the meaning table that the starter picks', (t) => {
  const engine = mythicEngine(t, [3, 1, 5])

  const card = randomEvent(engine, { table: 'dungeon' })

  assert.equal(card.focus, 'Remote Event')
  assert.deepEqual(card.words, ['Abandoned', 'Ancient'])
})

function fateCheck(engine: Engine, odds = '50_50'): Event[] {
  return cards(engine.act({ type: 'procedure', name: 'mythic.fate_check', inputs: { question: 'Is the door locked?', odds } }))
}

test('fate chart doubles within the chaos factor raise a random event after the answer', (t) => {
  const engine = mythicEngine(t, [33, 21, 1, 100], 5)

  const [fate, event, ...rest] = fateCheck(engine)

  assert.equal(rest.length, 0)
  assert.equal(fate!.outcome, 'yes')
  assert.deepEqual(fate!.flags, ['random event'])
  assert.equal(event!.procedure, 'mythic.random_event')
  assert.equal(event!.cause, 'fate check doubles 33')
  assert.equal(event!.text, 'Random event (fate check doubles 33): NPC Action. Actions: Abandon / Around.')
})

test('fate chart doubles equal to the chaos factor raise a random event, and above it none', (t) => {
  const at = mythicEngine(t, [44, 21, 1, 1], 4)
  const above = mythicEngine(t, [55], 4)

  assert.equal(fateCheck(at).length, 2)
  assert.deepEqual(fateCheck(above).map((c) => c.procedure), ['mythic.fate_check'])
})

test('a fate chart roll of 100 is not a double', (t) => {
  const engine = mythicEngine(t, [100], 9)

  assert.equal(fateCheck(engine).length, 1)
})

test('2d10 fate check doubles within the chaos factor raise a random event, and above it none', (t) => {
  const within = mythicEngine(t, [3, 3, 21, 1, 1], 5)
  within.changeSetting('mythic', 'fate_method', 'check')
  const above = mythicEngine(t, [6, 6], 5)
  above.changeSetting('mythic', 'fate_method', 'check')

  const raised = fateCheck(within)
  assert.deepEqual(raised.map((c) => c.procedure), ['mythic.fate_check', 'mythic.random_event'])
  assert.equal(raised[1]!.cause, 'fate check doubles 3 and 3')
  assert.deepEqual(fateCheck(above).map((c) => c.procedure), ['mythic.fate_check'])
})

async function refereeCalls(engine: Engine, tool: string, input: Record<string, unknown>): Promise<ToolResultEvent> {
  const referee = new ScriptedReferee(engine, engine.paths, [[Call(`mcp__engine__${tool}`, input)]])
  const events: RefereeEvent[] = []
  for await (const event of referee.turn('Go on.')) events.push(event)
  return one(events.filter((e): e is ToolResultEvent => e.type === 'tool_result'))
}

test('the referee rolls a meaning table, the event focus and a random event with its tools', async (t) => {
  const engine = mythicEngine(t, [1, 5, 21, 72, 1, 100])

  const meaningResult = await refereeCalls(engine, 'mythic-meaning', { table: 'dungeon' })
  const focusResult = await refereeCalls(engine, 'mythic-event_focus', {})
  const eventResult = await refereeCalls(engine, 'mythic-random_event', {})

  assert.deepEqual(one(cards(meaningResult.events)).words, ['Abandoned', 'Ancient'])
  assert.equal(one(cards(focusResult.events)).focus, 'NPC Action')
  const event = one(cards(eventResult.events))
  assert.equal(event.focus, 'PC Negative')
  assert.deepEqual(event.words, ['Abandon', 'Around'])
})

test('a referee fate check with doubles within the chaos factor raises a random event', async (t) => {
  const engine = mythicEngine(t, [22, 21, 1, 1], 5)

  const result = await refereeCalls(engine, 'mythic-fate_check', { question: 'Is the inn full?', odds: '50_50' })

  assert.deepEqual(cards(result.events).map((c) => c.procedure), ['mythic.fate_check', 'mythic.random_event'])
})
