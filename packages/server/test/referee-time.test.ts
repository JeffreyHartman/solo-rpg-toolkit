/**
 * Tests for the Referee's `pass_time` and `set_time` tools and the player's `set_time` command (#182): each takes an
 * amount in a ruleset time unit, and a ruleset with no units gets no time tools.
 */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { ActorError, IllegalActionError } from '../src/errors.ts'
import { pyDict } from '../src/python.ts'
import type { RefereeEvent, ToolResultEvent } from '../src/referee/events.ts'
import { Call, ScriptedReferee, type Step } from '../src/referee/scripted.ts'
import { RefereeTools } from '../src/referee/tools.ts'
import { REFEREE } from '../src/state.ts'
import { bareEngine, one } from './fixtures.ts'

const PASS_TIME = 'mcp__engine__pass_time'
const SET_TIME = 'mcp__engine__set_time'

const UNITS = pyDict([
  ['round', { label: 'round', seconds: 10 }],
  ['turn', { label: 'dungeon turn', seconds: 600 }],
  ['day', { label: 'day', seconds: 86400 }],
])

function timedEngine(t: TestContext, time = 0): Engine {
  return bareEngine(t, { changes: { time } }, (r, p) => r.setTimeUnits(p, UNITS))
}

async function runTurn(engine: Engine, ...steps: Step[]): Promise<ToolResultEvent[]> {
  const referee = new ScriptedReferee(engine, engine.paths, [steps])
  const events: RefereeEvent[] = []
  for await (const event of referee.turn('Go on.')) events.push(event)
  return events.filter((e): e is ToolResultEvent => e.type === 'tool_result')
}

test("the Referee's pass_time sends one time_passed", async (t) => {
  const engine = timedEngine(t, 590)

  const result = one(await runTurn(engine, Call(PASS_TIME, { amount: 2, unit: 'turn' })))

  assert.ok(result.ok, result.error)
  assert.deepEqual(result.events, [{
    type: 'time_passed', from: 590, to: 1790, seconds: 1200, crossed: { round: 120, turn: 2, day: 0 }, text: '2 dungeon turns pass.',
  }])
  assert.equal(engine.state().time, 1790)
})

test("the Referee's set_time sends one time_set and moves time back", async (t) => {
  const engine = timedEngine(t, 1800)

  const result = one(await runTurn(engine, Call(SET_TIME, { amount: 1, unit: 'turn' })))

  assert.ok(result.ok, result.error)
  assert.deepEqual(result.events, [{ type: 'time_set', from: 1800, to: 600, text: 'The time is set to 1 dungeon turn.' }])
  assert.equal(engine.state().time, 600)
})

test('an unknown unit is refused with the keys of the ruleset units', async (t) => {
  const engine = timedEngine(t)

  const result = one(await runTurn(engine, Call(PASS_TIME, { amount: 8, unit: 'hour' })))

  assert.equal(result.ok, false)
  assert.match(result.error!, /no time unit 'hour' \(units: round, turn \(dungeon turn\), day\)/)
  assert.equal(engine.state().time, 0)
})

test('an amount that is not whole is refused', (t) => {
  const engine = timedEngine(t)

  assert.throws(() => engine.act({ type: 'pass_time', amount: 1.5, unit: 'turn' }, REFEREE),
    (e) => e instanceof IllegalActionError && /whole number/.test(e.message))
})

test('with a ruleset that declares no units, the Referee has no time tools and no time rules', (t) => {
  const tools = new RefereeTools(bareEngine(t), bareEngine(t).paths)

  assert.ok(!tools.engineToolNames.some((name) => name === PASS_TIME || name === SET_TIME))
  assert.ok(!tools.guides.join('\n').includes('pass_time'))
})

test('the Referee guide holds the time rules when the ruleset declares units', (t) => {
  const engine = timedEngine(t)
  const tools = new RefereeTools(engine, engine.paths)

  assert.deepEqual(tools.engineToolNames.filter((name) => name === PASS_TIME || name === SET_TIME), [PASS_TIME, SET_TIME])
  const guide = tools.guides.join('\n')
  assert.match(guide, /only for story time that no procedure counted/)
  assert.match(guide, /Never pass that time again/)
  assert.match(guide, /long pass .* is a plugin procedure/)
  assert.match(guide, /`mcp__engine__set_time` only to fix a mistake/)
})

test('the player sets the time forward or back', (t) => {
  const engine = timedEngine(t, 600)

  assert.deepEqual(engine.act({ type: 'set_time', amount: 14, unit: 'turn' }), [
    { type: 'time_set', from: 600, to: 8400, text: 'The time is set to 14 dungeon turns.' },
  ])
  engine.act({ type: 'set_time', amount: 2, unit: 'round' })
  assert.equal(engine.state().time, 20)
})

test('the player cannot pass time with pass_time', (t) => {
  assert.throws(() => timedEngine(t).act({ type: 'pass_time', amount: 1, unit: 'turn' }), ActorError)
})
