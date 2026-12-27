/**
 * Tests for check requests (ADR 0018) through `Engine.act`: a module sends `check_requested`, OSE answers with a judgment
 * call for the ability or save, and the answer rolls the check and broadcasts `check_resolved`.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { IllegalActionError } from '../src/errors.ts'
import { pyDict } from '../src/python.ts'
import { CONFIRM, PLAYER, REFEREE } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { Event } from '../src/state.ts'
import { RefereeTools } from '../src/referee/tools.ts'
import { makeCampaign, NO_WANDERING_PLUGINS, reopen, tempFolder, testPlugin, type NewMember } from './fixtures.ts'

const BRANNOC: NewMember = { name: 'Brannoc', class: 'Fighter', abilities: { STR: 14, DEX: 12 } }

/**
 * A module `asker` whose command `asker.ask` requests a check of `c1` at `step`, whose procedure `asker.cross` requests
 * a normal check of its member, and that records each resolution.
 */
const asker = () => testPlugin('asker', 'module', (r) => {
  r.addEvent('asker.heard', 'broadcast', 'The asker heard a check resolve.')
  r.addCommand('asker.ask', (_state, command) => [{
    type: 'check_requested', member: 'c1', step: command.step, reason: 'A rope bridge sways.', source: 'asker.ask',
  }], [PLAYER])
  r.addProcedure('asker.cross', (_state, command) => [{
    type: 'check_requested', member: (command.inputs as { member: string }).member, step: 'normal', reason: 'A rope bridge sways.',
    source: 'asker.cross',
  }], CONFIRM, { label: 'Cross the bridge', inputs: pyDict([['member', { type: 'member', label: 'Character' }]]) })
  r.addTrigger('check_resolved', (_state, event) => [{ type: 'asker.heard', text: `Heard ${event.outcome}.` }])
})

function engineOf(t: TestContext, rolls: number[], party: NewMember[] = [BRANNOC]): Engine {
  const root = makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['ose', 'asker'], party })
  return reopen(root, new ScriptedDice(rolls), { ...NO_WANDERING_PLUGINS, asker })
}

type Card = { id: string; category: string; question: string; options: string[]; suggestion: string }

function pending(engine: Engine): Card {
  return engine.state().judgments!.pending[0] as Card
}

/** Request a check at `step` and pick `answer` for it, and return the events of the answer. */
function check(engine: Engine, step: string, answer: string): Event[] {
  engine.act({ type: 'asker.ask', step })
  return engine.act({ type: 'answer_judgment', id: pending(engine).id, answer })
}

test('OSE answers a check request with a judgment call for the ability or save, from those the member has', (t) => {
  const engine = engineOf(t, [])

  const events = engine.act({ type: 'asker.ask', step: 'hard' })

  assert.deepEqual(events.map((e) => e.type), ['check_requested', 'judgment_call'])
  const card = pending(engine)
  assert.equal(card.category, 'ose.check_against')
  assert.equal(card.question, 'A rope bridge sways. Which ability or save does Brannoc roll for this hard check?')
  assert.deepEqual(card.options, [
    'STR', 'DEX', 'save vs death', 'save vs wands', 'save vs paralysis', 'save vs breath', 'save vs spells',
  ])
  assert.equal(card.suggestion, 'DEX')
})

test('an ability check rolls d20 plus the step modifier under the score, and check_resolved carries the request', (t) => {
  const engine = engineOf(t, [9]) // hard is +2: 11 against DEX 12

  const events = check(engine, 'hard', 'DEX')

  const card = events.find((e) => e.type === 'mechanics')!
  assert.equal(card.procedure, 'ose.check')
  assert.equal(card.text, 'Brannoc checks DEX (hard): rolled 11 (9, hard +2), needs 12 or less. Success.')
  assert.equal(card.detail, 'd20 9, hard +2 = 11 vs 12')
  const resolved = events.find((e) => e.type === 'check_resolved')!
  assert.deepEqual(resolved.request, { member: 'c1', step: 'hard', reason: 'A rope bridge sways.', source: 'asker.ask' })
  assert.equal(resolved.outcome, 'success')
  assert.equal(events.at(-1)!.text, 'Heard success.')
})

