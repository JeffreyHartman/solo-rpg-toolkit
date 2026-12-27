/**
 * Tests for proposals, target numbers and confirm levels through `Engine.act`. Ported from
 * `tests/test_harness_proposals.py`, with the OSE ruleset. The checks of `_as_int` run against
 * the values that the Python harness computed (`test/data/referee-values.json`).
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { HarnessError, IllegalActionError, PluginError } from '../src/errors.ts'
import { Registry } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { Event } from '../src/state.ts'
import { makeCampaign, tempFolder, openTestCampaign, oseEngine, oseRegistry } from './fixtures.ts'

const VALUES = JSON.parse(readFileSync(new URL('./data/referee-values.json', import.meta.url), 'utf8')) as {
  as_int: [unknown, { value?: number; error?: string }][]
}

function propose(engine: Engine, procedure: string, inputs: Record<string, unknown>, reason = 'The player tries it.'): Event[] {
  return engine.act({ type: 'propose', procedure, inputs, reason }, 'referee')
}

function answer(engine: Engine, id: unknown, reply: string, inputs?: Record<string, unknown>): Event[] {
  const command: Record<string, unknown> = { type: 'answer_proposal', id, answer: reply }
  if (inputs !== undefined) command.inputs = inputs
  return engine.act(command)
}

type Card = { id: string; target: unknown; [key: string]: unknown }

function proposed(events: Event[]): Card {
  return events[0]!.proposal as Card
}

const STR_12 = { member: 'c1', ability: 'STR', target: 12 }

/** An OSE campaign folder in a temp folder of `t`, and a function that opens it with `oseRegistry` and `rolls`. */
function campaign(t: TestContext, party = [{ name: 'Brannoc' }]) {
  const root = makeCampaign(join(tempFolder(t), 'scored'), { party, plugins: ['ose'] })
  return (rolls: number[] = [], registry: Registry = oseRegistry()) => openTestCampaign(root, registry, new ScriptedDice(rolls))
}

const SCORED = [{ name: 'Brannoc', class: 'Fighter', abilities: { STR: 14, DEX: 8 } }]

test('a proposal names its member input by name in the log and refuses a name as the input', (t) => {
  const engine = oseEngine(t, [])

  const events = propose(engine, 'ose.ability_check', STR_12, 'Brannoc forces the door.')

  assert.equal(events[0]!.text, 'Proposal: Ability check (member Brannoc, ability STR, modifier 0), target 12 from proposal input, ' +
    'set by the Referee. Reason: Brannoc forces the door.')
  assert.throws(
    () => propose(engine, 'ose.ability_check', { ...STR_12, member: 'Brannoc' }),
    (e) => e instanceof IllegalActionError && e.message.includes("'Brannoc' is a name, not an id; name a member by id: c1 (Brannoc)"),
  )
})

test('a proposed confirm procedure waits as a proposal card and rolls nothing', (t) => {
  const engine = oseEngine(t, [])

  const events = propose(engine, 'ose.ability_check', STR_12, 'Brannoc forces the door.')

  assert.deepEqual(events.map((e) => e.type), ['proposal'])
  const card = proposed(events)
  assert.equal(card.procedure, 'ose.ability_check')
  assert.deepEqual(card.inputs, { member: 'c1', ability: 'STR', modifier: 0 })
  assert.deepEqual(card.input_types, { member: 'member', ability: 'string', modifier: 'integer' })
  assert.deepEqual(card.target, { value: 12, source: 'proposal input, set by the Referee', editable: true })
  assert.equal(card.reason, 'Brannoc forces the door.')
  assert.ok(events[0]!.text)
  assert.deepEqual(engine.state().proposals!.pending, [card])
})

