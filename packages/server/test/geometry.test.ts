/** Tests for `src/geometry.ts` against the values that the Python harness computed (`test/data/python-geometry.json`) for the maps of `test/data/maps.json`. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gap, innerPoint, layOut, LayoutError, toward, type Gap } from '../src/geometry.ts'
import { pyCos, pySin } from '../src/libm.ts'
import { pyHypot } from '../src/python.ts'
import type { ShapePart } from '../src/state.ts'
import type { Point } from '../src/state.ts'
import { MAPS, PYTHON_GEOMETRY } from './fixtures.ts'

const areas = Object.fromEntries(Object.values(MAPS).flatMap((m) => Object.entries(m.areas)))
const connections = Object.values(MAPS).flatMap((m) => m.connections)
const want = PYTHON_GEOMETRY as {
  inner: Record<string, Point>
  gap: Record<string, Gap>
  toward: [Point, Point, number, Point][]
  hypot: [number, number, number][]
  trig: [number, number, number][]
  lay_out: {
    size: [number, number]; fixed: Record<string, ShapePart[]>; free: string[]; connections: [string, string][]
    result?: Record<string, ShapePart[]>; error?: string
  }[]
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

test('pyHypot gives the value that math.hypot gives', () => {
  for (const [x, y, h] of want.hypot) assert.equal(pyHypot(x, y), h, `${x}, ${y}`)
})

test('pySin and pyCos give the values that math.sin and math.cos give', () => {
  for (const [x, sin, cos] of want.trig) assert.deepEqual([pySin(x), pyCos(x)], [sin, cos], `${x}`)
})

test('layOut gives the shapes that lay_out gives, or its LayoutError', () => {
  for (const [n, c] of want.lay_out.entries()) {
    if (c.error !== undefined) {
      assert.throws(() => layOut(c.size, c.fixed, c.free, c.connections), (e) => e instanceof LayoutError && e.message === c.error, `case ${n}`)
    } else {
      assert.deepEqual(layOut(c.size, c.fixed, c.free, c.connections), c.result, `case ${n}`)
    }
  }
})
