/**
 * Tests for the OSE `ose.create_character` procedure through `Engine.act`. Ported from `tests/test_harness_character.py`.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { CampaignPaths } from '../src/campaign.ts'
import { CLASS_HIT_DICE, classSaves, SAVE_TABLES, SAVES } from '../src/character.ts'
import type { Engine } from '../src/engine.ts'
import { ActorError, IllegalActionError } from '../src/errors.ts'
import { readHistory } from '../src/history.ts'
import type { LightSource } from '../src/light.ts'
import type { RefereeEvent, ToolResultEvent } from '../src/referee/events.ts'
import { Call, ScriptedReferee } from '../src/referee/scripted.ts'
import { ScriptedDice } from '../src/rng.ts'
import { makeCampaign, NO_WANDERING_PLUGINS, reopen, tempFolder } from './fixtures.ts'

const SCORE_ROLLS = [3, 3, 3, 4, 4, 4, 2, 2, 3, 5, 5, 4, 6, 5, 5, 3, 3, 4] // STR 9, INT 12, WIS 7, DEX 14, CON 16, CHA 10
const FIGHTER_ROLLS = [5, 3, 4, 4] // the d8 hit die, then 3d6 for the gold
const LOW_INT_SCORES = [3, 3, 3, 1, 1, 1, 2, 2, 3, 5, 5, 4, 6, 5, 5, 3, 3, 4] // INT 3, below the Elf minimum of 9

function emptyPartyCampaign(t: TestContext): string {
  return makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['ose'], party: [] })
}

function openEngine(root: string, rolls: number[] = []): Engine {
  return reopen(root, new ScriptedDice(rolls), NO_WANDERING_PLUGINS)
}

function create(name = 'Brannoc', characterClass = 'Fighter', extra: Record<string, unknown> = {}) {
  return { type: 'procedure', name: 'ose.create_character', inputs: { class: characterClass, character_name: name, ...extra } }
}

const rollScores = (method: unknown) => ({ type: 'ose.roll_scores', method })

/** An engine whose player rolled `rolls` by 3d6 in order. `more` is what the dice give after them. */
function rolledEngine(t: TestContext, rolls: number[], more: number[] = []): Engine {
  const engine = openEngine(emptyPartyCampaign(t), [...rolls, ...more])
  engine.act(rollScores('3d6'))
  return engine
}

const keptScores = (engine: Engine) => engine.creationForm()!.roll!.kept?.scores.map((s) => [s.label, s.score])
const FIGHTER_SCORES = [['STR', 9], ['INT', 12], ['WIS', 7], ['DEX', 14], ['CON', 16], ['CHA', 10]]

test('3d6 in order gives the six scores and one card', (t) => {
  const engine = openEngine(emptyPartyCampaign(t), SCORE_ROLLS)

  const [card, ...others] = engine.act(rollScores('3d6'))

  assert.deepEqual(others, [])
  assert.equal(card!.text, 'Ability scores (3d6 in order): STR 9, INT 12, WIS 7, DEX 14, CON 16, CHA 10.')
  assert.equal(card!.detail, 'STR 3 3 3, INT 4 4 4, WIS 2 2 3, DEX 5 5 4, CON 6 5 5, CHA 3 3 4')
  assert.deepEqual(keptScores(engine), FIGHTER_SCORES)
})

test('4d6 drops the lowest die of each score', (t) => {
  const engine = openEngine(emptyPartyCampaign(t), [1, 6, 5, 4, 3, 3, 3, 3, 6, 6, 6, 6, 2, 1, 1, 1, 5, 2, 5, 5, 4, 4, 1, 1])

  const [card] = engine.act(rollScores('4d6'))

  assert.equal(card!.text, 'Ability scores (4d6, drop the lowest): STR 15, INT 9, WIS 18, DEX 4, CON 15, CHA 9.')
  assert.equal(card!.detail, 'STR 1 6 5 4, INT 3 3 3 3, WIS 6 6 6 6, DEX 2 1 1 1, CON 5 2 5 5, CHA 4 4 1 1')
})

test('a second roll replaces the first, and both cards are in the log', (t) => {
  const root = emptyPartyCampaign(t)
  const engine = openEngine(root, [...SCORE_ROLLS, ...Array<number>(24).fill(6)])

  engine.act(rollScores('3d6'))
  engine.act(rollScores('4d6'))

  assert.deepEqual(keptScores(engine)!.map(([, score]) => score), [18, 18, 18, 18, 18, 18])
  const cards = readHistory(new CampaignPaths(root)).flatMap((e) => (e.type === 'events' ? e.events : []))
  assert.deepEqual(cards.map((c) => (c.text as string).split(':')[0]), ['Ability scores (3d6 in order)', 'Ability scores (4d6, drop the lowest)'])
})

