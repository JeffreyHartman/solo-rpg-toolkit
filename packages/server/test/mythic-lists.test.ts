/**
 * Tests for the Mythic threads and characters lists (#193): the entry edits in `state.mythic`, and the draw procedures
 * `mythic.draw_thread` and `mythic.draw_character` with scripted dice. The section and line dice follow the Adventure
 * Lists of Mythic GME 2e, pp. 44-45.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { ActorError, IllegalActionError } from '../src/errors.ts'
import { REFEREE } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { RefereeEvent, ToolResultEvent } from '../src/referee/events.ts'
import { Call, ScriptedReferee } from '../src/referee/scripted.ts'
import type { Event, State } from '../src/state.ts'
import { makeCampaign, one, reopen, tempFolder } from './fixtures.ts'

interface Entry { id: string; text: string; lines: number; record: string | null }

function mythicEngine(t: TestContext, rolls: number[] = [], changes: Partial<State> = {}): Engine {
  const root = makeCampaign(join(tempFolder(t), 'mythic'), { plugins: ['fake', 'mythic'], changes })
  return reopen(root, new ScriptedDice(rolls))
}

function list(engine: Engine, name: 'threads' | 'characters'): Entry[] {
  return (engine.state().mythic as Record<string, Entry[]>)[name]!
}

function add(engine: Engine, list: string, text: string, extra: Record<string, unknown> = {}): Event[] {
  return engine.act({ type: 'mythic.add_entry', list, text, ...extra })
}

function draw(engine: Engine, procedure = 'mythic.draw_thread'): Event {
  return one(engine.act({ type: 'procedure', name: procedure, inputs: {} }).filter((e) => e.type === 'mechanics'))
}

test('a new campaign with mythic starts with empty threads and characters lists', (t) => {
  const engine = mythicEngine(t)

  assert.deepEqual(list(engine, 'threads'), [])
  assert.deepEqual(list(engine, 'characters'), [])
})

test('the player adds an entry with its lines and a record link, and the change shows in the log', (t) => {
  const engine = mythicEngine(t)

  const events = add(engine, 'threads', 'Find the lost heir', { lines: 2, record: 'NPCs/Aldric' })

  assert.deepEqual(list(engine, 'threads'), [{ id: 'e1', text: 'Find the lost heir', lines: 2, record: 'NPCs/Aldric' }])
  const event = one(events)
  assert.equal(event.type, 'mythic.list_changed')
  assert.equal(event.text, 'Thread added: Find the lost heir (2 lines).')
})

test('an entry fills one line by default and has no record', (t) => {
  const engine = mythicEngine(t)

  add(engine, 'characters', 'Bertha the Angry Avian')

  assert.deepEqual(list(engine, 'characters'), [{ id: 'e1', text: 'Bertha the Angry Avian', lines: 1, record: null }])
})

test('entry ids are never reused, across both lists', (t) => {
  const engine = mythicEngine(t)
  add(engine, 'threads', 'Get off the island')
  add(engine, 'characters', 'Tocky McAdams')
  engine.act({ type: 'mythic.remove_entry', list: 'threads', id: 'e1' })

  add(engine, 'threads', 'Find the missing crew')

  assert.deepEqual(list(engine, 'threads').map((e) => e.id), ['e3'])
})

test('an entry fills 1 to 3 lines and has text', (t) => {
  const engine = mythicEngine(t)

  for (const lines of [0, 4, 1.5, '2']) {
    assert.throws(() => add(engine, 'threads', 'Escape', { lines }), IllegalActionError)
  }
  assert.throws(() => add(engine, 'threads', '   '), IllegalActionError)
  assert.throws(() => add(engine, 'quests', 'Escape'), IllegalActionError)
  assert.deepEqual(list(engine, 'threads'), [])
})

test('a list holds 25 lines, so a 26th line is refused', (t) => {
  const engine = mythicEngine(t)
  for (let i = 0; i < 8; i++) add(engine, 'threads', `Thread ${i}`, { lines: 3 })
  add(engine, 'threads', 'Thread 8')

  assert.throws(() => add(engine, 'threads', 'One too many'), /25 lines/)
  assert.throws(() => engine.act({ type: 'mythic.edit_entry', list: 'threads', id: 'e9', lines: 2 }), /25 lines/)
  assert.equal(list(engine, 'threads').length, 9)
  add(engine, 'characters', 'The other list has room')
})

test('the player edits the text, the lines and the record of an entry', (t) => {
  const engine = mythicEngine(t)
  add(engine, 'characters', 'Minga', { record: 'Minga' })

  const events = engine.act({ type: 'mythic.edit_entry', list: 'characters', id: 'e1', text: 'Minga the lizard man', lines: 3 })
  engine.act({ type: 'mythic.edit_entry', list: 'characters', id: 'e1', record: null })

  assert.deepEqual(list(engine, 'characters'), [{ id: 'e1', text: 'Minga the lizard man', lines: 3, record: null }])
  assert.equal(one(events).text, 'Character edited: Minga the lizard man (3 lines).')
})

test('the player removes an entry', (t) => {
  const engine = mythicEngine(t)
  add(engine, 'threads', 'Get off the island')
  add(engine, 'threads', 'Find the mystical stone')

  const events = engine.act({ type: 'mythic.remove_entry', list: 'threads', id: 'e1' })

  assert.deepEqual(list(engine, 'threads').map((e) => e.text), ['Find the mystical stone'])
  assert.equal(one(events).text, 'Thread removed: Get off the island.')
})

test('an edit or a removal of an entry that is not on the list is refused', (t) => {
  const engine = mythicEngine(t)
  add(engine, 'threads', 'Get off the island')

  assert.throws(() => engine.act({ type: 'mythic.remove_entry', list: 'characters', id: 'e1' }), /no entry 'e1'/)
  assert.throws(() => engine.act({ type: 'mythic.edit_entry', list: 'threads', id: 'e7', text: 'x' }), /no entry 'e7'/)
})

test('only the player edits the lists', (t) => {
  const engine = mythicEngine(t)

  assert.throws(() => engine.act({ type: 'mythic.add_entry', list: 'threads', text: 'Escape' }, REFEREE), ActorError)
})

test('a campaign saved before the lists existed gets empty lists on its first edit', (t) => {
  const engine = mythicEngine(t, [], { mythic: { chaos_factor: 4 } })

  add(engine, 'threads', 'Get off the island')

  assert.deepEqual(engine.state().mythic, {
    chaos_factor: 4, threads: [{ id: 'e1', text: 'Get off the island', lines: 1, record: null }], characters: [], next_entry: 2,
  })
})

test('a list of 6 to 10 lines rolls a d4 for the section: the book example draws line 6 of 7 by d4 3 and d10 1', (t) => {
  // The book example on p. 44: a characters list of 7 lines, d4 3 picks section 2, d10 1 picks its line 1, line 6.
  const engine = mythicEngine(t, [3, 1])
  for (const name of ['Tocky McAdams', 'Bertha', 'Jungle', 'Dinosaurs', 'Active volcano', 'Minga the lizard man', 'Unknown survivor']) {
    add(engine, 'characters', name)
  }

  const card = draw(engine, 'mythic.draw_character')

  assert.equal(card.procedure, 'mythic.draw_character')
  assert.equal(card.outcome, 'drawn')
  assert.equal(card.dice, 'd4 + d10')
  assert.deepEqual(card.rolls, [3, 1])
  assert.equal(card.total, 6)
  assert.equal(card.entry, 'e6')
  assert.equal(card.text, 'Character drawn: Minga the lizard man (line 6 of 7).')
  assert.equal((card.cite as { rule: string }).rule, 'mythic.adventure_lists')
})

test('a list of up to 5 lines rolls one d10 for the line: the book example rolls 6 for line 3', (t) => {
  const engine = mythicEngine(t, [6])
  for (const name of ['Get off the island', 'Find missing crew', 'Find mystical stone']) add(engine, 'threads', name)

  const card = draw(engine)

  assert.equal(card.dice, 'd10')
  assert.deepEqual(card.rolls, [6])
  assert.equal(card.text, 'Thread drawn: Find mystical stone (line 3 of 3).')
})

test('a draw that lands on an empty line rolls again', (t) => {
  const engine = mythicEngine(t, [9, 3])
  add(engine, 'threads', 'Get off the island')
  add(engine, 'threads', 'Find missing crew')

  const card = draw(engine)

  assert.deepEqual(card.rolls, [9, 3])
  assert.equal(card.text, 'Thread drawn: Find missing crew (line 2 of 2).')
})

test('the section die grows with the list: d6 for 11-15 lines, d8 for 16-20, d10 for 21-25', (t) => {
  const engine = mythicEngine(t, [6, 10, 8, 1, 10, 10])
  for (let i = 0; i < 5; i++) add(engine, 'threads', `Thread ${i + 1}`, { lines: 3 })
  const d6 = draw(engine)
  assert.equal(d6.dice, 'd6 + d10')
  assert.equal(d6.total, 15)

  add(engine, 'threads', 'Thread 6', { lines: 3 })
  const d8 = draw(engine)
  assert.equal(d8.dice, 'd8 + d10')
  assert.equal(d8.total, 16)

  for (let i = 6; i < 8; i++) add(engine, 'threads', `Thread ${i + 1}`, { lines: 3 })
  add(engine, 'threads', 'Thread 9')
  const d10 = draw(engine)
  assert.equal(d10.dice, 'd10 + d10')
  assert.equal(d10.text, 'Thread drawn: Thread 9 (line 25 of 25).')
})

test('an entry on 3 lines is drawn three times as often as one on 1 line', (t) => {
  // The dice hold each pair of the d4 (2 sections) and the d10 once. Lines 1 to 6 are filled, so each takes 4 pairs,
  // and a pair on the empty lines 7 to 10 rolls again with the next pair.
  const rolls: number[] = []
  for (let section = 1; section <= 4; section++) for (let line = 1; line <= 10; line++) rolls.push(section, line)
  const engine = mythicEngine(t, rolls)
  add(engine, 'threads', 'Heavy', { lines: 3 })
  add(engine, 'threads', 'Light')
  add(engine, 'threads', 'Filler', { lines: 2 })

  const counts: Record<string, number> = {}
  for (let i = 0; i < 6 * 4; i++) {
    const card = draw(engine)
    counts[card.entry as string] = (counts[card.entry as string] ?? 0) + 1
  }

  assert.deepEqual(counts, { e1: 12, e2: 4, e3: 8 })
})

test('a draw on an empty list is refused', (t) => {
  const engine = mythicEngine(t)

  assert.throws(() => draw(engine), /threads list is empty/)
})

async function refereeCalls(engine: Engine, tool: string, input: Record<string, unknown> = {}): Promise<ToolResultEvent> {
  const referee = new ScriptedReferee(engine, engine.paths, [[Call(`mcp__engine__${tool}`, input)]])
  const events: RefereeEvent[] = []
  for await (const event of referee.turn('Go on.')) events.push(event)
  return one(events.filter((e): e is ToolResultEvent => e.type === 'tool_result'))
}

test('the referee draws from each list with mythic-draw_thread and mythic-draw_character', async (t) => {
  const engine = mythicEngine(t, [2, 1])
  add(engine, 'threads', 'Get off the island')
  add(engine, 'characters', 'Tocky McAdams')

  const thread = await refereeCalls(engine, 'mythic-draw_thread', { reason: 'a random event names a thread' })
  const character = await refereeCalls(engine, 'mythic-draw_character')

  assert.ok(thread.ok, thread.error)
  assert.equal(one(thread.events).text, 'Thread drawn: Get off the island (line 1 of 1).')
  assert.ok(character.ok, character.error)
  assert.equal(one(character.events).entry, 'e2')
})
