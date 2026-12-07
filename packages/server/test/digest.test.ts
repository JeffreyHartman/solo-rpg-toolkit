/**
 * Tests for the Referee cursor and `Engine.unseenDigest`: what changed after the Referee's last turn. Ported from
 * `tests/test_harness_digest.py` on a campaign with no ruleset, so a move has no `Turn N.` line.
 *
 * Not ported: the hidden token test needs the `token` command (#157). In its place, the player copy test writes a
 * hidden event into the chat history.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groupLine } from '../src/digest.ts'
import type { Engine } from '../src/engine.ts'
import { recordHistory } from '../src/history.ts'
import { bareEngine, openTestCampaign } from './fixtures.ts'

/** Two quiet direct actions: into the hall wakes, back to the gate and into the hall again do not. */
function quietMoves(engine: Engine): void {
  engine.act({ type: 'move', to: 'hall' })
  engine.moveCursor()
  engine.act({ type: 'move', to: 'gate' })
  engine.act({ type: 'move', to: 'hall' })
}

const lines = (digest: string | null) => digest!.split('\n').slice(1)

test('the digest has one line for each direct action after the cursor', (t) => {
  const engine = bareEngine(t)
  quietMoves(engine)

  assert.deepEqual(lines(engine.unseenDigest().referee), [
    '- The party moves from Long Hall to Gatehouse.',
    '- The party moves from Gatehouse to Long Hall.',
  ])
})

test('the digest keeps the cursor and after move cursor it is none', (t) => {
  const engine = bareEngine(t)
  quietMoves(engine)
  const first = engine.unseenDigest()

  assert.deepEqual(engine.unseenDigest(), first)
  engine.moveCursor()
  assert.equal(engine.unseenDigest().referee, null)
})

test('the cursor survives a restart', (t) => {
  const engine = bareEngine(t)
  quietMoves(engine)
  engine.moveCursor()
  engine.act({ type: 'move', to: 'gate' })

  const reopened = openTestCampaign(engine.paths.root)

  assert.deepEqual(lines(reopened.unseenDigest().referee), ['- The party moves from Long Hall to Gatehouse.'])
})

test('events unseen at the end of a session reach the next session without the session end', (t) => {
  const engine = bareEngine(t)
  quietMoves(engine)
  engine.newSession()

  const digest = engine.unseenDigest().referee!

  assert.equal(digest.split('\n').length, 3)
  assert.ok(!digest.includes('ends'), digest)
})

test('skip latest leaves out the latest entry', (t) => {
  const engine = bareEngine(t)
  quietMoves(engine)

  assert.deepEqual(lines(engine.unseenDigest(true).referee), ['- The party moves from Long Hall to Gatehouse.'])
})

test('an edit gets one line with its reason', (t) => {
  const engine = bareEngine(t)
  engine.act({ type: 'edit', who: 'Brannoc', change: 'add_item', value: 'rope', reason: 'bought it' })

  assert.deepEqual(lines(engine.unseenDigest().referee), ['- Brannoc gains rope. Reason: bought it'])
})

test('the session card and the session end add no digest line', (t) => {
  const engine = bareEngine(t)
  engine.act({ type: 'move', to: 'hall' })
  engine.moveCursor()
  engine.newSession()
  engine.sessionCard()

  assert.equal(engine.unseenDigest().referee, null)
})

test('the player copy of the digest leaves out hidden events', (t) => {
  const engine = bareEngine(t)
  recordHistory(engine.paths, 1, [{ type: 'events', events: [{ type: 'token_placed', hidden: true, text: 'Old Tam lurks in the Crypt.' }] }])
  engine.act({ type: 'move', to: 'hall' })

  const digest = engine.unseenDigest()

  assert.ok(digest.referee!.includes('Old Tam'))
  assert.ok(!digest.player!.includes('Old Tam') && digest.player!.includes('Long Hall'))
})

test('a group line drops a text that an earlier one holds, and reads a text as str() of it', () => {
  assert.equal(
    groupLine([
      { type: 'mechanics', text: 'Brannoc gains rope. Reason: bought it' },
      { type: 'item_gained', text: 'Brannoc gains rope.' },
      { type: 'odd', text: 5 as unknown as string },
      { type: 'session_started', text: 'Session 2 starts.' },
      { type: 'moved', route: 'r1', text: 'Along the route.' },
      { type: 'blank', text: '  ' },
    ]),
    'Brannoc gains rope. Reason: bought it 5',
  )
})

test('a group line strips each text as Python strip() strips it', () => {
  assert.equal(
    groupLine([
      { type: 'a', text: '\x1c\x85' },
      { type: 'b', text: '\x1dDoor opens.\x1e' },
      { type: 'c', text: '﻿Bom stays.' },
    ]),
    'Door opens. ﻿Bom stays.',
  )
})
