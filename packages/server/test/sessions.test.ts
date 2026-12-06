/**
 * Tests for the session card and the Referee settings of `Engine`. Ported from `tests/test_harness_sessions.py`. The
 * tests of new sessions, write-ups and the Referee turn come with tickets #153 and #158, and the settings change with #161.
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { test } from 'node:test'
import { writeJson } from '../src/campaign.ts'
import { openCampaign } from '../src/engine.ts'
import { readHistory } from '../src/history.ts'
import { bareEngine } from './fixtures.ts'

test('a new campaign runs the referee on sonnet at low effort with a budget', (t) => {
  const referee = bareEngine(t).settings().referee

  assert.deepEqual([referee.model, referee.effort], ['sonnet', 'low'])
  assert.ok(referee.budget > 0)
})

test('the session card shows the map the area hp and conditions and opens no raw log', (t) => {
  const engine = bareEngine(t, {
    party: [{ name: 'Brannoc', hp: { value: 5, max: 8 }, conditions: ['poisoned'] }, { name: 'Iska' }],
  })

  const card = engine.sessionCard()

  assert.equal(card.type, 'session_started')
  assert.deepEqual([card.session, card.map, card.area], [1, 'Hand-made keep', 'Gatehouse'])
  assert.deepEqual(card.members, [
    { name: 'Brannoc', hp: { value: 5, max: 8 }, conditions: ['poisoned'] },
    { name: 'Iska', hp: null, conditions: [] },
  ])
  assert.equal(card.text, 'Session 1 starts. Hand-made keep, Gatehouse. Brannoc: HP 5/8, poisoned. Iska.')
  assert.deepEqual(readHistory(engine.paths).map((e) => (e as { events: unknown }).events), [[card]])
  assert.ok(!existsSync(engine.paths.rawLog(1)))
})

test('the session card before the party is placed shows only the party', (t) => {
  const engine = bareEngine(t)
  writeJson(engine.paths.state, { ...engine.state(), maps: {}, active_map: null })

  const card = openCampaign(engine.paths.root).sessionCard()

  assert.deepEqual([card.map, card.area], [null, null])
  assert.equal(card.text, 'Session 1 starts. Brannoc.')
})

test('a second start with no play between adds no second card', (t) => {
  const engine = bareEngine(t)

  engine.sessionCard()
  engine.sessionCard()

  assert.equal(readHistory(engine.paths).length, 1)
})
