/**
 * Tests for where a step puts the party token (`innerPoint`) and for a drop on the gap of an exit. Ported from
 * `tests/test_harness_map_movement.py`.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { box, inShape, innerPoint } from '../src/geometry.ts'
import { DropError } from '../src/errors.ts'
import { fog, partyArea, partyToken } from '../src/mapstate.ts'
import type { Point } from '../src/state.ts'
import { makeEngine } from './flextale-fakes.ts'
import { bareEngine, MAPS } from './fixtures.ts'

/** The FlexTale level 2 of a playtest save, with every area hidden. Area 3 is an L shaped hall whose box middle is rock. */
const LEVEL_2 = MAPS.level_2
const L_HALL = LEVEL_2.areas['area-3']!.shape!

test('inner point is the box middle when that lies inside', () => {
  assert.deepEqual(innerPoint([{ rect: [10, 70, 40, 40] }], 10), [30, 90])
})

test('inner point of an l hall lies inside the hall', () => {
  assert.ok(inShape(L_HALL, innerPoint(L_HALL, 10)))
})

test('a step into an l hall puts the token inside its shape', (t) => {
  const engine = bareEngine(t, { mapData: LEVEL_2, start: 'area-1' })

  engine.act({ type: 'move', to: 'area-3' })

  const token = partyToken(engine.state())
  assert.ok(inShape(L_HALL, [token.x, token.y] as Point))
})

test('a step into a turned hall of a made dungeon puts the token inside its shape', (t) => {
  const { engine } = makeEngine(t, [1, 5, 1, 1, 1, 1]) // straight hall, left turn hall, straight hall; no encounters
  engine.act({
    type: 'make_map', source: 'generator', plugin: 'flextale', procedure: 'flextale.dungeon',
    map: 'dungeon', reason: 'The party finds a way down.', params: { count: 3 },
  }, 'referee')
  engine.act({ type: 'place_party', map: 'dungeon', area: 'area-1', reason: 'They climb down.' }, 'referee')
  const shape = engine.state().maps.dungeon!.areas['area-2']!.shape!
  const [x0, y0, x1, y1] = box(shape)
  assert.ok(!inShape(shape, [(x0 + x1) / 2, (y0 + y1) / 2]))

  engine.act({ type: 'move', to: 'area-2' })

  const token = partyToken(engine.state())
  assert.ok(inShape(shape, [token.x, token.y] as Point))
})

const DROPS_ON_GAPS: [Point, string][] = [[[65, 90], 'area-3'], [[62, 88], 'area-3'], [[30, 55], 'area-2']]
for (const [at, to] of DROPS_ON_GAPS) {
  test(`a drop on the gap toward a hidden area steps through it [${JSON.stringify(at)}]`, (t) => {
    const engine = bareEngine(t, { mapData: LEVEL_2, start: 'area-1' })

    const events = engine.act({ type: 'drop', at })

    assert.equal(partyArea(engine.state()), to)
    assert.equal(fog(engine.state(), to), 'explored')
    assert.deepEqual(events.map((e) => e.type), ['area_revealed', 'wake', 'moved'])
    const token = partyToken(engine.state())
    assert.ok(inShape(LEVEL_2.areas[to]!.shape!, [token.x, token.y] as Point))
  })
}

for (const at of [[100, 10], [80, 100], [5, 140]]) {
  test(`a drop on rock far from any gap is still refused [${JSON.stringify(at)}]`, (t) => {
    const engine = bareEngine(t, { mapData: LEVEL_2, start: 'area-1' })
    const before = engine.state()

    assert.throws(() => engine.act({ type: 'drop', at }), (e) => e instanceof DropError && e.message === 'the party knows of no area there')

    assert.deepEqual(engine.state(), before)
  })
}

test('a drop on the gap of an exit from another area is refused', (t) => {
  const engine = bareEngine(t, { mapData: LEVEL_2, start: 'area-1' })

  // The gap from Area 2 to Area 4.
  assert.throws(() => engine.act({ type: 'drop', at: [55, 30] }), (e) => e instanceof DropError && e.message === 'the party knows of no area there')
})
