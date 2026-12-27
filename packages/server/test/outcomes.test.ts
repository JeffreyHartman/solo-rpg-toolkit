/**
 * Tests for `parseOutcomes` and `checkCards` through `Registry.addOutcomes` and `Engine.act`, ported from
 * `tests/test_harness_outcomes.py`.
 */
import type { InputSpec } from '@solo-rpg/shared/protocol'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { PluginError } from '../src/errors.ts'
import type { OutcomeSpec } from '../src/outcomes.ts'
import { pyDict, type PyDict, type PyValue } from '../src/python.ts'
import { PLAYER, Registry, type CommandHandler } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { Event } from '../src/state.ts'
import { bareEngine, makeCampaign, reopen, tempFolder, testPlugin, testRules, oseEngine, one } from './fixtures.ts'

const WREN = { name: 'Wren', grit: { value: 3, max: 5 } }

function fakeEngine(t: TestContext, dice: number[]): Engine {
  return bareEngine(t, { plugins: ['fake'], party: [WREN], dice: new ScriptedDice(dice) })
}

const push = { type: 'procedure', name: 'fake.push', inputs: { member: 'c1' } }

const ROLLS: [number, string, string, string][] = [[6, 'strong', 'Strong hit', 'good'], [3, 'weak', 'Weak hit', 'mixed'], [1, 'miss', 'Miss', 'bad']]

for (const [roll, outcome, label, tone] of ROLLS) {
  test(`the fake ruleset roll gets each of its three outcomes [${roll}-${outcome}-${label}-${tone}]`, (t) => {
    const engine = fakeEngine(t, [roll])

    const events = engine.act(push)

    assert.equal(events.length, 1)
    const card = events[0]!
    assert.equal(card.type, 'mechanics')
    assert.deepEqual([card.outcome, card.outcome_label, card.tone], [outcome, label, tone])
    assert.deepEqual(card.rolls, [roll])
    assert.ok(!('result' in card))
  })
}

test('the fake ruleset card names the range of each outcome', (t) => {
  const engine = fakeEngine(t, [4])

  const card = one(engine.act(push))

  assert.deepEqual(card.ranges, [
    { outcome: 'strong', label: 'Strong hit', min: 5, max: 6 },
    { outcome: 'weak', label: 'Weak hit', min: 3, max: 4 },
    { outcome: 'miss', label: 'Miss', min: 1, max: 2 },
  ])
})

const OPTIONAL: InputSpec = { type: 'string', label: 'Test input', default: '' }

/** The `toss` card takes its procedure, outcome, tone and result from the command. */
const tossCard: CommandHandler = (_state, command) => {
  const inputs = command.inputs as PyDict<PyValue>
  const card: Event = { type: 'mechanics', procedure: inputs.as || 'loose.toss', dice: 'd2', rolls: [1], total: 1, text: 'Tossed.' }
  for (const key of ['outcome', 'tone', 'result']) {
    if (inputs[key]) card[key] = inputs[key]
  }
  return [card]
}

/** A generator whose `toss` card takes its procedure, outcome, tone and result from the command. */
const loose = () => testPlugin('loose', 'module', (registry) => {
  registry.addProcedure('loose.toss', tossCard, 'auto', {
    label: 'Toss',
    inputs: pyDict([['as', OPTIONAL], ['outcome', OPTIONAL], ['tone', OPTIONAL], ['result', OPTIONAL]]),
    outcomes: [{ id: 'heads', label: 'Heads', tone: 'good' }, { id: 'tails', label: 'Tails', tone: 'bad' }],
    rule: 'loose.rule',
  })
  registry.addOutcomes('loose.splash', [{ id: 'wet', label: 'Wet', tone: 'bad' }], 'loose.rule')
  registry.addRules(testRules('loose'))
})

function looseEngine(t: TestContext): Engine {
  return reopen(makeCampaign(join(tempFolder(t), 'loose'), { plugins: ['ose', 'loose'] }), new ScriptedDice([]), { loose })
}

function toss(t: TestContext, inputs: Record<string, string>): Event[] {
  return looseEngine(t).act({ type: 'procedure', name: 'loose.toss', inputs })
}

test('a card with no tone gets the default tone of its outcome', (t) => {
  const card = one(toss(t, { outcome: 'tails' }))

  assert.deepEqual([card.outcome, card.outcome_label, card.tone], ['tails', 'Tails', 'bad'])
})

