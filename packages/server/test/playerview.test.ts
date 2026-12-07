/** Tests for `playerState` on the maps: what of the maps the browser may see (ADR 0006). Ported from `tests/test_harness_playerview.py`. */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { writeJson } from '../src/campaign.ts'
import type { Engine } from '../src/engine.ts'
import { addMap } from '../src/mapstate.ts'
import { pyDict } from '../src/python.ts'
import { playerState } from '../src/playerview.ts'
import type { Door, GameMap, State } from '../src/state.ts'
import { bareEngine, openTestCampaign } from './fixtures.ts'

/** An engine on the hand-made map, with `change(state)` applied to the saved state first. */
function engineWith(t: TestContext, change?: (state: State) => void): Engine {
  const engine = bareEngine(t)
  if (!change) return engine
  const state = engine.state()
  change(state)
  writeJson(engine.paths.state, state)
  return openTestCampaign(engine.paths.root)
}

function level1(state: State): GameMap {
  return state.maps['level-1']!
}

function seenLevel1(t: TestContext, change?: (state: State) => void): GameMap {
  return level1(playerState(engineWith(t, change).state()) as unknown as State)
}

test('the player view has no hidden map', (t) => {
  const seen = playerState(engineWith(t, (state) => {
    addMap(state, 'below', { name: 'Below', areas: { pit: { name: 'Pit' } } })
    addMap(state, 'town', { name: 'Town', fog: 'known', areas: {} })
  }).state())
  assert.deepEqual(new Set(Object.keys(seen.maps)), new Set(['level-1', 'town']))
})

test('the player view has no hidden area', (t) => {
  const seen = seenLevel1(t, (state) => {
    level1(state).areas.crypt!.fog = 'known'
  })
  assert.deepEqual(Object.fromEntries(Object.entries(seen.areas).map(([k, a]) => [k, a.fog])), { gate: 'explored', crypt: 'known' })
})

test('the player view has the description of an explored area only', (t) => {
  const { areas } = seenLevel1(t, (state) => {
    level1(state).areas.gate!.description = 'Arrow slits.'
    Object.assign(level1(state).areas.crypt!, { fog: 'known', description: 'A ghoul sleeps in the third niche.' })
  })
  assert.equal(areas.gate!.description, 'Arrow slits.')
  assert.ok(!('description' in areas.crypt!))
})

test('a connection from an explored area to a hidden area is in the player view', (t) => {
  const seen = seenLevel1(t)
  assert.deepEqual(seen.connections.map((c) => c.id), ['gate-hall'])
  assert.ok(!('hall' in seen.areas))
})

test('a connection with no explored area is not in the player view', (t) => {
  const seen = seenLevel1(t, (state) => {
    for (const areaId of ['hall', 'crypt']) level1(state).areas[areaId]!.fog = 'known'
  })
  assert.deepEqual(seen.connections.map((c) => c.id), ['gate-hall'])
})

test('a move puts the connections of the new area in the player view', (t) => {
  const engine = engineWith(t)
  engine.act({ type: 'move', to: 'hall' })
  const seen = level1(playerState(engine.state()) as unknown as State)
  assert.deepEqual(seen.connections.map((c) => c.id), ['gate-hall', 'hall-crypt'])
})

test('plugin only map data is not in the player view', (t) => {
  const engine = engineWith(t, (state) => {
    level1(state).plugins = pyDict([['flextale', { kinds: { gate: 'hall' } }]])
  })
  const seen = level1(playerState(engine.state()) as unknown as State)
  assert.ok(!('plugins' in seen))
  assert.ok(level1(engine.state()).plugins.flextale)
})

function withLinks(state: State): void {
  addMap(state, 'below', { name: 'Below', areas: { pit: { name: 'Pit' } } })
  addMap(state, 'town', { name: 'Town', fog: 'known', areas: { square: { name: 'Square', fog: 'explored' }, inn: { name: 'Inn' } } })
  level1(state).links = [
    { id: 'down', area: 'gate', label: 'stairs down', target: { map: 'below', area: 'pit' } },
    { id: 'out', area: 'gate', label: 'road', target: { map: 'town', area: 'square' } },
    { id: 'back', area: 'gate', label: 'back door', target: { map: 'town', area: 'inn' } },
    { id: 'dig', area: 'gate', label: 'fresh tunnel', target: null },
    { id: 'deep', area: 'crypt', label: 'deep stair', target: null },
  ]
}