test('the raw log of a check has the line of its card and no bare event type', (t) => {
  const engine = engineOf(t, [9])

  check(engine, 'hard', 'DEX')

  const log = readFileSync(engine.paths.rawLog(1), 'utf8')
  assert.ok(log.endsWith('- Brannoc checks DEX (hard): rolled 11 (9, hard +2), needs 12 or less. Success.\n- Heard success.\n'), log)
})

test('a save rolls d20 minus the step modifier over the save', (t) => {
  const engine = engineOf(t, [16]) // very hard is +4: 12 against breath 15

  const events = check(engine, 'very_hard', 'save vs breath')

  assert.equal(events.find((e) => e.type === 'mechanics')!.text, 'Brannoc saves vs breath (very hard): rolled 12 (16, very hard -4), needs 15 or more. Failure.')
  assert.equal(events.find((e) => e.type === 'check_resolved')!.outcome, 'failure')
})

for (const [step, total] of [['easy', 6], ['normal', 10], ['hard', 12], ['very_hard', 14], ['extreme', 16]] as const) {
  test(`OSE adds the d20 modifier of the step to an ability check [${step}]`, (t) => {
    const engine = engineOf(t, [10])

    const card = check(engine, step, 'STR').find((e) => e.type === 'mechanics')!

    assert.equal(card.total, total)
  })
}

test('a natural 1 passes and a natural 20 fails an ability check at any step', (t) => {
  const engine = engineOf(t, [1, 20], [{ name: 'Odd', abilities: { STR: 3, CON: 18 } }])

  assert.equal(check(engine, 'extreme', 'STR').find((e) => e.type === 'check_resolved')!.outcome, 'success') // 7 is over STR 3
  assert.equal(check(engine, 'easy', 'CON').find((e) => e.type === 'check_resolved')!.outcome, 'failure') // 16 is under CON 18
})

test('the Referee owning the pick checks the suggested ability at once', (t) => {
  const engine = engineOf(t, [12])
  engine.changeSetting('judgment', 'ose.check_against', 'referee')

  const events = engine.act({ type: 'asker.ask', step: 'normal' })

  assert.deepEqual(events.map((e) => e.type), ['check_requested', 'judgment_decided', 'mechanics', 'check_resolved', 'asker.heard'])
  assert.equal(events[2]!.text, 'Brannoc checks DEX (normal): rolled 12, needs 12 or less. Success.')
})

test('a check request for a member with no ability scores or saves is refused', (t) => {
  const engine = engineOf(t, [], [{ name: 'Mule' }])

  assert.throws(() => engine.act({ type: 'asker.ask', step: 'normal' }), IllegalActionError)
})

/** The Referee proposes `asker.cross` for `c1`, and the player confirms it. Returns the events of the confirm. */
function crossBridge(engine: Engine): Event[] {
  engine.act({ type: 'propose', procedure: 'asker.cross', inputs: { member: 'c1' }, reason: 'The bridge is the only way.' }, REFEREE)
  const proposal = engine.state().proposals!.pending[0] as { id: string }
  return engine.act({ type: 'answer_proposal', id: proposal.id, answer: 'confirm' })
}

test('a check that the Referee proposed holds its wake while the player picks the ability or save', (t) => {
  const engine = engineOf(t, [])

  const events = crossBridge(engine)

  assert.deepEqual(events.map((e) => e.type), ['proposal_answered', 'check_requested', 'judgment_call'])
})

for (const [roll, outcome] of [[9, 'success'], [15, 'failure']] as const) {
  test(`the Referee that proposed a check is woken with its outcome once it rolls [${outcome}]`, (t) => {
    const engine = engineOf(t, [roll]) // against DEX 12
    crossBridge(engine)

    const events = engine.act({ type: 'answer_judgment', id: pending(engine).id, answer: 'DEX' })

    assert.equal(events.find((e) => e.type === 'check_resolved')!.outcome, outcome)
    assert.equal(events.filter((e) => e.type === 'wake').length, 1)
  })
}