for (const method of ['2d6', null, 'toString']) {
  test(`a roll by the method ${method} is refused with no dice used`, (t) => {
    assert.throws(() => openEngine(emptyPartyCampaign(t)).act(rollScores(method)), IllegalActionError)
  })
}

test('only the player rolls the scores by command', (t) => {
  assert.throws(() => openEngine(emptyPartyCampaign(t)).act(rollScores('3d6'), 'referee'), ActorError)
})

test('creation uses the kept scores, rolls the hit points and the gold, and clears the scores', (t) => {
  const engine = rolledEngine(t, SCORE_ROLLS, FIGHTER_ROLLS)

  const events = engine.act(create('Brannoc', 'Fighter', { description: 'A scarred gate guard.' }))

  const [member, ...others] = engine.state().party.members
  assert.deepEqual(others, [])
  assert.equal(member!.name, 'Brannoc')
  assert.equal(member!.class, 'Fighter')
  assert.equal(member!.description, 'A scarred gate guard.')
  assert.deepEqual(Object.entries(member!.abilities as object), FIGHTER_SCORES)
  assert.equal(member!.xp, 0)
  assert.deepEqual(member!.hp, { value: 7, max: 7 }) // d8 roll 5 + CON modifier 2
  assert.deepEqual(member!.coins, { cp: 0, sp: 0, ep: 0, gp: 110, pp: 0 })
  assert.deepEqual(events.map((e) => e.type), ['mechanics', 'character_created'])
  assert.equal(events[0]!.text, 'Brannoc the Fighter: STR 9, INT 12, WIS 7, DEX 14, CON 16, CHA 10; 7 HP. Starting gold: 3d6 × 10 = 110 gp.')
  assert.deepEqual([events[0]!.dice, events[0]!.rolls, events[0]!.detail], ['d8', [5], 'Hit points: d8 5, CON +2; starting gold: 3d6 3 4 4'])
  assert.equal(engine.creationForm()!.roll!.kept, null)
})

test('a low Constitution leaves at least 1 hit point', (t) => {
  const engine = rolledEngine(t, Array<number>(18).fill(1), [1, 3, 4, 4])

  engine.act(create('Brannoc', 'Magic-User'))

  assert.deepEqual(engine.state().party.members[0]!.hp, { value: 1, max: 1 })
})

test('the player cannot make a character before the scores are rolled', (t) => {
  const engine = openEngine(emptyPartyCampaign(t))

  assert.throws(() => engine.act(create()), new IllegalActionError('roll the ability scores first'))
})

test('the new character has a note with a mechanical block', (t) => {
  const engine = rolledEngine(t, SCORE_ROLLS, FIGHTER_ROLLS)

  engine.act(create())

  const note = readFileSync(join(engine.paths.vault, 'Characters', 'Brannoc.md'), 'utf8')
  assert.ok(note.includes('Class: Fighter'), note)
})

for (const [id, bad] of [['bad0', { character_name: '  ' }], ['bad1', { class: 'Wizard' }]] as const) {
  test(`a nameless character or unknown class is refused with no dice used[${id}]`, (t) => {
    const engine = rolledEngine(t, SCORE_ROLLS)
    const command = create()
    assert.throws(() => engine.act({ ...command, inputs: { ...command.inputs, ...bad } }), IllegalActionError)
    assert.deepEqual(engine.state().party.members, [])
  })
}

test('a class the kept scores do not allow is refused with the reason', (t) => {
  const engine = rolledEngine(t, LOW_INT_SCORES)

  assert.throws(() => engine.act(create('Brannoc', 'Elf')), new IllegalActionError(
    'Elf needs INT 9 (rolled 3). Choose one of: Fighter, Cleric, Magic-User, Thief, Dwarf, Halfling.',
  ))
  assert.deepEqual(engine.state().party.members, [])
})

test('the creation form offers the two methods, every class with fighter first and an optional description', (t) => {
  const form = openEngine(emptyPartyCampaign(t)).creationForm()!

  assert.equal(form.procedure, 'ose.create_character')
  assert.deepEqual(form.inputs.map((i) => [i.name, i.type, i.required]), [
    ['class', 'string', true], ['character_name', 'string', true], ['description', 'text', false],
  ])
  const choices = form.inputs[0]!.choices!
  assert.equal(choices[0], 'Fighter')
  assert.deepEqual([...choices].sort(), Object.keys(CLASS_HIT_DICE).sort())
  assert.deepEqual(form.roll, {
    command: 'ose.roll_scores',
    methods: [{ id: '3d6', label: '3d6 in order' }, { id: '4d6', label: '4d6, drop the lowest' }],
    kept: null,
  })
  assert.equal(form.allowed, undefined)
})

