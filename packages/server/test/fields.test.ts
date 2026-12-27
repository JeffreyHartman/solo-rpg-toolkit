/**
 * Tests for `parseFields` through the `Registry` field methods, `FieldSpec.asJson` and `Engine.fieldSpecs`, ported
 * from `tests/test_harness_fields.py`.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PluginError } from '../src/errors.ts'
import type { FieldSpecData } from '../src/fields.ts'
import { pyDict, type PyDict, type PyValue } from '../src/python.ts'
import { buildRegistry, Registry } from '../src/registry.ts'
import { bareEngine, testPlugin, BUILTIN_PLUGINS } from './fixtures.ts'

const ruleset = testPlugin('rules', 'ruleset')
const oracle = testPlugin('oracle', 'module')

function specs<T = FieldSpecData>(entries: Record<string, T>): PyDict<T> {
  return pyDict(Object.entries(entries))
}

const HP: FieldSpecData = { type: 'track', label: 'Hit points', edit: 'correction', min: 0, card: true }

const refused = (problem: string) => (e: unknown) => e instanceof PluginError && e.message.includes(problem)

test('a ruleset registers member fields in order with their edit kinds', () => {
  const registry = new Registry()

  registry.addMemberFields(ruleset, specs({
    name: { type: 'string', label: 'Name', edit: 'correction' },
    hp: HP,
    luck: { type: 'integer', label: 'Luck', edit: 'derived' },
  }))

  assert.deepEqual(registry.memberFields.map((f) => [f.key, f.type, f.edit, f.card]), [
    ['name', 'string', 'correction', false],
    ['hp', 'track', 'correction', true],
    ['luck', 'integer', 'derived', false],
  ])
})

test('a field spec with no edit kind is refused', () => {
  assert.throws(() => new Registry().addMemberFields(ruleset, specs({ hp: { type: 'integer', label: 'Hit points' } })), refused('edit kind'))
})

const MALFORMED: [string, Record<string, PyValue>, string][] = [
  ['unknown edit kind', { type: 'integer', label: 'Luck', edit: 'sometimes' }, "edit kind 'sometimes'"],
  ['unknown type', { type: 'number', label: 'Luck', edit: 'free' }, "type 'number'"],
  ['choice with no choices', { type: 'choice', label: 'Class', edit: 'free' }, 'needs choices'],
  ['group with no parts', { type: 'group', label: 'Abilities', edit: 'free' }, 'needs parts'],
  ['track with no minimum', { type: 'track', label: 'Hit points', edit: 'free' }, 'needs an integer min'],
  ['unknown key', { type: 'integer', label: 'Luck', edit: 'free', colour: 'red' }, 'unknown keys colour'],
  ['no label', { type: 'integer', edit: 'free' }, 'needs a label'],
  ['list with no row key', { type: 'list', label: 'Pack', edit: 'free', fields: specs({ name: { type: 'string', label: 'Item' } }) }, 'needs a row_key'],
  ['row key not a sub-field', {
    type: 'list', label: 'Pack', edit: 'free', row_key: 'id', fields: specs({ name: { type: 'string', label: 'Item' } }),
  }, 'needs a row_key'],
  ['list with no sub-fields', { type: 'list', label: 'Pack', edit: 'free', row_key: 'name' }, 'needs fields'],
  ['group in a row', {
    type: 'list', label: 'Pack', edit: 'free', row_key: 'name', fields: specs({
      name: { type: 'string', label: 'Item' }, stats: { type: 'group', label: 'Stats', parts: specs({ A: 'A' }) },
    }),
  }, "sub-field 'stats': unknown keys parts"],
  ['list in a row', {
    type: 'list', label: 'Pack', edit: 'free', row_key: 'name', fields: specs({
      name: { type: 'string', label: 'Item' }, bag: { type: 'list', label: 'Bag' },
    }),
  }, "sub-field 'bag': type 'list'"],
  ['edit kind on a sub-field', {
    type: 'list', label: 'Pack', edit: 'free', row_key: 'name', fields: specs({ name: { type: 'string', label: 'Item', edit: 'free' } }),
  }, "sub-field 'name': unknown keys edit"],
  ['track as the row key', {
    type: 'list', label: 'Pack', edit: 'free', row_key: 'wear', fields: specs({ wear: { type: 'track', label: 'Wear', min: 0 } }),
  }, "row key 'wear' must be a string or an integer"],
]

for (const [id, spec, problem] of MALFORMED) {
  test(`a malformed field spec is refused [${id}]`, () => {
    assert.throws(() => new Registry().addMemberFields(ruleset, specs({ luck: spec })), refused(problem))
  })
}

test('only the ruleset defines member and party fields', () => {
  const registry = new Registry()

  assert.throws(() => registry.addMemberFields(oracle, specs({ hp: HP })), refused('ruleset'))
  assert.throws(() => registry.addPartyFields(oracle, specs({ hp: HP })), refused('ruleset'))
})

test('member fields are registered once', () => {
  const registry = new Registry()
  registry.addMemberFields(ruleset, specs({ hp: HP }))

  assert.throws(() => registry.addMemberFields(ruleset, specs({ hp: HP })), refused('already registered'))
})

test('any plugin defines campaign fields under its own name', () => {
  const registry = new Registry()

  registry.addCampaignFields(oracle, specs({ chaos: { type: 'track', label: 'Chaos factor', edit: 'free', min: 1 } }))

  assert.equal(registry.campaignFields.length, 1)
  const [chaos] = registry.campaignFields
  assert.deepEqual([chaos!.plugin, chaos!.key, chaos!.type], ['oracle', 'chaos', 'track'])
})

test('a field spec reads as json with only the keys of its type', () => {
  const registry = new Registry()
  registry.addMemberFields(ruleset, specs({
    hp: HP,
    class: { type: 'choice', label: 'Class', edit: 'correction', choices: ['Knight', 'Sage'] },
    scores: { type: 'group', label: 'Scores', edit: 'correction', parts: specs({ STR: 'Strength', WIT: 'Wit' }) },
    skills: { type: 'group', label: 'Skills', edit: 'derived', stacked: true, parts: specs({ climb: 'Climb' }) },
  }))

  assert.deepEqual(registry.memberFields.map((f) => f.asJson()), [
    { key: 'hp', type: 'track', label: 'Hit points', edit: 'correction', card: true, min: 0, max_derived: false },
    { key: 'class', type: 'choice', label: 'Class', edit: 'correction', card: false, choices: ['Knight', 'Sage'] },
    {
      key: 'scores', type: 'group', label: 'Scores', edit: 'correction', card: false,
      parts: [{ key: 'STR', label: 'Strength' }, { key: 'WIT', label: 'Wit' }],
    },
    { key: 'skills', type: 'group', label: 'Skills', edit: 'derived', card: false, parts: [{ key: 'climb', label: 'Climb' }], stacked: true },
  ])
})

test('the ose ruleset describes the character sheet with hit points as a track', () => {
  const fields = new Map(buildRegistry(['ose'], BUILTIN_PLUGINS).memberFields.map((f) => [f.key, f]))

  for (const key of ['name', 'class', 'level', 'abilities', 'saves', 'ac', 'hp']) assert.ok(fields.has(key), key)
  assert.ok(!fields.has('max_hp'))
  assert.deepEqual([fields.get('hp')!.type, fields.get('hp')!.min], ['track', 0])
  assert.deepEqual(fields.get('abilities')!.parts.map(([k]) => k), ['STR', 'INT', 'WIS', 'DEX', 'CON', 'CHA'])
  assert.deepEqual([...fields.values()].filter((f) => f.card).map((f) => f.key).sort(), ['abilities', 'ac', 'class', 'hp', 'level'])
})

test('the fake test ruleset has one track on its character card and one list', () => {
  const fields = buildRegistry(['fake'], BUILTIN_PLUGINS).memberFields

  assert.deepEqual(fields.map((f) => f.asJson()), [
    { key: 'name', type: 'string', label: 'Name', edit: 'free', card: false },
    {
      key: 'grit', type: 'track', label: 'Grit', edit: 'correction', card: true, min: 0, max_derived: false,
      roll: { procedure: 'fake.push', member: 'member' },
    },
    {
      key: 'pack', type: 'list', label: 'Pack', edit: 'correction', card: false, row_key: 'name',
      fields: [
        { key: 'name', type: 'string', label: 'Item', edit: 'correction', card: false },
        { key: 'count', type: 'integer', label: 'Count', edit: 'correction', card: false },
        { key: 'wear', type: 'track', label: 'Wear', edit: 'correction', card: false, min: 0, max_derived: false },
      ],
    },
  ])
})

test('the engine lists the field specs as json by owner', (t) => {
  const engine = bareEngine(t, { plugins: ['fake'], party: [] })

  const fields = engine.fieldSpecs()

  assert.deepEqual(fields.member.map((f) => f.key), ['name', 'grit', 'pack', 'items'])
  // The engine's items: the fake ruleset names no coins.
  assert.deepEqual(fields.party.map((f) => f.key), ['items'])
  assert.deepEqual(fields.campaign, [])
  assert.deepEqual(fields.combat, [])
})

test('the ruleset adds combat columns as list sub fields that are derived', () => {
  const registry = new Registry()
  registry.addCombatFields(ruleset, specs({
    hp: { type: 'track', label: 'HP', min: 0 },
    status: { type: 'choice', label: 'Status', choices: ['up', 'down'] },
  }))

  assert.deepEqual(registry.combatFields.map((f) => [f.key, f.type, f.edit]), [['hp', 'track', 'derived'], ['status', 'choice', 'derived']])
})

const BAD_COLUMNS: [string, Record<string, Record<string, PyValue>>, string][] = [
  ["specs0-column of the engine's combat frame", { out: { type: 'boolean', label: 'Out' } }, "column of the engine's combat frame"],
  ["specs1-sub-field 'hp': unknown keys edit", { hp: { type: 'track', label: 'HP', min: 0, edit: 'free' } }, "sub-field 'hp': unknown keys edit"],
  ["specs2-sub-field 'gear': type 'list'", { gear: { type: 'list', label: 'Gear' } }, "sub-field 'gear': type 'list'"],
]

for (const [id, columns, problem] of BAD_COLUMNS) {
  test(`a combat column that reuses a frame key or is not a row field is refused [${id}]`, () => {
    assert.throws(() => new Registry().addCombatFields(ruleset, specs(columns)), refused(problem))
  })
}

test('only the ruleset adds combat columns', () => {
  assert.throws(() => new Registry().addCombatFields(oracle, specs({ hp: { type: 'integer', label: 'HP' } })), refused('ruleset'))
})

for (const ruleset of ['ose', 'fake']) {
  test(`a member name is a free field [${ruleset}]`, () => {
    const fields = buildRegistry([ruleset], BUILTIN_PLUGINS).memberFields

    assert.equal(fields.find((f) => f.key === 'name')!.edit, 'free')
  })
}