/** A campaign whose ruleset gives no answer to `check_requested`. */
function unansweredEngine(t: TestContext): Engine {
  const root = makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['plain', 'asker'], party: [BRANNOC] })
  return reopen(root, new ScriptedDice([]), { plain: () => testPlugin('plain', 'ruleset'), asker })
}

const ROPE = { member: 'c1', step: 'hard', reason: 'A rope bridge sways.', source: 'asker.ask' }

test('the engine starts a campaign with no kept check requests, as it starts the proposals and judgment calls', (t) => {
  assert.deepEqual(engineOf(t, []).state().check_requests, [])
})

test('with no plugin to answer a check request the engine keeps it and wakes the Referee with its id', (t) => {
  const engine = unansweredEngine(t)

  const events = engine.act({ type: 'asker.ask', step: 'hard' })

  assert.deepEqual(events.map((e) => e.type), ['check_requested', 'wake'])
  assert.equal(events[1]!.reason, 'no plugin answers check_requested. Resolve it with resolve_check, request r1.')
  assert.deepEqual(engine.state().check_requests, [{ id: 'r1', ...ROPE }])
})

test('the Referee resolves a kept check request, and the module that asked hears the outcome', (t) => {
  const engine = unansweredEngine(t)
  engine.act({ type: 'asker.ask', step: 'hard' })

  const events = engine.act({ type: 'resolve_check', request: 'r1', outcome: 'failure', reason: 'The rope snaps.' }, REFEREE)

  assert.deepEqual(events.map((e) => e.type), ['mechanics', 'check_resolved', 'asker.heard'])
  assert.equal(events[0]!.text, "The Referee resolves Brannoc's hard check: failure. Reason: The rope snaps.")
  assert.deepEqual([events[1]!.request, events[1]!.outcome], [ROPE, 'failure'])
  assert.deepEqual(engine.state().check_requests, [])
})

test('resolve_check is refused for an unknown request, a bad outcome, no reason, or from the player, and changes nothing', (t) => {
  const engine = unansweredEngine(t)
  engine.act({ type: 'asker.ask', step: 'hard' })
  const before = engine.state()
  const rule = (fields: Record<string, unknown>, actor: string = REFEREE) =>
    () => engine.act({ type: 'resolve_check', request: 'r1', outcome: 'success', reason: 'It holds.', ...fields }, actor)

  assert.throws(rule({ request: 'r9' }), { message: "no check request 'r9' is kept; the kept requests are r1" })
  assert.throws(rule({ outcome: 'maybe' }), { message: "the outcome of a check is success or failure, got 'maybe'" })
  assert.throws(rule({ reason: ' ' }), { message: 'resolve_check needs a reason' })
  assert.throws(rule({}, PLAYER), { message: "only the referee can send 'resolve_check'" })
  assert.deepEqual(engine.state(), before)
})

test('the Referee is offered resolve_check only when no plugin answers check_requested', (t) => {
  const offered = (engine: Engine) => new RefereeTools(engine, engine.paths).engineToolList.some((tool) => tool.name === 'resolve_check')

  assert.equal(offered(unansweredEngine(t)), true)
  assert.equal(offered(engineOf(t, [])), false)
})

test('the Referee tool resolves a check request and its label names the member', (t) => {
  const engine = unansweredEngine(t)
  engine.act({ type: 'asker.ask', step: 'hard' })
  const tools = new RefereeTools(engine, engine.paths)
  const args = { request: 'r1', outcome: 'success', reason: 'It holds.' }

  assert.equal(tools.label('mcp__engine__resolve_check', args), "Resolving Brannoc's hard check")
  const { events } = tools.runEngine('resolve_check', args)
  assert.equal(events.find((e) => e.type === 'check_resolved')!.outcome, 'success')
})
