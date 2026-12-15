/** Ported from `tests/test_dungeon.py`: the OSE turn clock, the light it burns, the rest counter and the wandering check. */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { describe, test, type TestContext } from 'node:test'
import { advanceTurn, DungeonError, loadState, saveState, type DungeonState } from '../../../plugins/ose/server/dungeon.ts'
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

function baseState(over: Partial<DungeonState> = {}): DungeonState {
  return {
    turn: 0, level: 1, room: null, light: [{ kind: 'torch', bearer: 'Hana', turns_left: 6 }], turns_since_rest: 0, wandering: null,
    ...over,
  }
}

const none = () => new ScriptedDice([])

describe('TestClock', () => {
  test('advances one turn', (t) => {
    assert.equal(advanceTurn(baseState(), dataDir(t), none()).state.turn, 1)
  })

  test('burns one turn of light', (t) => {
    assert.equal((advanceTurn(baseState(), dataDir(t), none()).state.light as { turns_left: number }[])[0]!.turns_left, 5)
  })

  test('reports light going out', (t) => {
    const payload = advanceTurn(baseState({ light: [{ kind: 'torch', bearer: 'Hana', turns_left: 1 }] }), dataDir(t), none())
    assert.deepEqual(payload.light_expired, [{ kind: 'torch', bearer: 'Hana' }])
    assert.deepEqual(payload.state.light, [])
  })

  test('darkness is flagged', (t) => {
    const payload = advanceTurn(baseState({ light: [{ kind: 'torch', bearer: 'Hana', turns_left: 1 }] }), dataDir(t), none())
    assert.equal(payload.in_darkness, true)
  })

  test('six turns triggers rest due', (t) => {
    assert.equal(advanceTurn(baseState({ turns_since_rest: 5, light: [] }), dataDir(t), none()).rest_due, true)
  })

  test('rest not due before six', (t) => {
    assert.equal(advanceTurn(baseState({ turns_since_rest: 2 }), dataDir(t), none()).rest_due, false)
  })
})

describe('TestWandering', () => {
  const setupWandering = () => baseState({ turn: 1, wandering: { table: 'ose/w', interval: 2, chance: 1, die: 6 } })

  test('no check on off turns', (t) => {
    const state = baseState({ turn: 0, wandering: { table: 'ose/w', interval: 2, chance: 1, die: 6 } })
    assert.equal(advanceTurn(state, dataDir(t), none()).wandering!.checked, false)
  })

  test('check happens on the interval', (t) => {
    const wandering = advanceTurn(setupWandering(), dataDir(t), new ScriptedDice([4])).wandering!
    assert.equal(wandering.checked, true)
    assert.equal(wandering.encounter, false)
  })

  test('encounter rolls the full chain', (t) => {
    // d6 check, table d6, 2d6 distance, 2 surprise d6, 2d6 reaction
    const w = advanceTurn(setupWandering(), dataDir(t), new ScriptedDice([1, 3, 4, 2, 5, 2, 4, 4])).wandering!
    assert.equal(w.encounter, true)
    assert.equal(w.monster!.result, 'goblins')
    assert.equal(w.distance_feet, 60)
    assert.equal(w.surprise!.party, false)
    assert.equal(w.surprise!.monsters, true)
    assert.equal(w.reaction!.result, 'Neutral, uncertain')
  })

  test('no wandering config means no check', (t) => {
    assert.equal(advanceTurn(baseState({ turn: 1 }), dataDir(t), none()).wandering!.checked, false)
  })
})

describe('TestStateFile', () => {
  test('round trip', (t) => {
    const path = join(tempFolder(t), 'clock.json')
    saveState(path, baseState())
    assert.equal(loadState(path).turn, 0)
  })

  test('missing file is an error', (t) => {
    assert.throws(() => loadState(join(tempFolder(t), 'absent.json')), DungeonError)
  })

  test('six turns burns a torch out', (t) => {
    const data = dataDir(t)
    const path = join(tempFolder(t), 'clock.json')
    saveState(path, baseState())
    for (let i = 0; i < 6; i++) saveState(path, advanceTurn(loadState(path), data, none()).state)
    assert.deepEqual(loadState(path).light, [])
    assert.equal(loadState(path).turn, 6)
  })
})

describe('TestRest', () => {
  test('rest turn resets the counter', (t) => {
    const payload = advanceTurn(baseState({ turns_since_rest: 6 }), dataDir(t), none(), true)
    assert.equal(payload.state.turns_since_rest, 0)
    assert.equal(payload.rest_due, false)
    assert.equal(payload.rested, true)
  })

  test('rest turn still spends the turn and burns light', (t) => {
    const payload = advanceTurn(baseState(), dataDir(t), none(), true)
    assert.equal(payload.state.turn, 1)
    assert.equal((payload.state.light as { turns_left: number }[])[0]!.turns_left, 5)
  })

  test('counter counts again after a rest', (t) => {
    const data = dataDir(t)
    const { state } = advanceTurn(baseState({ turns_since_rest: 6 }), data, none(), true)
    const payload = advanceTurn(state, data, none())
    assert.equal(payload.state.turns_since_rest, 1)
    assert.equal(payload.rest_due, false)
  })
})

describe('TestWanderingConfigAliases', () => {
  test('schema key names are accepted as aliases', (t) => {
    const data = dataDir(t)
    const cfg = { wandering_table: 'ose/w', wandering_interval_turns: 3 }
    assert.equal(advanceTurn(baseState({ turn: 1, wandering: cfg }), data, none()).wandering!.checked, false)
    assert.equal(advanceTurn(baseState({ turn: 2, wandering: cfg }), data, new ScriptedDice([4])).wandering!.checked, true)
  })

  test('missing table is a dungeon error not a key error', (t) => {
    const state = baseState({ turn: 1, wandering: { interval: 2 } })
    assert.throws(() => advanceTurn(state, dataDir(t), new ScriptedDice([1])), (e) => e instanceof DungeonError && /table/.test(e.message))
  })
})

describe('TestLightShape', () => {
  const entries: [string, Record<string, unknown>][] = [
    ['entry0', { kind: 'torch', bearer: 'Hana', turns: 6 }],
    ['entry1', { kind: 'torch', bearer: 'Hana', turns_left: '6' }],
    ['entry2', { kind: 'torch', bearer: 'Hana', turns_left: null }],
    ['a boolean', { kind: 'torch', bearer: 'Hana', turns_left: true }],
  ]
  for (const [name, entry] of entries) {
    test(`rejects entries without integer turns left[${name}]`, (t) => {
      assert.throws(
        () => advanceTurn(baseState({ light: [entry] }), dataDir(t), none()),
        (e) => e instanceof DungeonError && /turns_left/.test(e.message),
      )
    })
  }

  test('the error prints the light source as a Python dict repr', (t) => {
    assert.throws(() => advanceTurn(baseState({ light: [{ kind: 'torch', turns_left: '6' }] }), dataDir(t), none()), new DungeonError(
      "light source {'kind': 'torch', 'turns_left': '6'} needs an integer turns_left " +
        '(for example {"kind": "torch", "bearer": "Hana", "turns_left": 6})',
    ))
  })
})
