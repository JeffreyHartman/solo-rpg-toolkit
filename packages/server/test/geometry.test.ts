/**
 * Tests for `src/geometry.ts` against saved values (`test/data/geometry.json`), for the maps of `test/data/maps.json`
 * and for made-up layouts. After a change that moves the areas of `layOut` on purpose, save its new results there.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gap, innerPoint, layOut, LayoutError, toward, type Gap } from '../src/geometry.ts'
import type { Point, ShapePart } from '../src/state.ts'
import { MAPS, GEOMETRY } from './fixtures.ts'

const areas = Object.fromEntries(Object.values(MAPS).flatMap((m) => Object.entries(m.areas)))
const connections = Object.values(MAPS).flatMap((m) => m.connections)
const want = GEOMETRY as {
  inner: Record<string, Point>
  gap: Record<string, Gap>
  toward: [Point, Point, number, Point][]
  lay_out: {
    size: [number, number]; fixed: Record<string, ShapePart[]>; free: string[]; connections: [string, string][]
    result?: Record<string, ShapePart[]>; error?: string
  }[]
}

test('innerPoint gives the saved point of every area', () => {
  for (const [id, point] of Object.entries(want.inner)) assert.deepEqual(innerPoint(areas[id]!.shape!, 10), point, id)
})

test('gap gives the saved points of every connection', () => {
  for (const c of connections) assert.deepEqual(gap(areas[c.a]!.shape!, areas[c.b]!.shape!, 10), want.gap[c.id], c.id)
})

test('toward gives the saved points', () => {
  for (const [start, end, limit, point] of want.toward) assert.deepEqual(toward(start, end, limit), point)
})

test('layOut gives the saved shapes of each case, or its LayoutError', () => {
  for (const [n, c] of want.lay_out.entries()) {
    if (c.error !== undefined) {
      assert.throws(() => layOut(c.size, c.fixed, c.free, c.connections), (e) => e instanceof LayoutError && e.message === c.error, `case ${n}`)
    } else {
      assert.deepEqual(layOut(c.size, c.fixed, c.free, c.connections), c.result, `case ${n}`)
    }
  }
})