test('a card can give its own tone for this roll', (t) => {
  const card = one(toss(t, { outcome: 'heads', tone: 'bad' }))

  assert.equal(card.tone, 'bad')
})

test('a card can name outcomes registered for a step that is not a procedure', (t) => {
  const card = one(toss(t, { as: 'loose.splash', outcome: 'wet' }))

  assert.deepEqual([card.procedure, card.outcome_label, card.tone], ['loose.splash', 'Wet', 'bad'])
})

const BAD_CARDS: [string, Record<string, string>, string][] = [
  ["inputs0-outcome 'edge'", { outcome: 'edge' }, "outcome 'edge'"],
  ['inputs1-no outcome', {}, 'no outcome'],
  ["inputs2-tone 'great'", { outcome: 'heads', tone: 'great' }, "tone 'great'"],
  ['inputs3-free result', { outcome: 'heads', result: 'Heads up' }, 'free result'],
  ['inputs4-registers no outcomes', { as: 'nowhere', outcome: 'heads' }, 'registers no outcomes'],
]

for (const [id, inputs, message] of BAD_CARDS) {
  test(`the engine refuses a card with an outcome its procedure did not register [${id}]`, (t) => {
    const engine = looseEngine(t)
    const before = engine.state()

    assert.throws(
      () => engine.act({ type: 'procedure', name: 'loose.toss', inputs }),
      (e) => e instanceof PluginError && e.message.includes(message),
    )

    assert.deepEqual(engine.state(), before)
  })
}

test('the raw log line of a card names its outcome', (t) => {
  const engine = fakeEngine(t, [4])

  engine.act(push)

  const log = readFileSync(engine.paths.rawLog(1), 'utf8')
  assert.ok(log.includes('- Wren pushes on: rolled 4. Weak hit.\n'), log)
})

for (const [change, tone] of [['-1', 'bad'], ['+1', 'good']]) {
  test(`a hit point edit of a member is bad as a loss and good as a gain [${change}-${tone}]`, (t) => {
    const engine = oseEngine(t, [], { party: [{ name: 'Brannoc', hp: { value: 3, max: 6 } }] })

    const [card] = engine.act({ type: 'edit', who: 'c1', change: 'hp', value: change, reason: 'A fall.' })

    assert.deepEqual([card!.outcome, card!.outcome_label, card!.tone], ['edit', 'Referee edit', tone])
  })
}

const BAD_LISTS: [string, OutcomeSpec[], string][] = [
  ['outcomes0-no outcomes', [], 'no outcomes'],
  ["outcomes1-tone 'neutral'", [{ id: 'x', label: 'X', tone: 'neutral' }], "tone 'neutral'"],
  ['outcomes2-twice', [{ id: 'x', label: 'X', tone: 'good' }, { id: 'x', label: 'Y', tone: 'bad' }], 'twice'],
  ['outcomes3-needs an id and a label', [{ id: 'x', tone: 'good' }], 'needs an id and a label'],
]

for (const [id, outcomes, message] of BAD_LISTS) {
  test(`the registry refuses a bad outcome list [${id}]`, () => {
    assert.throws(() => new Registry().addOutcomes('roll', outcomes), (e) => e instanceof PluginError && e.message.includes(message))
  })
}

test('a card names a procedure or an outcome such as constructor only when it registered one', (t) => {
  const cards: Event[] = [
    { type: 'mechanics', procedure: 'constructor', outcome: 'a', text: 'x' },
    { type: 'mechanics', procedure: 'bare.push', outcome: 'constructor', text: 'x' },
  ]
  const engine = bareEngine(t, {}, (registry) => {
    registry.addRules(testRules('bare'))
    registry.addOutcomes('bare.push', [{ id: 'a', label: 'A', tone: 'good' }, { id: 'b', label: 'B', tone: 'bad' }], 'bare.rule')
    registry.addCommand('bare.card', (_state, command) => [cards[command.n as number]!], [PLAYER])
  })

  assert.throws(() => engine.act({ type: 'bare.card', n: 0 }), new PluginError("'constructor' registers no outcomes, so its card cannot name one"))
  assert.throws(() => engine.act({ type: 'bare.card', n: 1 }), new PluginError("'bare.push' did not register outcome 'constructor' (known: a, b)"))
})
