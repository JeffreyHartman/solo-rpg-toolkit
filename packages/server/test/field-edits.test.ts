/**
 * Tests for the `set_field` command of `Engine.act`: the player edits a field of the character sheet (ADR 0005, ADR
 * 0009). Ported from `tests/test_harness_field_edits.py`.
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { DerivedFieldError, IllegalActionError } from '../src/errors.ts'
import type { Engine } from '../src/engine.ts'
import { pyDict } from '../src/python.ts'
import { REFEREE } from '../src/registry.ts'
import type { Member } from '../src/state.ts'
import { characterNote } from '../src/vault.ts'
import { bareEngine, one, type NewMember } from './fixtures.ts'

const WREN: NewMember = {
  name: 'Wren', notes: '', level: 1, calling: 'Scout', scores: { STR: 9 },
  grit: { value: 3, max: 5 }, luck: { value: 2, max: 4 }, brave: false, speed: 30,
}

/** A ruleset with one member field of each edit kind and type that the sheet edits. */
function sheetEngine(t: TestContext, party: NewMember[] = [{ ...WREN }]): Engine {
  return bareEngine(t, { party }, (registry, plugin) => {
    registry.addMemberFields(plugin, pyDict([
      ['name', { type: 'string', label: 'Name', edit: 'free' }],
      ['notes', { type: 'text', label: 'Notes', edit: 'free' }],
      ['level', { type: 'integer', label: 'Level', edit: 'correction' }],
      ['calling', { type: 'choice', label: 'Calling', edit: 'correction', choices: ['Scout', 'Sage'] }],
      ['scores', { type: 'group', label: 'Scores', edit: 'correction', parts: pyDict([['STR', 'Strength']]) }],
      ['grit', { type: 'track', label: 'Grit', edit: 'correction', min: -2 }],
      ['luck', { type: 'track', label: 'Luck', edit: 'correction', min: 0, max_derived: true }],
      ['brave', { type: 'boolean', label: 'Brave', edit: 'free' }],
      ['speed', { type: 'integer', label: 'Speed', edit: 'derived' }],
    ]))
  })
}

function wren(engine: Engine): Member {
  return engine.state().party.members[0]!
}

const refused = (kind: new (...args: never[]) => Error, text: string) => (e: unknown) => e instanceof kind && e.message.includes(text)

test('a free edit changes the state and the mechanical block with no card', (t) => {
  const engine = sheetEngine(t)

  const events = engine.act({ type: 'set_field', who: 'c1', field: 'notes', value: 'Owes the miller.' })

  assert.equal(wren(engine).notes, 'Owes the miller.')
  assert.deepEqual(events.map((e) => e.type), ['field_edited'])
  assert.deepEqual([events[0]!.old, events[0]!.new], ['', 'Owes the miller.'])
  assert.ok(readFileSync(characterNote(engine.paths, 'Wren'), 'utf8').includes('Notes: Owes the miller.'))
})

test('a correction shows a player edit card with the old and the new value and no reason', (t) => {
  const engine = sheetEngine(t)

  const [card, ...rest] = engine.act({ type: 'set_field', who: 'c1', field: 'level', value: 2 })

  assert.equal(rest.length, 0)
  assert.equal(wren(engine).level, 2)
  assert.equal(card!.type, 'mechanics')
  assert.equal(card!.outcome_label, 'Player edit')
  assert.deepEqual(card!.cite, { rule: 'toolkit.set_field', book: 'Solo RPG Toolkit', section: 'Player edit', pages: null })
  assert.deepEqual([card!.field, card!.old, card!.new], ['level', 1, 2])
  assert.ok(!('reason' in card!))
  assert.equal(card!.text, 'Player edit. Wren: Level 1 → 2')
})