test('confirming a proposal runs it and the card names the target source', (t) => {
  const engine = oseEngine(t, [9])
  const card = proposed(propose(engine, 'ose.ability_check', STR_12))

  const events = answer(engine, card.id, 'confirm')

  assert.deepEqual(events.map((e) => e.type), ['proposal_answered', 'mechanics', 'wake'])
  const mechanics = events[1]!
  assert.deepEqual([mechanics.procedure, mechanics.rolls, mechanics.total, mechanics.outcome], ['ose.ability_check', [9], 9, 'success'])
  assert.deepEqual(mechanics.target, { value: 12, source: 'proposal input, set by the Referee', compare: '<=' })
  assert.deepEqual(engine.state().proposals!.pending, [])
})

test('a rejected proposal rolls nothing and changes no state', (t) => {
  const engine = oseEngine(t, [])
  const before = engine.state()
  const card = proposed(propose(engine, 'ose.ability_check', STR_12))

  const events = answer(engine, card.id, 'reject')

  assert.deepEqual(events.map((e) => e.type), ['proposal_answered', 'wake'])
  assert.equal(events[0]!.answer, 'reject')
  const after = engine.state()
  assert.deepEqual(after.proposals!.pending, [])
  delete after.proposals
  delete before.proposals
  assert.deepEqual(after, before)
})

test('a changed proposal runs with the players inputs and target', (t) => {
  const engine = oseEngine(t, [11])
  const card = proposed(propose(engine, 'ose.ability_check', STR_12))

  const mechanics = answer(engine, card.id, 'change', { ability: 'DEX', target: 10 })[1]!

  assert.equal(mechanics.outcome, 'failure')
  assert.deepEqual(mechanics.target, { value: 10, source: 'proposal input, set by the player', compare: '<=' })
  assert.ok((mechanics.text as string).includes('DEX'))
})

test('a change that keeps the target keeps the referees source', (t) => {
  const engine = oseEngine(t, [11])
  const card = proposed(propose(engine, 'ose.ability_check', STR_12))

  const events = answer(engine, card.id, 'change', { modifier: -2 })

  assert.deepEqual([events[1]!.total, events[1]!.outcome], [9, 'success'])
  assert.equal((events[1]!.target as { source: string }).source, 'proposal input, set by the Referee')
})

test('an unknown input is refused with the inputs the procedure takes', (t) => {
  const engine = oseEngine(t, [])

  assert.throws(() => propose(engine, 'ose.ability_check', { ...STR_12, who: 'c1' }), {
    name: 'IllegalActionError',
    message: 'ose.ability_check has no input who; it takes member, ability, modifier',
  })
})

test('an input to a procedure with no inputs is refused with a hint to pass none', (t) => {
  const engine = oseEngine(t, [])

  assert.throws(() => propose(engine, 'ose.search', { who: 'Ralph' }), {
    message: 'ose.search has no input who; it takes no inputs, so pass {}',
  })
})

test('a change with a bad input is refused and the proposal stays pending', (t) => {
  const engine = oseEngine(t, [])
  const card = proposed(propose(engine, 'ose.ability_check', STR_12))

  assert.throws(() => answer(engine, card.id, 'change', { ability: 'LUCK' }), IllegalActionError)

  assert.deepEqual(engine.state().proposals!.pending, [card])
})

test('a change that sends the same target back keeps the referees source', (t) => {
  const engine = oseEngine(t, [11])
  const card = proposed(propose(engine, 'ose.ability_check', STR_12))

  const events = answer(engine, card.id, 'change', { ability: 'DEX', target: '12' })

  assert.deepEqual(events[1]!.target, { value: 12, source: 'proposal input, set by the Referee', compare: '<=' })
})

test('a target from character data is not an input and the card names it', (t) => {
  const engine = campaign(t, SCORED)([14])

  const card = proposed(propose(engine, 'ose.ability_check', { member: 'c1', ability: 'STR' }))
  const mechanics = answer(engine, card.id, 'confirm')[1]!

  assert.deepEqual(card.target, { value: 14, source: "Brannoc's STR score", editable: false })
  assert.deepEqual([mechanics.outcome, mechanics.target], ['success', { value: 14, source: "Brannoc's STR score", compare: '<=' }])
})

