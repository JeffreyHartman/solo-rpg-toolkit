/**
 * Tests for the wakes of a move, who may send each command, and the wait while a Referee turn runs, through
 * `Engine.act`. Ported from `tests/test_harness_control.py` on a campaign with no ruleset, so a move stands in for the
 * `wait` procedure and no `turn` event follows a move. The tests of procedures and plugin commands come with #152, of
 * proposals and judgment calls with #153, and of monsters with #156.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ActorError, RefereeTurnError } from '../src/errors.ts'
import { WAKE } from '../src/state.ts'
import { bareEngine } from './fixtures.ts'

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