test('the creation form holds the kept scores and the classes that they allow', (t) => {
  const form = rolledEngine(t, LOW_INT_SCORES).creationForm()!

  assert.deepEqual(form.roll!.kept, {
    method: '3d6',
    scores: [
      { label: 'STR', score: 9, modifier: 0 }, { label: 'INT', score: 3 }, { label: 'WIS', score: 7, modifier: -1 },
      { label: 'DEX', score: 14, modifier: 1 }, { label: 'CON', score: 16, modifier: 2 }, { label: 'CHA', score: 10, modifier: 0 },
    ],
  })
  assert.deepEqual(form.allowed, { class: ['Fighter', 'Cleric', 'Magic-User', 'Thief', 'Dwarf', 'Halfling'] })
})

test('a halfling needs both Constitution and Dexterity', (t) => {
  const lowDex = [...Array<number>(9).fill(4), 2, 2, 2, 4, 4, 4, 4, 4, 4]

  assert.deepEqual(rolledEngine(t, lowDex).creationForm()!.allowed!.class, ['Fighter', 'Cleric', 'Magic-User', 'Thief', 'Dwarf', 'Elf'])
})

test('the kept scores survive a restart', (t) => {
  const engine = rolledEngine(t, SCORE_ROLLS)

  assert.deepEqual(keptScores(openEngine(engine.paths.root)), FIGHTER_SCORES)
})

test('the first character carries the unclaimed torch', (t) => {
  const engine = rolledEngine(t, SCORE_ROLLS, FIGHTER_ROLLS)

  engine.act(create())

  assert.equal((engine.state().light as LightSource[])[0]!.bearer, 'c1')
})

const PAPER = { STR: 9, INT: 12, WIS: 7, DEX: 14, CON: 16, CHA: 10, level: 4, hp: 21, gp: 35 }

const typeIn = (characterClass: string, typed: Record<string, unknown> = PAPER) => ({ ...create('Brannoc', characterClass), typed })

test('a typed-in character gets the typed values, full hit points and the saves of its level, with no roll', (t) => {
  const engine = openEngine(emptyPartyCampaign(t))

  const events = engine.act(typeIn('Fighter'))

  const [member] = engine.state().party.members
  assert.deepEqual(Object.entries(member!.abilities as object), FIGHTER_SCORES)
  assert.equal(member!.level, 4)
  assert.deepEqual([member!.xp, member!.next_level], [8000, '16000'])
  assert.deepEqual(member!.hp, { value: 21, max: 21 })
  assert.equal(member!.coins!.gp, 35)
  assert.deepEqual(member!.saves, { death: 10, wands: 11, paralysis: 12, breath: 13, spells: 14 })
  assert.deepEqual([member!.hit_die, member!.ac], ['d8', 8])
  assert.deepEqual(events.map((e) => e.type), ['mechanics', 'character_created'])
  assert.equal(
    events[0]!.text,
    'Brannoc the Fighter: STR 9, INT 12, WIS 7, DEX 14, CON 16, CHA 10; level 4; 21 HP; 35 gp. Typed in by the player.',
  )
})

for (const [field, value, message] of [
  ['STR', 2, 'STR must be from 3 to 18, got 2'],
  ['CHA', 19, 'CHA must be from 3 to 18, got 19'],
  ['DEX', 9.5, 'DEX is a whole number, got 9.5'],
  ['level', 0, 'Level must be from 1 to 8, got 0'],
  ['level', 9, 'Level must be from 1 to 8, got 9'],
  ['hp', 0, 'Hit points must be at least 1, got 0'],
  ['gp', -1, 'Gold must be at least 0, got -1'],
] as const) {
  test(`a typed-in halfling with ${field} ${value} is refused`, (t) => {
    const engine = openEngine(emptyPartyCampaign(t))

    assert.throws(() => engine.act(typeIn('Halfling', { ...PAPER, [field]: value })), new IllegalActionError(message))
    assert.deepEqual(engine.state().party.members, [])
  })
}

test('a typed-in character may miss the minimum scores of its class', (t) => {
  const engine = openEngine(emptyPartyCampaign(t))

  engine.act(typeIn('Elf', { ...PAPER, INT: 3 }))

  assert.equal(engine.state().party.members[0]!.class, 'Elf')
})

test('the creation form lists the numbers to type in', (t) => {
  assert.deepEqual(openEngine(emptyPartyCampaign(t)).creationForm()!.typed!.map((n) => [n.name, n.label]), [
    ['STR', 'STR'], ['INT', 'INT'], ['WIS', 'WIS'], ['DEX', 'DEX'], ['CON', 'CON'], ['CHA', 'CHA'],
    ['level', 'Level'], ['hp', 'Hit points'], ['gp', 'Gold'],
  ])
})

