/**
 * Tests for roll buttons and the procedure menu: a field spec names a procedure, and the player starts it (ADR 0009).
 * Ported from `tests/test_harness_roll_buttons.py`.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PluginError } from '../src/errors.ts'
import type { FieldSpecData } from '../src/fields.ts'
import { pyDict, type PyDict, type PyValue } from '../src/python.ts'
import { buildRegistry, PLAYER, REFEREE, Registry, type Actor, type Plugin, type PluginFactory } from '../src/registry.ts'
import { lairEngine, testPlugin, oseEngine, BUILTIN_PLUGINS } from './fixtures.ts'

const RULESET = testPlugin('rules', 'ruleset')

const SCORES: FieldSpecData = {
  type: 'group', label: 'Scores', edit: 'correction', parts: pyDict([['STR', 'Strength'], ['WIT', 'Wit']]),
  roll: pyDict([['procedure', 'rules.test'], ['member', 'who'], ['part', 'score']]),
}

function withRoll(spec: FieldSpecData, roll: PyValue): FieldSpecData {
  return { ...spec, roll }
}

function scores(spec: FieldSpecData): PyDict<FieldSpecData> {
  return pyDict([['scores', spec]])
}

test('a field spec names its roll and reads it as json', () => {
  const registry = new Registry()

  registry.addMemberFields(RULESET, scores(SCORES))

  const [field] = registry.memberFields
  assert.deepEqual(field!.asJson().roll, { procedure: 'rules.test', member: 'who', part: 'score' })
})

const MALFORMED: [string, FieldSpecData][] = [
  ['no procedure', withRoll(SCORES, { member: 'who', part: 'score' })],
  ['group with no part input', withRoll(SCORES, { procedure: 'rules.test', member: 'who' })],
  ['unknown key', withRoll(SCORES, { procedure: 'rules.test', part: 'score', dice: 'd6' })],
  ['part on a field that is not a group', { type: 'integer', label: 'Luck', edit: 'free', roll: { procedure: 'rules.test', part: 'score' } }],
]

for (const [id, spec] of MALFORMED) {
  test(`a malformed roll is refused [${id}]`, () => {
    assert.throws(() => new Registry().addMemberFields(RULESET, scores(spec)), (e) => e instanceof PluginError && e.message.includes('roll'))
  })
}

function plugin(
  fields: PyDict<FieldSpecData>, starters: readonly Actor[] = [PLAYER, REFEREE], choices: string[] = ['STR', 'WIT'],
): Record<string, PluginFactory> {
  const register = (registry: Registry, self: Plugin) => {
    registry.addMemberFields(self, fields)
    registry.addProcedure('rules.test', () => [], 'auto', {
      label: 'Test',
      starters,
      inputs: pyDict([
        ['who', { type: 'string', label: 'Character' }],
        ['score', { type: 'string', label: 'Score', choices }],
      ]),
    })
  }
  return { rules: () => testPlugin('rules', 'ruleset', register) }
}

const BAD_ROLLS: [PyValue, string][] = [
  [{ procedure: 'nothing', member: 'who', part: 'score' }, 'no procedure'],
  [{ procedure: 'rules.test', member: 'whom', part: 'score' }, "no input 'whom'"],
  [{ procedure: 'rules.test', member: 'who', part: 'wits' }, "no input 'wits'"],
]

for (const [roll, problem] of BAD_ROLLS) {
  test(`a roll must name a registered procedure and its inputs [${problem}]`, () => {
    assert.throws(
      () => buildRegistry(['rules'], plugin(scores(withRoll(SCORES, roll)))),
      (e) => e instanceof PluginError && e.message.includes(problem),
    )
  })
}

test('a roll must name a procedure the player can start', () => {
  assert.throws(
    () => buildRegistry(['rules'], plugin(scores(SCORES), [REFEREE])),
    (e) => e instanceof PluginError && e.message.includes('player'),
  )
})

test('each part of a rolled group must be a choice of its input', () => {
  assert.throws(
    () => buildRegistry(['rules'], plugin(scores(SCORES), [PLAYER, REFEREE], ['STR'])),
    (e) => e instanceof PluginError && e.message.includes('WIT'),
  )
})

test('a valid roll builds', () => {
  const registry = buildRegistry(['rules'], plugin(scores(SCORES)))

  assert.equal((registry.memberFields[0]!.asJson().roll as PyDict<PyValue>).procedure, 'rules.test')
})

test('the menu lists each procedure the player can start and none only the referee starts', (t) => {
  const menu = lairEngine(t).procedureMenu()

  assert.deepEqual(menu.map((p) => p.name), ['lair.hide', 'lair.wait', 'lair.sneak', 'lair.peek'])
})

test('the menu gives each input with its label choices and default', (t) => {
  const menu = Object.fromEntries(oseEngine(t).procedureMenu().map((p) => [p.name, p]))

  const check = menu['ose.ability_check']!
  assert.deepEqual([check.label, check.target], ['Ability check', true])
  assert.deepEqual(check.inputs, [
    { name: 'member', type: 'member', label: 'Character', required: true },
    { name: 'ability', type: 'string', label: 'Ability', choices: ['STR', 'INT', 'WIS', 'DEX', 'CON', 'CHA'], required: true },
    { name: 'modifier', type: 'integer', label: 'Modifier added to the d20', default: 0, required: false },
  ])
  assert.ok(!('ose.initiative' in menu))
})

test('ose names the ability check and the saving throw in its field specs', () => {
  const fields = Object.fromEntries(buildRegistry(['ose'], BUILTIN_PLUGINS).memberFields.map((f) => [f.key, f.asJson()]))

  assert.deepEqual(fields.abilities!.roll, { procedure: 'ose.ability_check', member: 'member', part: 'ability' })
  assert.deepEqual(fields.saves!.roll, { procedure: 'ose.saving_throw', member: 'member', part: 'save' })
})

test('the fake test ruleset names its roll on its track', () => {
  const fields = Object.fromEntries(buildRegistry(['fake'], BUILTIN_PLUGINS).memberFields.map((f) => [f.key, f.asJson()]))

  assert.deepEqual(fields.grit!.roll, { procedure: 'fake.push', member: 'member' })
})

test('a check the player starts from a roll button shows its card raises no wake and takes one digest line', (t) => {
  const engine = oseEngine(t, [9], { party: [{ name: 'Brannoc', abilities: { STR: 14 } }] })
  engine.moveCursor()

  const events = engine.act({ type: 'procedure', name: 'ose.ability_check', inputs: { member: 'c1', ability: 'STR' } }, PLAYER)

  assert.deepEqual(events.map((e) => [e.type, e.outcome]), [['mechanics', 'success']])
  assert.deepEqual(engine.unseenDigest().referee!.split('\n').slice(1), ['- Brannoc checks STR: rolled 9, needs 14 or less. Success.'])
})