test('the referee cannot set a target that character data gives', (t) => {
  const engine = campaign(t, SCORED)([])

  assert.throws(() => propose(engine, 'ose.ability_check', { member: 'c1', ability: 'STR', target: 18 }), {
    name: 'IllegalActionError',
    message: /Brannoc's STR score/,
  })

  assert.deepEqual(engine.state().proposals!.pending, [])
})

test('changing the ability finds the new score', (t) => {
  const engine = campaign(t, SCORED)([9])
  const card = proposed(propose(engine, 'ose.ability_check', { member: 'c1', ability: 'STR' }))

  const mechanics = answer(engine, card.id, 'change', { ability: 'DEX' })[1]!

  assert.deepEqual([mechanics.outcome, mechanics.target], ['failure', { value: 8, source: "Brannoc's DEX score", compare: '<=' }])
})

test('a proposal with no target from data or input is refused', (t) => {
  const engine = oseEngine(t, [])

  assert.throws(() => propose(engine, 'ose.ability_check', { member: 'c1', ability: 'STR' }), {
    name: 'IllegalActionError',
    message: /target/,
  })
})

test('a saving throw succeeds at or over the save from character data', (t) => {
  const engine = campaign(t, SCORED)([13])
  const card = proposed(propose(engine, 'ose.saving_throw', { member: 'c1', save: 'breath', modifier: 2 }))

  const mechanics = answer(engine, card.id, 'confirm')[1]!

  assert.deepEqual([mechanics.procedure, mechanics.total, mechanics.outcome], ['ose.saving_throw', 15, 'success'])
  assert.match(mechanics.text as string, /rolled 15 \(13, modifier \+2\), needs/)
  assert.deepEqual(mechanics.target, { value: 15, source: "Brannoc's save vs breath", compare: '>=' })
})

for (const [natural, result] of [[1, 'success'], [20, 'failure']] as const) {
  test(`a natural 1 or 20 decides an ability check [${natural}-${result}]`, (t) => {
    const engine = oseEngine(t, [natural])
    const card = proposed(propose(engine, 'ose.ability_check', { ...STR_12, target: 10, modifier: natural === 1 ? 15 : -15 }))

    const mechanics = answer(engine, card.id, 'confirm')[1]!

    assert.equal(mechanics.outcome, result)
    assert.deepEqual(mechanics.flags, [`natural ${natural}`])
  })
}

test('a proposed auto procedure runs at once and shows its card', (t) => {
  const engine = oseEngine(t, [2])

  const events = propose(engine, 'ose.search', {}, 'Brannoc checks the walls.')

  assert.deepEqual(events.map((e) => e.type).slice(0, 2), ['mechanics', 'time_passed'])
  assert.equal(events[0]!.procedure, 'ose.search')
  assert.deepEqual(engine.state().proposals!.pending, [])
})

test('a procedure takes its target from the target source that addProcedure gives it', (t) => {
  const registry = oseRegistry()
  registry.addProcedure('aim', () => [], 'confirm', { label: 'Aim', target: true, targetSource: () => ({ value: 11, source: 'DC table: tricky' }) })
  const engine = campaign(t)([], registry)

  const card = proposed(propose(engine, 'aim', {}))

  assert.deepEqual(card.target, { value: 11, source: 'DC table: tricky', editable: false })
})

test('a target source on a procedure that rolls against no target fails registration', () => {
  assert.throws(
    () => new Registry().addProcedure('aim', () => [], 'auto', { targetSource: () => null }),
    new PluginError("procedure 'aim': a target source needs target: true"),
  )
})

