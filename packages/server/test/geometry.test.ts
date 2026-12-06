/** Tests for `src/geometry.ts` against the values that `test/data/python_geometry.py` computed for the maps of `test/data/maps.json`. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gap, innerPoint, toward, type Gap } from '../src/geometry.ts'
import type { Point } from '../src/state.ts'
import { MAPS, PYTHON_GEOMETRY } from './fixtures.ts'

const areas = Object.fromEntries(Object.values(MAPS).flatMap((m) => Object.entries(m.areas)))
const connections = Object.values(MAPS).flatMap((m) => m.connections)
const want = PYTHON_GEOMETRY as {
  inner: Record<string, Point>
  gap: Record<string, Gap>
  toward: [Point, Point, number, Point][]
}

test('innerPoint gives the point that Python gives for every area', () => {
  for (const [id, point] of Object.entries(want.inner)) assert.deepEqual(innerPoint(areas[id]!.shape!, 10), point, id)
})

test('gap gives the points that Python gives for every connection', () => {
  for (const c of connections) assert.deepEqual(gap(areas[c.a]!.shape!, areas[c.b]!.shape!, 10), want.gap[c.id], c.id)
})

test('toward gives the point that Python gives', () => {
  for (const [start, end, limit, point] of want.toward) assert.deepEqual(toward(start, end, limit), point)
})
