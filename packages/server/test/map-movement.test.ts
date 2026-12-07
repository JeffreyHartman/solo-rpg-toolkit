/**
 * Tests for where a step puts the party token. Ported from `tests/test_harness_map_movement.py`. The tests of the drop
 * come with #157.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { box, inShape, innerPoint } from '../src/geometry.ts'
import { partyToken } from '../src/mapstate.ts'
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
    type: 'make_map', source: 'generator', plugin: 'flextale', procedure: 'dungeon',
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
