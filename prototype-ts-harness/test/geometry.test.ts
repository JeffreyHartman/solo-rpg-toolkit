/** Tests for `geometry.ts` against values that `mapgeometry.py` computed for the same maps (`test/data/python-geometry.json`). */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gap, inShape, innerPoint, round2 } from '../src/geometry.ts'
import type { Area } from '../src/state.ts'
import { HAND_MADE_MAP, LEVEL_2, PYTHON_GEOMETRY } from './fixtures.ts'

const areas = { ...(HAND_MADE_MAP.areas as Record<string, Area>), ...(LEVEL_2.areas as Record<string, Area>) }

test('round2 rounds as Python round(v, 2), half to even on the binary value', () => {
  for (const [v, want] of Object.entries(PYTHON_GEOMETRY.round as Record<string, number>)) assert.equal(round2(Number(v)), want, v)
})

test('innerPoint gives the point that Python gives for every shaped area', () => {
  for (const [id, want] of Object.entries(PYTHON_GEOMETRY.inner as Record<string, number[]>)) assert.deepEqual(innerPoint(areas[id]!.shape!, 10), want, id)
})

test('innerPoint is the box middle when that lies inside', () => {
  assert.deepEqual(innerPoint([{ rect: [10, 70, 40, 40] }], 10), [30, 90])
})

test('innerPoint of an L hall lies inside the hall', () => {
  const shape = areas['area-3']!.shape!
  assert.ok(inShape(shape, innerPoint(shape, 10)))
})

test('gap gives the points that Python gives for each connection of the hand-made map', () => {
  for (const c of HAND_MADE_MAP.connections as { id: string; a: string; b: string }[]) {
    const want = PYTHON_GEOMETRY[c.id]
    if (want) assert.deepEqual(gap(areas[c.a]!.shape!, areas[c.b]!.shape!, 10), want, c.id)
  }
})