test('a correction of a group part shows the part and keeps the other parts', (t) => {
  const engine = sheetEngine(t, [{ ...WREN, scores: { STR: 9, WIT: 12 } }])

  const card = one(engine.act({ type: 'set_field', who: 'c1', field: 'scores', part: 'STR', value: 11 }))

  assert.deepEqual(wren(engine).scores, { STR: 11, WIT: 12 })
  assert.equal(card.text, 'Player edit. Wren: Scores Strength 9 → 11')
})

test('the engine refuses an edit of a derived field and changes nothing', (t) => {
  const engine = sheetEngine(t)

  assert.throws(() => engine.act({ type: 'set_field', who: 'c1', field: 'speed', value: 40 }), refused(DerivedFieldError, 'Speed'))

  assert.equal(wren(engine).speed, 30)
})

test('the engine refuses an edit of a derived track maximum', (t) => {
  const engine = sheetEngine(t)

  assert.throws(
    () => engine.act({ type: 'set_field', who: 'c1', field: 'luck', part: 'max', value: 9 }),
    refused(DerivedFieldError, 'Luck'),
  )
})

test('a track value edit keeps the maximum', (t) => {
  const engine = sheetEngine(t)

  const card = one(engine.act({ type: 'set_field', who: 'c1', field: 'grit', part: 'value', value: -1 }))

  assert.deepEqual(wren(engine).grit, { value: -1, max: 5 })
  assert.equal(card.text, 'Player edit. Wren: Grit 3/5 → -1/5')
})

test('the engine refuses a track value below the spec minimum', (t) => {
  const engine = sheetEngine(t)

  assert.throws(
    () => engine.act({ type: 'set_field', who: 'c1', field: 'grit', part: 'value', value: -3 }),
    refused(IllegalActionError, 'at least -2'),
  )

  assert.deepEqual(wren(engine).grit, { value: 3, max: 5 })
})

test('a player track value above the maximum raises the maximum', (t) => {
  const engine = sheetEngine(t)

  const card = one(engine.act({ type: 'set_field', who: 'c1', field: 'grit', part: 'value', value: 26 }))

  assert.deepEqual(wren(engine).grit, { value: 26, max: 26 })
  assert.equal(card.text, 'Player edit. Wren: Grit 3/5 → 26/26')
})

test('the engine refuses a referee track value above the maximum', (t) => {
  const engine = sheetEngine(t)

  assert.throws(
    () => engine.act({ type: 'set_field', who: 'c1', field: 'grit', part: 'value', value: 6 }, REFEREE),
    refused(IllegalActionError, 'at most 5'),
  )

  assert.deepEqual(wren(engine).grit, { value: 3, max: 5 })
})

test('the engine refuses a player value above a derived track maximum', (t) => {
  const engine = sheetEngine(t)

  assert.throws(
    () => engine.act({ type: 'set_field', who: 'c1', field: 'luck', part: 'value', value: 9 }),
    refused(IllegalActionError, 'at most 4'),
  )
})

test('a lower track maximum brings the value down with it', (t) => {
  const engine = sheetEngine(t)

  const card = one(engine.act({ type: 'set_field', who: 'c1', field: 'grit', part: 'max', value: 2 }))

  assert.deepEqual(wren(engine).grit, { value: 2, max: 2 })
  assert.equal(card.text, 'Player edit. Wren: Grit 3/5 → 2/2')
})

test('the engine refuses a track maximum below the minimum', (t) => {
  const engine = sheetEngine(t)

  assert.throws(
    () => engine.act({ type: 'set_field', who: 'c1', field: 'grit', part: 'max', value: -3 }),
    refused(IllegalActionError, 'at least -2'),
  )
})

test('the engine refuses a player edit of anything outside the party with each member and id', (t) => {
  const engine = sheetEngine(t)

  assert.throws(
    () => engine.act({ type: 'set_field', who: 'goblin m1', field: 'level', value: 3 }, 'player'),
    refused(IllegalActionError, "no party member has the id 'goblin m1'; name a member by id: c1 (Wren)"),
  )
})

