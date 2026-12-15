/** Tests for `checkWandering`, the OSE wandering monster check. Ported from `tests/test_dungeon.py`. */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { describe, test, type TestContext } from 'node:test'
import { checkWandering, DungeonError } from '../../../plugins/ose/server/dungeon.ts'
import type { PyValue } from '../src/python.ts'
import { ScriptedDice } from '../src/rng.ts'
import { tempFolder, writeTable } from './fixtures.ts'

const WANDERING = {
  name: 'ose/w', description: 'd', dice: 'd6',
  entries: ['bat', 'spider', 'goblins', 'jelly', 'basilisk omen', 'goblin raid'],
}
const REACTION = {
  name: 'ose/reaction', description: 'd', dice: '2d6',
  ranges: [
    { min: -10, max: 2, result: 'Hostile, attacks' },
    { min: 3, max: 5, result: 'Unfriendly, may attack' },
    { min: 6, max: 8, result: 'Neutral, uncertain' },
    { min: 9, max: 11, result: 'Indifferent, uninterested' },
    { min: 12, max: 30, result: 'Friendly, helpful' },
  ],
}

function dataDir(t: TestContext): string {
  const root = join(tempFolder(t), 'data')
  writeTable(root, 'ose/w', WANDERING)
  writeTable(root, 'ose/reaction', REACTION)
  return root
}

type Wandering = { turn: number; wandering?: Record<string, PyValue> | null }

function baseState(over: Partial<Wandering> = {}): Wandering {
  return { turn: 0, wandering: null, ...over }
}

const none = () => new ScriptedDice([])

describe('TestWandering', () => {
  const setupWandering = () => baseState({ turn: 2, wandering: { table: 'ose/w', interval: 2, chance: 1, die: 6 } })

  test('no check on off turns', (t) => {
    const state = baseState({ turn: 1, wandering: { table: 'ose/w', interval: 2, chance: 1, die: 6 } })
    assert.equal(checkWandering(state, dataDir(t), none()).checked, false)
  })

  test('check happens on the interval', (t) => {
    const wandering = checkWandering(setupWandering(), dataDir(t), new ScriptedDice([4]))
    assert.equal(wandering.checked, true)
    assert.equal(wandering.encounter, false)
  })

  test('encounter rolls the full chain', (t) => {
    // d6 check, table d6, 2d6 distance, 2 surprise d6, 2d6 reaction
    const w = checkWandering(setupWandering(), dataDir(t), new ScriptedDice([1, 3, 4, 2, 5, 2, 4, 4]))
    assert.equal(w.encounter, true)
    assert.equal(w.monster!.result, 'goblins')
    assert.equal(w.distance_feet, 60)
    assert.equal(w.surprise!.party, false)
    assert.equal(w.surprise!.monsters, true)
    assert.equal(w.reaction!.result, 'Neutral, uncertain')
  })

  test('no wandering config means no check', (t) => {
    assert.equal(checkWandering(baseState({ turn: 1 }), dataDir(t), none()).checked, false)
  })
})

describe('TestWanderingConfigAliases', () => {
  test('schema key names are accepted as aliases', (t) => {
    const data = dataDir(t)
    const cfg = { wandering_table: 'ose/w', wandering_interval_turns: 3 }
    assert.equal(checkWandering(baseState({ turn: 2, wandering: cfg }), data, none()).checked, false)
    assert.equal(checkWandering(baseState({ turn: 3, wandering: cfg }), data, new ScriptedDice([4])).checked, true)
  })

  test('missing table is a dungeon error not a key error', (t) => {
    const state = baseState({ turn: 1, wandering: { interval: 2 } })
    assert.throws(() => checkWandering(state, dataDir(t), new ScriptedDice([1])), (e) => e instanceof DungeonError && /table/.test(e.message))
  })
})
