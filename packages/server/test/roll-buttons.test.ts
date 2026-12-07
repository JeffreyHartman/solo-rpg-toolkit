/**
 * Tests for roll buttons and the procedure menu: a field spec names a procedure, and the player starts it (ADR 0009).
 * Ported from `tests/test_harness_roll_buttons.py`. The tests on the OSE ruleset come with #155. The check from a roll
 * button runs the ability check of the OSE stand-in.
 */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { PluginError } from '../src/errors.ts'
import type { FieldSpecData } from '../src/fields.ts'
import { builtinPlugins } from '../src/plugins/index.ts'
import { pyDict, type PyDict, type PyValue } from '../src/python.ts'
import { buildRegistry, PLAYER, REFEREE, Registry, type Actor, type Plugin, type PluginFactory } from '../src/registry.ts'
import { bareEngine, lairEngine, testPlugin } from './fixtures.ts'
import { oseEngine } from './ose-stand-in.ts'

const RULESET = testPlugin('rules', 'ruleset')

const SCORES: FieldSpecData = {
  type: 'group', label: 'Scores', edit: 'correction', parts: pyDict([['STR', 'Strength'], ['WIT', 'Wit']]),
  roll: pyDict([['procedure', 'test'], ['member', 'who'], ['part', 'score']]),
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
  assert.deepEqual(field!.asJson().roll, { procedure: 'test', member: 'who', part: 'score' })
})

const MALFORMED: [string, FieldSpecData][] = [
  ['no procedure', withRoll(SCORES, { member: 'who', part: 'score' })],
  ['group with no part input', withRoll(SCORES, { procedure: 'test', member: 'who' })],
  ['unknown key', withRoll(SCORES, { procedure: 'test', part: 'score', dice: 'd6' })],
  ['part on a field that is not a group', { type: 'integer', label: 'Luck', edit: 'free', roll: { procedure: 'test', part: 'score' } }],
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
    registry.addProcedure('test', () => [], 'auto', {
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
  [{ procedure: 'test', member: 'whom', part: 'score' }, "no input 'whom'"],
  [{ procedure: 'test', member: 'who', part: 'wits' }, "no input 'wits'"],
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

  assert.equal((registry.memberFields[0]!.asJson().roll as PyDict<PyValue>).procedure, 'test')
})

test('the menu lists each procedure the player can start and none only the referee starts', (t) => {
  const menu = lairEngine(t).procedureMenu()

  assert.deepEqual(menu.map((p) => p.name), ['hide', 'wait', 'sneak', 'peek'])
})

/** The OSE ability check of the Python test, on a ruleset of the test with the same inputs. */
function checkEngine(t: TestContext) {
  return bareEngine(t, {}, (registry) => {
    registry.addProcedure('ability_check', () => [], 'auto', {
      label: 'Ability check',
      target: true,
      inputs: pyDict([
        ['member', { type: 'string', label: 'Character' }],
        ['ability', { type: 'string', label: 'Ability', choices: ['STR', 'INT', 'WIS', 'DEX', 'CON', 'CHA'] }],
        ['modifier', { type: 'integer', label: 'Modifier added to the d20', default: 0 }],
      ]),
    })
    registry.addProcedure('initiative', () => [], 'auto', { label: 'Initiative', starters: [REFEREE] })
  })
}

test('the menu gives each input with its label choices and default', (t) => {
  const menu = Object.fromEntries(checkEngine(t).procedureMenu().map((p) => [p.name, p]))

  const check = menu.ability_check!
  assert.deepEqual([check.label, check.target], ['Ability check', true])
  assert.deepEqual(check.inputs, [
    { name: 'member', type: 'string', label: 'Character', required: true },
    { name: 'ability', type: 'string', label: 'Ability', choices: ['STR', 'INT', 'WIS', 'DEX', 'CON', 'CHA'], required: true },
    { name: 'modifier', type: 'integer', label: 'Modifier added to the d20', default: 0, required: false },
  ])
  assert.ok(!('initiative' in menu))
})

test('the fake test ruleset names its roll on its track', () => {
  const fields = Object.fromEntries(buildRegistry(['fake'], builtinPlugins()).memberFields.map((f) => [f.key, f.asJson()]))

  assert.deepEqual(fields.grit!.roll, { procedure: 'push', member: 'member' })
})

test('a check the player starts from a roll button shows its card raises no wake and takes one digest line', (t) => {
  const engine = oseEngine(t, [9], { party: [{ name: 'Brannoc', abilities: { STR: 14 } }] })
  engine.moveCursor()

  const events = engine.act({ type: 'procedure', name: 'ability_check', inputs: { member: 'Brannoc', ability: 'STR' } }, PLAYER)

  assert.deepEqual(events.map((e) => [e.type, e.outcome]), [['mechanics', 'success']])
  assert.deepEqual(engine.unseenDigest().referee!.split('\n').slice(1), ['- Brannoc checks STR: rolled 9, needs 14 or less. Success.'])
})
