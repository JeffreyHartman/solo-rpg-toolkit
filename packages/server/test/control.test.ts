/**
 * Tests for the wakes of a move, who may send each command, and the wait while a Referee turn runs, through
 * `Engine.act`. Ported from `tests/test_harness_control.py`. The move tests run on a campaign with no ruleset, so no
 * `turn` event follows a move, and a move stands in for the `wait` procedure in the Referee turn test.
 *
 * The tests of proposals and judgment calls come with #153: `the referee can run a procedure only it starts` and the
 * `propose` half of `the referee cannot start a procedure only the player starts`. The tests of monsters come with #156.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ActorError, RefereeTurnError } from '../src/errors.ts'
import { WAKE } from '../src/state.ts'
import { bareEngine, lairEngine } from './fixtures.ts'

test('a move into an area the party has not seen wakes the referee with a reason', (t) => {
  const events = bareEngine(t).act({ type: 'move', to: 'hall' }, 'player')

  const wakes = events.filter((e) => e.type === WAKE)
  assert.equal(wakes.length, 1)
  assert.ok(String(wakes[0]!.reason).includes('Long Hall'), JSON.stringify(wakes))
})

test('a move to an explored area raises no wake', (t) => {
  const engine = bareEngine(t)
  engine.act({ type: 'move', to: 'hall' }, 'player')

  const events = engine.act({ type: 'move', to: 'gate' }, 'player')

  assert.deepEqual(events.map((e) => e.type), ['moved'])
})

test('a player command for a procedure only the referee starts is refused and changes nothing', (t) => {
  const engine = lairEngine(t)
  const before = engine.state()

  assert.throws(() => engine.act({ type: 'procedure', name: 'roar' }, 'player'), ActorError)

  assert.deepEqual(engine.state(), before)
})

test('the referee cannot start a procedure only the player starts', (t) => {
  const engine = lairEngine(t)

  assert.throws(() => engine.act({ type: 'procedure', name: 'hide' }, 'referee'), ActorError)
})

test('a procedure starts for both actors by default', (t) => {
  const engine = lairEngine(t)

  assert.equal(engine.act({ type: 'procedure', name: 'wait' }, 'player')[0]!.type, 'wait')
  assert.equal(engine.act({ type: 'procedure', name: 'wait' }, 'referee')[0]!.type, 'wait')
  const starters = Object.fromEntries(engine.procedures().map((p) => [p.name as string, p.starters as string[]]))
  assert.deepEqual([starters.roar, starters.hide, starters.wait], [['referee'], ['player'], ['player', 'referee']])
})

test('a plugin command only the referee starts is refused for the player', (t) => {
  const engine = lairEngine(t)

  assert.throws(() => engine.act({ type: 'collapse' }, 'player'), ActorError)
  assert.equal(engine.act({ type: 'collapse' }, 'referee')[0]!.type, 'collapse')
})

const REFEREE_ONLY = [
  { type: 'propose', procedure: 'wait', reason: 'x' },
  { type: 'judgment', category: 'rules', question: 'q', suggestion: 'yes', reason: 'r' },
]

for (const command of REFEREE_ONLY) {
  test(`the player cannot propose or raise a judgment call [${command.type}]`, (t) => {
    assert.throws(() => bareEngine(t).act(command, 'player'), { name: 'ActorError', message: `only the referee can send '${command.type}'` })
  })
}

const PLAYER_ONLY = [
  { type: 'answer_proposal', id: 'p1', answer: 'confirm' },
  { type: 'answer_judgment', id: 'j1', answer: 'yes' },
]

for (const command of PLAYER_ONLY) {
  test(`the referee cannot answer for the player [${command.type}]`, (t) => {
    assert.throws(() => bareEngine(t).act(command, 'referee'), ActorError)
  })
}

test('the engine refuses a player command while a referee turn runs', (t) => {
  const engine = bareEngine(t)
  engine.refereeTurnRunning = true

  assert.throws(() => engine.act({ type: 'move', to: 'hall' }, 'player'), RefereeTurnError)
  assert.equal(engine.act({ type: 'move', to: 'hall' }, 'referee').at(-1)?.type, 'moved')

  engine.refereeTurnRunning = false
  assert.equal(engine.act({ type: 'move', to: 'gate' }, 'player').at(-1)?.type, 'moved')
})

test('the engine refuses an unknown actor', (t) => {
  assert.throws(() => bareEngine(t).act({ type: 'move', to: 'hall' }, 'goblin'), {
    name: 'ActorError',
    message: "actor must be one of player, referee, got 'goblin'",
  })
})
