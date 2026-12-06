/** Tests for `Engine.act` and the files it writes, after `tests/test_harness_engine.py`. */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { ActorError, NoConnectionError, RefereeTurnError, UnknownCommandError } from '../src/errors.ts'
import { readHistory } from '../src/history.ts'
import { bareEngine, tempFolder } from './fixtures.ts'

let cleanup = () => {}
afterEach(() => cleanup())
function engine() {
  const temp = tempFolder()
  cleanup = temp.cleanup
  return bareEngine(temp.dir)
}

test('a command writes the state, a raw log line for each event, and one chat history entry', () => {
  const e = engine()
  const events = e.act({ type: 'move', to: 'hall' })
  assert.deepEqual(JSON.parse(readFileSync(e.paths.state, 'utf8')), e.state())
  const log = readFileSync(e.paths.rawLog(1), 'utf8')
  assert.equal(log, `# Session 001 raw log\n\n${events.map((ev) => `- ${ev.text}\n`).join('')}`)
  assert.deepEqual(readHistory(e.paths), [{ session: 1, type: 'events', events }])
})

test('a refused command writes no file', () => {
  const e = engine()
  const before = readFileSync(e.paths.state, 'utf8')
  assert.throws(() => e.act({ type: 'move', to: 'nowhere' }), NoConnectionError)
  assert.equal(readFileSync(e.paths.state, 'utf8'), before)
  assert.ok(!existsSync(e.paths.rawLog(1)))
  assert.ok(!existsSync(e.paths.chatHistory))
})

test('an unknown actor and an unknown command are refused', () => {
  const e = engine()
  assert.throws(() => e.act({ type: 'move', to: 'hall' }, 'goblin'), ActorError)
  assert.throws(() => e.act({ type: 'fly' }), UnknownCommandError)
})

test('a player command waits while a Referee turn runs, and a Referee command does not', () => {
  const e = engine()
  e.refereeTurnRunning = true
  assert.throws(() => e.act({ type: 'move', to: 'hall' }), RefereeTurnError)
  assert.equal(e.act({ type: 'move', to: 'hall' }, 'referee').at(-1)?.type, 'moved')
})

test('the session card goes into the chat history once per session and leaves the session closed', () => {
  const e = engine()
  const card = e.sessionCard()
  e.sessionCard()
  assert.equal(card.text, 'Session 1 starts. Hand-made keep, Gatehouse. Brannoc.')
  assert.equal(readHistory(e.paths).length, 1)
  assert.ok(!existsSync(e.paths.rawLog(1)))
})
