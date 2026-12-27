/**
 * Tests for the Referee cursor and `Engine.unseenDigest`: what changed after the Referee's last turn. Ported from
 * `tests/test_harness_digest.py` on an OSE campaign, so a move ends in `Turn N.`.
 */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { recordHistory } from '../src/history.ts'
import type { Event } from '../src/state.ts'
import { bareEngine, oseEngine, openOse } from './fixtures.ts'

/** Two quiet direct actions: into the hall wakes, back to the gate and into the hall again do not. */
function quietMoves(engine: Engine): void {
  engine.act({ type: 'move', to: 'hall' })
  engine.moveCursor()
  engine.act({ type: 'move', to: 'gate' })
  engine.act({ type: 'move', to: 'hall' })
}

const lines = (digest: string | null) => digest!.split('\n').slice(1)

/** The digest lines after one command whose events are `events`. */
function linesOf(t: TestContext, events: Event[]): string[] {
  const engine = bareEngine(t)
  recordHistory(engine.paths, 1, [{ type: 'events', events }])
  return lines(engine.unseenDigest().referee)
}

test('the digest has one line for each direct action after the cursor', (t) => {
  const engine = oseEngine(t)
  quietMoves(engine)

  assert.deepEqual(lines(engine.unseenDigest().referee), [
    '- The party moves from Long Hall to Gatehouse. Day 1, turn 3.',
    '- The party moves from Gatehouse to Long Hall. Day 1, turn 4.',
  ])
})

test('the digest keeps the cursor and after move cursor it is none', (t) => {
  const engine = oseEngine(t)
  quietMoves(engine)
  const first = engine.unseenDigest()

  assert.deepEqual(engine.unseenDigest(), first)
  engine.moveCursor()
  assert.equal(engine.unseenDigest().referee, null)
})

test('the cursor survives a restart', (t) => {
  const engine = oseEngine(t)
  quietMoves(engine)
  engine.moveCursor()
  engine.act({ type: 'move', to: 'gate' })

  const reopened = openOse(engine.paths.root)

  assert.deepEqual(lines(reopened.unseenDigest().referee), ['- The party moves from Long Hall to Gatehouse. Day 1, turn 5.'])
})

test('events unseen at the end of a session reach the next session without the session end', (t) => {
  const engine = oseEngine(t)
  quietMoves(engine)
  engine.newSession()

  const digest = engine.unseenDigest().referee!

  assert.equal(digest.split('\n').length, 3)
  assert.ok(!digest.includes('ends'), digest)
})

test('skip latest leaves out the latest entry', (t) => {
  const engine = oseEngine(t)
  quietMoves(engine)

  assert.deepEqual(lines(engine.unseenDigest(true).referee), ['- The party moves from Long Hall to Gatehouse. Day 1, turn 3.'])
})

test('an edit gets one line with its reason', (t) => {
  const engine = oseEngine(t)
  engine.act({ type: 'edit', who: 'c1', change: 'add_item', value: 'rope', reason: 'bought it' })

  assert.deepEqual(lines(engine.unseenDigest().referee), ['- Brannoc gains rope. Reason: bought it'])
})

test('the session card and the session end add no digest line', (t) => {
  const engine = oseEngine(t)
  engine.act({ type: 'move', to: 'hall' })
  engine.moveCursor()
  engine.newSession()
  engine.sessionCard()

  assert.equal(engine.unseenDigest().referee, null)
})

test('the player copy of the digest leaves out hidden events', (t) => {
  const engine = oseEngine(t)
  engine.act({ type: 'token', change: 'place', kind: 'npc', ref: 'Old Tam', area: 'crypt', reason: 'lurks' }, 'referee')
  engine.act({ type: 'move', to: 'hall' })

  const digest = engine.unseenDigest()

  assert.ok(digest.referee!.includes('Old Tam'))
  assert.ok(!digest.player!.includes('Old Tam') && digest.player!.includes('Long Hall'))
})

test('a hidden event of a command gets its own marked line in the digest of the Referee', (t) => {
  const engine = oseEngine(t)
  engine.act({ type: 'token', change: 'place', kind: 'npc', ref: 'Old Tam', area: 'gate', reason: 'waits' }, 'referee')
  engine.moveCursor()
  engine.act({ type: 'token', change: 'move', id: 'npc-1', area: 'crypt', reason: 'hides' }, 'referee')

  const digest = engine.unseenDigest()

  const seen = '- Old Tam leaves Gatehouse. Reason: hides'
  assert.deepEqual(lines(digest.referee), [seen, '- Old Tam moves from Gatehouse to Crypt. Reason: hides (hidden from the player)'])
  assert.deepEqual(lines(digest.player), [seen])
})

test('the line of a command drops a text that an earlier one holds, and reads a text as str() of it', (t) => {
  assert.deepEqual(
    linesOf(t, [
      { type: 'mechanics', text: 'Brannoc gains rope. Reason: bought it' },
      { type: 'item_gained', text: 'Brannoc gains rope.' },
      { type: 'odd', text: 5 as unknown as string },
      { type: 'session_started', text: 'Session 2 starts.' },
      { type: 'moved', route: 'r1', text: 'Along the route.' },
      { type: 'blank', text: '  ' },
    ]),
    ['- Brannoc gains rope. Reason: bought it 5'],
  )
})

test('each text in the line of a command loses the spaces and control characters around it, but no byte order mark', (t) => {
  assert.deepEqual(
    linesOf(t, [
      { type: 'a', text: '\x1c\x85' },
      { type: 'b', text: '\x1dDoor opens.\x1e' },
      { type: 'c', text: '﻿Bom stays.' },
    ]),
    ['- Door opens. ﻿Bom stays.'],
  )
})