test('a link in a shown area is in the player view and a link to a hidden map shows only its label', (t) => {
  assert.deepEqual(seenLevel1(t, withLinks).links, [
    { id: 'down', area: 'gate', label: 'stairs down' },
    { id: 'out', area: 'gate', label: 'road', target: { map: 'town', area: 'square' } },
    { id: 'back', area: 'gate', label: 'back door', target: { map: 'town' } },
    { id: 'dig', area: 'gate', label: 'fresh tunnel' },
  ])
})

function gap(seen: GameMap, connectionId: string): unknown {
  return (seen.connections.find((c) => c.id === connectionId) as { gap?: unknown }).gap
}

test('a gap to a shown area spans the narrowest band between the two areas', (t) => {
  const seen = seenLevel1(t, (state) => {
    level1(state).areas.hall!.fog = 'explored'
  })
  assert.deepEqual(gap(seen, 'gate-hall'), { a: [40, 55], b: [60, 55], touching: false })
})

test('a gap to a hidden area reaches one grid space from the explored edge', (t) => {
  assert.deepEqual(gap(seenLevel1(t), 'gate-hall'), { a: [40, 55], b: [50, 55], touching: false })
})

test('a gap from a hidden area ends one grid space from the explored edge', (t) => {
  const seen = seenLevel1(t, (state) => {
    level1(state).areas.crypt!.fog = 'explored'
    level1(state).areas.gate!.fog = 'known'
  })
  assert.deepEqual(gap(seen, 'hall-crypt'), { a: [80, 40], b: [80, 30], touching: false })
})

test('a gap between touching areas straddles the middle of the shared edge', (t) => {
  const seen = seenLevel1(t, (state) => {
    const level = level1(state)
    level.areas.yard = { name: 'Yard', fog: 'hidden', shape: [{ poly: [[0, 70], [40, 70], [20, 100]] }] }
    level.connections.push({ id: 'gate-yard', a: 'gate', b: 'yard' })
  })
  assert.deepEqual(gap(seen, 'gate-yard'), { a: [20, 65], b: [20, 75], touching: true })
})

test('a connection to an area with no shape has no gap', (t) => {
  const seen = seenLevel1(t, (state) => {
    delete level1(state).areas.hall!.shape
  })
  assert.ok(!('gap' in seen.connections[0]!))
})

test('the gap is not in the engine state', (t) => {
  const engine = engineWith(t)
  playerState(engine.state())
  assert.ok(!('gap' in level1(engine.state()).connections[0]!))
})

function doorOnGateHall(door: Door): (state: State) => void {
  return (state) => {
    level1(state).connections[0]!.door = door
  }
}

test('the player view shows a locked door as closed until the party knows of the lock', (t) => {
  assert.deepEqual(seenLevel1(t, doorOnGateHall({ state: 'locked' })).connections[0]!.door, { state: 'closed' })
})

test('the player view shows a locked door once the party knows of the lock', (t) => {
  assert.deepEqual(seenLevel1(t, doorOnGateHall({ state: 'locked', lock_known: true })).connections[0]!.door, { state: 'locked' })
})

test('the player view keeps a connection with no door with no door', (t) => {
  assert.ok(!('door' in seenLevel1(t).connections[0]!))
})

test('the player view drops a connection whose secret door is hidden', (t) => {
  assert.deepEqual(seenLevel1(t, doorOnGateHall({ state: 'closed', secret: 'hidden' })).connections.map((c) => c.id), [])
})

test('the player view shows a found secret door as a normal door', (t) => {
  assert.deepEqual(seenLevel1(t, doorOnGateHall({ state: 'closed', secret: 'found' })).connections[0]!.door, { state: 'closed' })
})

for (const trapState of ['hidden', 'spent'] as const) {
  test(`the player view shows no trap that is hidden or spent [${trapState}]`, (t) => {
    const door: Door = { state: 'closed', trap: { state: trapState, text: 'A needle in the latch.' } }
    assert.deepEqual(seenLevel1(t, doorOnGateHall(door)).connections[0]!.door, { state: 'closed' })
  })
}

test('the player view shows a found trap with its text', (t) => {
  const door: Door = { state: 'closed', trap: { state: 'found', text: 'A needle in the latch.', resets: true } }
  assert.deepEqual(seenLevel1(t, doorOnGateHall(door)).connections[0]!.door, {
    state: 'closed', trap: { state: 'found', text: 'A needle in the latch.' },
  })
})