test('the engine refuses a set_field that names a member by name', (t) => {
  const engine = sheetEngine(t)

  for (const actor of ['player', REFEREE] as const) {
    assert.throws(
      () => engine.act({ type: 'set_field', who: 'Wren', field: 'level', value: 3 }, actor),
      refused(IllegalActionError, "'Wren' is a name, not an id; name a member by id: c1 (Wren)"),
    )
  }
  assert.equal(wren(engine).level, 1)
})

const BAD_VALUES: [string, unknown, string][] = [
  ['level', 'two', 'whole number'],
  ['calling', 'Bard', 'one of Scout, Sage'],
  ['brave', 'yes', 'yes or no'],
  ['notes', 7, 'is text'],
  ['scores', 12, 'no part None'],
  ['level', null, 'whole number'],
]

for (const [field, value, problem] of BAD_VALUES) {
  test(`the engine refuses a value that does not fit the field type [${field}-${String(value)}-${problem}]`, (t) => {
    const engine = sheetEngine(t)

    assert.throws(() => engine.act({ type: 'set_field', who: 'c1', field, value }), refused(IllegalActionError, problem))
  })
}

test('a free boolean and a choice correction save', (t) => {
  const engine = sheetEngine(t)

  engine.act({ type: 'set_field', who: 'c1', field: 'brave', value: true })
  const card = one(engine.act({ type: 'set_field', who: 'c1', field: 'calling', value: 'Sage' }))

  assert.deepEqual([wren(engine).brave, wren(engine).calling], [true, 'Sage'])
  assert.equal(card.text, 'Player edit. Wren: Calling Scout → Sage')
})

test('a new name moves the character note and its index link', (t) => {
  const engine = sheetEngine(t)
  const oldNote = characterNote(engine.paths, 'Wren')
  writeFileSync(oldNote, readFileSync(oldNote, 'utf8') + '\nWren fears deep water.\n')

  const events = engine.act({ type: 'set_field', who: 'c1', field: 'name', value: ' Wren Ashby ' })

  assert.equal(events.length, 2)
  const [event] = events
  assert.deepEqual([event!.type, event!.new], ['field_edited', 'Wren Ashby'])
  assert.equal(wren(engine).name, 'Wren Ashby')
  assert.ok(!existsSync(oldNote))
  assert.ok(readFileSync(characterNote(engine.paths, 'Wren Ashby'), 'utf8').includes('Wren fears deep water.'))
  const index = readFileSync(join(engine.paths.vault, 'Characters', '_index.md'), 'utf8')
  assert.ok(index.includes('[[Wren Ashby]]') && !index.includes('[[Wren]]'), index)
})

const BAD_NAMES: [string, string][] = [['  ', 'needs a name'], ['Odo', 'already has a member named Odo']]

for (const [value, problem] of BAD_NAMES) {
  test(`the engine refuses an empty name or the name of another member [${value}-${problem}]`, (t) => {
    const engine = sheetEngine(t, [{ ...WREN }, { ...WREN, name: 'Odo' }])

    assert.throws(() => engine.act({ type: 'set_field', who: 'c1', field: 'name', value }), refused(IllegalActionError, problem))
  })
}

test('the next digest has one line for each edit', (t) => {
  const engine = sheetEngine(t)
  engine.moveCursor()

  engine.act({ type: 'set_field', who: 'c1', field: 'notes', value: 'Owes the miller.' })
  engine.act({ type: 'set_field', who: 'c1', field: 'grit', part: 'value', value: 1 })

  assert.deepEqual(engine.unseenDigest().referee!.split('\n').slice(1), [
    '- Wren: Notes is now Owes the miller.',
    '- Player edit. Wren: Grit 3/5 → 1/5',
  ])
})

test('a whole number of 1e21 or more is refused as Python reads it as a float', (t) => {
  const engine = sheetEngine(t)

  assert.throws(
    () => engine.act({ type: 'set_field', who: 'c1', field: 'level', value: 1e21 }),
    refused(IllegalActionError, 'Level is a whole number, got 1e+21'),
  )
  assert.equal(wren(engine).level, 1)
})
