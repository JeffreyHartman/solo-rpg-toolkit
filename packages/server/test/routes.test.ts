/**
 * Tests for `Engine.routes`, which the map shows on a drag of the party token. Ported from
 * `tests/test_harness_routes.py`. The tests of the `drop` command come with ticket #157.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MapData } from '../src/mapstate.ts'
import type { Door } from '../src/state.ts'
import { pyCopy } from '../src/python.ts'
import { bareEngine } from './fixtures.ts'

/** Five 30 by 30 areas in a row, 10 apart, on a 10-unit grid. Every area but `end` starts explored. */
const ROW_MAP: MapData = {
  name: 'Row',
  areas: {
    gate: { name: 'Gatehouse', fog: 'explored', shape: [{ rect: [0, 0, 30, 30] }] },
    hall: { name: 'Long Hall', fog: 'explored', shape: [{ rect: [40, 0, 30, 30] }] },
    well: { name: 'Well Room', fog: 'explored', shape: [{ rect: [80, 0, 30, 30] }] },
    crypt: { name: 'Crypt', fog: 'explored', shape: [{ rect: [120, 0, 30, 30] }] },
    end: { name: 'Dead End', fog: 'known', shape: [{ rect: [160, 0, 30, 30] }] },
  },
  connections: [
    { id: 'gate-hall', a: 'gate', b: 'hall' },
    { id: 'hall-well', a: 'hall', b: 'well' },
    { id: 'well-crypt', a: 'well', b: 'crypt' },
    { id: 'crypt-end', a: 'crypt', b: 'end' },
  ],
}

/** `ROW_MAP` with a door on each connection named in `doors`. */
function withDoors(doors: Record<string, Door>): MapData {
  const mapData = pyCopy(ROW_MAP)
  for (const connection of mapData.connections ?? []) {
    const door = doors[connection.id]
    if (door) Object.assign(connection, { door, label: 'oak door' })
  }
  return mapData
}

test('the engine lists what a drop on each known area would run for the map to show', (t) => {
  const mapData = withDoors({ 'well-crypt': { state: 'closed' } })
  mapData.areas!.cellar = { name: 'Cellar', shape: [{ rect: [0, 40, 30, 30] }] }
  const engine = bareEngine(t, { mapData })

  assert.deepEqual(engine.routes(), {
    hall: { areas: ['gate', 'hall'], connections: ['gate-hall'] },
    well: { areas: ['gate', 'hall', 'well'], connections: ['gate-hall', 'hall-well'] },
    crypt: { refused: 'no open route leads to Crypt: the oak door is closed' },
    end: { refused: 'no open route leads to Dead End: the oak door is closed' },
  })
})

test('the engine lists no routes during combat', (t) => {
  const engine = bareEngine(t, { mapData: ROW_MAP, changes: { combat: { round: 1 } } })

  assert.deepEqual(engine.routes(), {})
})
