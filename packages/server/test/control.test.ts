/**
 * Tests for who may send each command, and for the wait while a Referee turn runs, through `Engine.act`. Ported from
 * `tests/test_harness_control.py` on a campaign with no ruleset, so a move stands in for the `wait` procedure. The
 * tests of proposals, judgment calls and procedures come with #153 and #152.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ActorError, RefereeTurnError } from '../src/errors.ts'
import { bareEngine } from './fixtures.ts'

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
