/**
 * Tests for the OSE `ose.create_character` procedure through `Engine.act`. Ported from `tests/test_harness_character.py`.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { CampaignPaths } from '../src/campaign.ts'
import { CLASS_HIT_DICE, CLASS_SAVES, classSaves, SAVES } from '../src/character.ts'
import type { Engine } from '../src/engine.ts'
import { IllegalActionError } from '../src/errors.ts'
import type { LightSource } from '../src/light.ts'
import type { RefereeEvent, ToolResultEvent } from '../src/referee/events.ts'
import { Call, ScriptedReferee } from '../src/referee/scripted.ts'
import { ScriptedDice } from '../src/rng.ts'
import { makeCampaign, NO_WANDERING_PLUGINS, reopen, tempFolder } from './fixtures.ts'

// STR 9, INT 12, WIS 7, DEX 14, CON 16, CHA 10: three dice each, then the d8 hit die.
const FIGHTER_ROLLS = [3, 3, 3, 4, 4, 4, 2, 2, 3, 5, 5, 4, 6, 5, 5, 3, 3, 4, 5]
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

type Kept = { abilities: Record<string, number>; qualifies_for: string[] }
const kept = (engine: Engine) => (engine.state().ose as { kept_roll: Kept | null }).kept_roll!

test('creating a character rolls 3d6 in order and adds a party member', (t) => {
  const engine = openEngine(emptyPartyCampaign(t), FIGHTER_ROLLS)

  const events = engine.act(create('Brannoc', 'Fighter', { description: 'A scarred gate guard.' }))

  const [member, ...others] = engine.state().party.members
  assert.deepEqual(others, [])
  assert.equal(member!.name, 'Brannoc')
  assert.equal(member!.class, 'Fighter')
  assert.equal(member!.description, 'A scarred gate guard.')
  assert.deepEqual(Object.entries(member!.abilities as object), [['STR', 9], ['INT', 12], ['WIS', 7], ['DEX', 14], ['CON', 16], ['CHA', 10]])
  assert.equal(member!.xp, 0)
  assert.deepEqual(member!.hp, { value: 7, max: 7 }) // d8 roll 5 + CON modifier 2
  assert.deepEqual(events.map((e) => e.type), ['mechanics', 'character_created'])
  assert.equal(events[0]!.text, 'Rolled Brannoc the Fighter: STR 9, INT 12, WIS 7, DEX 14, CON 16, CHA 10; d8 hit die gave 7 HP.')
})

test('the new character has a note with a mechanical block', (t) => {
  const root = emptyPartyCampaign(t)
  const engine = openEngine(root, FIGHTER_ROLLS)

  engine.act(create())

  const note = readFileSync(join(new CampaignPaths(root).vault, 'Characters', 'Brannoc.md'), 'utf8')
  assert.ok(note.includes('Class: Fighter'), note)
})

for (const [id, bad] of [['bad0', { character_name: '  ' }], ['bad1', { class: 'Wizard' }]] as const) {
  test(`a nameless character or unknown class is refused with no dice used[${id}]`, (t) => {
    const engine = openEngine(emptyPartyCampaign(t))
    const command = create()
    assert.throws(() => engine.act({ ...command, inputs: { ...command.inputs, ...bad } }), IllegalActionError)
    assert.deepEqual(engine.state().party.members, [])
  })
}

test('a roll that misses the class is kept and lists the classes it qualifies for', (t) => {
  const engine = openEngine(emptyPartyCampaign(t), LOW_INT_SCORES)

  const events = engine.act(create('Brannoc', 'Elf'))

  const state = engine.state()
  assert.deepEqual(state.party.members, [])
  assert.deepEqual(kept(engine).abilities, { STR: 9, INT: 3, WIS: 7, DEX: 14, CON: 16, CHA: 10 })
  assert.deepEqual(kept(engine).qualifies_for, ['Cleric', 'Dwarf', 'Fighter', 'Halfling', 'Magic-User', 'Thief'])
  assert.deepEqual(events.map((e) => e.type), ['mechanics'])
  assert.equal(
    events[0]!.text,
    'Rolled STR 9, INT 3, WIS 7, DEX 14, CON 16, CHA 10. Cannot be an Elf: needs INT 9 (rolled 3). ' +
      'These scores are kept; choose one of: Cleric, Dwarf, Fighter, Halfling, Magic-User, Thief.',
  )
})

test('a second command uses the kept scores instead of rolling again', (t) => {
  const engine = openEngine(emptyPartyCampaign(t), [...LOW_INT_SCORES, 5]) // the one extra value is the Fighter hit die
  engine.act(create('Brannoc', 'Elf'))

  engine.act(create('Brannoc', 'Fighter'))

  const [member] = engine.state().party.members
  assert.equal((member!.abilities as Record<string, number>).INT, 3)
  assert.equal(member!.hp!.max, 7)
  assert.equal((engine.state().ose as { kept_roll: Kept | null }).kept_roll, null)
})

test('a class the kept scores do not allow is refused with the reason', (t) => {
  const engine = openEngine(emptyPartyCampaign(t), LOW_INT_SCORES)
  engine.act(create('Brannoc', 'Elf'))

  assert.throws(() => engine.act(create('Brannoc', 'Elf')), new IllegalActionError(
    'Elf needs INT 9 (rolled 3). The kept scores are STR 9, INT 3, WIS 7, DEX 14, CON 16, CHA 10; ' +
      'choose one of: Cleric, Dwarf, Fighter, Halfling, Magic-User, Thief.',
  ))
  assert.equal(kept(engine).abilities.INT, 3)
  assert.deepEqual(engine.state().party.members, [])
})

test('the creation form offers every class with fighter first and an optional description', (t) => {
  const form = openEngine(emptyPartyCampaign(t)).creationForm()!

  assert.equal(form.procedure, 'ose.create_character')
  assert.deepEqual(form.inputs.map((i) => [i.name, i.type, i.required]), [
    ['class', 'string', true], ['character_name', 'string', true], ['description', 'text', false],
  ])
  const choices = form.inputs[0]!.choices!
  assert.equal(choices[0], 'Fighter')
  assert.deepEqual([...choices].sort(), Object.keys(CLASS_HIT_DICE).sort())
})

test('the kept roll survives a restart', (t) => {
  const root = emptyPartyCampaign(t)
  openEngine(root, LOW_INT_SCORES).act(create('Brannoc', 'Elf'))

  assert.equal(kept(openEngine(root)).abilities.INT, 3)
})

test('the first character carries the unclaimed torch', (t) => {
  const engine = openEngine(emptyPartyCampaign(t), FIGHTER_ROLLS)

  engine.act(create())

  assert.equal((engine.state().light as LightSource[])[0]!.bearer, 'c1')
})

async function refereeResult(engine: Engine, args: Record<string, unknown>, text: string): Promise<ToolResultEvent> {
  const referee = new ScriptedReferee(engine, engine.paths, [[Call('mcp__engine__create_character', args)]])
  const events: RefereeEvent[] = []
  for await (const event of referee.turn(text)) events.push(event)
  return events.find((e): e is ToolResultEvent => e.type === 'tool_result')!
}

test('the referee can create the character the player agreed on', async (t) => {
  const engine = openEngine(emptyPartyCampaign(t), FIGHTER_ROLLS)
  const args = { inputs: { class: 'Fighter', character_name: 'Brannoc', description: 'A scarred gate guard.' } }

  const result = await refereeResult(engine, args, 'Brannoc it is.')

  assert.ok(result.ok)
  assert.equal(engine.state().party.members[0]!.description, 'A scarred gate guard.')
})

test('the referee tool result shows the classes the kept scores qualify for', async (t) => {
  const engine = openEngine(emptyPartyCampaign(t), LOW_INT_SCORES)
  const args = { inputs: { class: 'Elf', character_name: 'Brannoc', description: '' } }

  const result = await refereeResult(engine, args, 'An elf, please.')

  assert.ok(result.ok)
  const [card, ...others] = (result.output as { events: { text: string }[] }).events
  assert.deepEqual(others, [])
  const qualifies = card!.text.split('choose one of: ')[1]!
  assert.ok(qualifies.includes('Fighter') && !qualifies.includes('Elf'))
})

test('a new character has the saves of its class, no AC modifier, and the AC of its Dexterity', (t) => {
  const engine = openEngine(emptyPartyCampaign(t), FIGHTER_ROLLS)

  engine.act(create())

  const [member] = engine.state().party.members
  assert.deepEqual(member!.saves, { death: 12, wands: 13, paralysis: 14, breath: 15, spells: 16 })
  assert.deepEqual([member!.ac_modifier, member!.ac], [0, 8])
})

test('every class has all five saves', () => {
  assert.deepEqual(Object.keys(CLASS_SAVES).sort(), Object.keys(CLASS_HIT_DICE).sort())
  for (const row of Object.values(CLASS_SAVES)) assert.deepEqual(Object.keys(row), [...SAVES])
})

function correct(engine: Engine, field: string, value: unknown) {
  return engine.act({ type: 'set_field', who: 'c1', field, value })
}

test('a level correction recalculates the saves from the class table', (t) => {
  const engine = openEngine(emptyPartyCampaign(t), FIGHTER_ROLLS)
  engine.act(create())

  correct(engine, 'level', 4)

  assert.deepEqual(engine.state().party.members[0]!.saves, { death: 10, wands: 11, paralysis: 12, breath: 13, spells: 14 })
})

test('a class correction recalculates the saves and the hit die', (t) => {
  const engine = openEngine(emptyPartyCampaign(t), FIGHTER_ROLLS)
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