async function refereeResult(engine: Engine, args: Record<string, unknown>, text: string): Promise<ToolResultEvent> {
  const referee = new ScriptedReferee(engine, engine.paths, [[Call('mcp__engine__create_character', args)]])
  const events: RefereeEvent[] = []
  for await (const event of referee.turn(text)) events.push(event)
  return events.find((e): e is ToolResultEvent => e.type === 'tool_result')!
}

test('the referee tool rolls 3d6 in order when no scores are kept', async (t) => {
  const engine = openEngine(emptyPartyCampaign(t), [...SCORE_ROLLS, ...FIGHTER_ROLLS])
  const args = { inputs: { class: 'Fighter', character_name: 'Brannoc', description: 'A scarred gate guard.' } }

  const result = await refereeResult(engine, args, 'Brannoc it is.')

  assert.ok(result.ok)
  const [member] = engine.state().party.members
  assert.equal(member!.description, 'A scarred gate guard.')
  assert.deepEqual(Object.entries(member!.abilities as object), FIGHTER_SCORES)
  assert.equal(member!.coins!.gp, 110)
  const { events } = result.output as { events: { text: string }[] }
  assert.match(events[0]!.text, /^Ability scores \(3d6 in order\)/)
})

test('the referee tool uses the scores that the player rolled', async (t) => {
  const engine = rolledEngine(t, SCORE_ROLLS, FIGHTER_ROLLS)

  const result = await refereeResult(engine, { inputs: { class: 'Fighter', character_name: 'Brannoc' } }, 'Brannoc it is.')

  assert.ok(result.ok)
  assert.deepEqual(Object.entries(engine.state().party.members[0]!.abilities as object), FIGHTER_SCORES)
})

test('scores that the referee tool rolls and that miss the class are kept, and the card lists the classes they allow', async (t) => {
  const engine = openEngine(emptyPartyCampaign(t), LOW_INT_SCORES)

  const result = await refereeResult(engine, { inputs: { class: 'Elf', character_name: 'Brannoc' } }, 'An elf, please.')

  assert.ok(result.ok)
  const [card, ...others] = (result.output as { events: { text: string }[] }).events
  assert.deepEqual(others, [])
  assert.match(card!.text, /Elf needs INT 9 \(rolled 3\)\. Choose one of: Fighter, Cleric, Magic-User, Thief, Dwarf, Halfling\.$/)
  assert.deepEqual(engine.state().party.members, [])
  assert.deepEqual(keptScores(engine)![1], ['INT', 3])
})

test('a new character has the saves of its class, no AC modifier, and the AC of its Dexterity', (t) => {
  const engine = rolledEngine(t, SCORE_ROLLS, FIGHTER_ROLLS)

  engine.act(create())

  const [member] = engine.state().party.members
  assert.deepEqual(member!.saves, { death: 12, wands: 13, paralysis: 14, breath: 15, spells: 16 })
  assert.deepEqual([member!.ac_modifier, member!.ac], [0, 8])
})

test('every class has all five saves', () => {
  assert.deepEqual(Object.keys(SAVE_TABLES).sort(), Object.keys(CLASS_HIT_DICE).sort())
  for (const name of Object.keys(SAVE_TABLES)) assert.deepEqual(Object.keys(classSaves(name, 1)), [...SAVES])
})

function correct(engine: Engine, field: string, value: unknown) {
  return engine.act({ type: 'set_field', who: 'c1', field, value })
}

test('a level correction recalculates the saves from the class table', (t) => {
  const engine = rolledEngine(t, SCORE_ROLLS, FIGHTER_ROLLS)
  engine.act(create())

  correct(engine, 'level', 4)

  assert.deepEqual(engine.state().party.members[0]!.saves, { death: 10, wands: 11, paralysis: 12, breath: 13, spells: 14 })
})

test('a class correction recalculates the saves and the hit die', (t) => {
  const engine = rolledEngine(t, SCORE_ROLLS, FIGHTER_ROLLS)
  engine.act(create())

  correct(engine, 'class', 'Magic-User')

  const [member] = engine.state().party.members
  assert.deepEqual(member!.saves, { death: 13, wands: 14, paralysis: 13, breath: 16, spells: 15 })
  assert.equal(member!.hit_die, 'd4')
})

test('a level past the class table keeps the saves of its last row', () => {
  assert.deepEqual(classSaves('Halfling', 8), { death: 4, wands: 5, paralysis: 6, breath: 7, spells: 8 })
  assert.deepEqual(classSaves('Halfling', 12), classSaves('Halfling', 8))
})

test('a level correction of a member with no class raises the KeyError of Python', (t) => {
  const engine = openEngine(makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['ose'], party: [{ name: 'Wren' }] }))

  assert.throws(() => engine.act({ type: 'set_field', who: 'c1', field: 'level', value: 2 }), { name: 'KeyError', message: "'class'" })
  assert.equal(engine.state().party.members[0]!.level, undefined)
})