test('a confirm level change persists and makes an auto procedure wait', (t) => {
  const open = campaign(t)
  open().changeSetting('confirm', 'ose.search', 'confirm')

  const engine = open()
  const events = propose(engine, 'ose.search', {})

  assert.equal(engine.confirmLevel('ose.search'), 'confirm')
  assert.deepEqual(events.map((e) => e.type), ['proposal'])
})

test('a confirm procedure set to auto runs when proposed', (t) => {
  const engine = oseEngine(t, [5])
  engine.changeSetting('confirm', 'ose.ability_check', 'auto')

  const events = propose(engine, 'ose.ability_check', STR_12)

  assert.deepEqual(events.map((e) => e.type), ['mechanics'])
  assert.equal((events[0]!.target as { source: string }).source, 'proposal input, set by the Referee')
})

for (const [section, key, value] of [['confirm', 'ose.search', 'sometimes'], ['confirm', 'no_such_procedure', 'auto'], ['no_such_section', 'x', 1]] as const) {
  test(`a bad setting is refused and not saved [${section}-${key}-${value}]`, (t) => {
    const open = campaign(t)
    const engine = open()

    assert.throws(() => engine.changeSetting(section, key, value), HarnessError)

    assert.deepEqual(open().settings(), engine.settings())
    assert.equal(engine.confirmLevel('ose.search'), 'auto')
  })
}

test('the settings list each procedure with its default and current level', (t) => {
  const engine = oseEngine(t)
  engine.changeSetting('confirm', 'ose.listen', 'confirm')

  const rows = Object.fromEntries(engine.settings().confirm.map((row) => [row.procedure, row]))

  assert.deepEqual(rows['ose.listen'], { procedure: 'ose.listen', label: 'Listen at the door', default: 'auto', level: 'confirm' })
  assert.equal(rows['ose.ability_check']!.label, 'Ability check')
  assert.equal(rows['ose.ability_check']!.level, 'confirm')
})

const DONE = { id: 'done', label: 'Done', tone: 'good' }

test('the target goes only on the card of the procedure that ran', (t) => {
  const registry = oseRegistry()
  registry.addProcedure('aim', () => [
    { type: 'mechanics', procedure: 'aim', outcome: 'done', text: 'Aimed.' },
    { type: 'mechanics', procedure: 'follow_up', outcome: 'done', text: 'Followed up.' },
    { type: 'mechanics', procedure: 'counter', outcome: 'done', target: { value: 5, source: 'own' }, text: 'Countered.' },
  ], undefined, { label: 'Aim', target: true, outcomes: [DONE], rule: 'test.rule', targetSource: () => ({ value: 13, source: 'the mark' }) })
  registry.addOutcomes('follow_up', [DONE], 'test.rule')
  registry.addOutcomes('counter', [DONE], 'test.rule')
  const engine = campaign(t)([], registry)

  const events = engine.act({ type: 'procedure', name: 'aim', inputs: {} })

  const cards: Record<string, Record<string, unknown>> = Object.fromEntries(events.filter((e) => e.type === 'mechanics').map((e) => [e.procedure as string, e]))
  assert.deepEqual(cards.aim!.target, { value: 13, source: 'the mark' })
  assert.ok(!('target' in cards.follow_up!))
  assert.deepEqual(cards.counter!.target, { value: 5, source: 'own' })
})

test('a target input is read as Python int() reads it', (t) => {
  // A null target is no target, so prepare never reads it as a number.
  for (const [value, want] of VALUES.as_int.filter(([value]) => value !== null)) {
    const engine = oseEngine(t, [], {}, `as-int-${JSON.stringify(value)}`)
    if (want.error === undefined) {
      const card = proposed(propose(engine, 'ose.ability_check', { ...STR_12, target: value }))
      assert.deepEqual(card.target, { value: want.value, source: 'proposal input, set by the Referee', editable: true }, JSON.stringify(value))
    } else {
      assert.throws(() => propose(engine, 'ose.ability_check', { ...STR_12, target: value }), { message: want.error }, JSON.stringify(value))
    }
  }
})
