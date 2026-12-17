/**
 * Tests for the FlexTale `make` procedure, ported from `tests/test_harness_flextale.py`: a whole dungeon map rolled on
 * synthetic tables, through `make_map`.
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import type { Engine } from '../src/engine.ts'
import { FlextaleDataError, IllegalActionError } from '../src/errors.ts'
import { box, touches } from '../src/geometry.ts'
import { Registry } from '../src/registry.ts'
import type { Event, GameMap } from '../src/state.ts'
import { FlextalePlugin } from '../../../plugins/flextale/server/index.ts'
import { DEFAULT_TABLES, encounterState, makeEngine, writeTables } from './flextale-fakes.ts'
import { tempFolder } from './fixtures.ts'

/** The side of the square that one FlexTale piece fills, in map units. */
const CELL = 60

type Connection = { a: string; b: string; door?: Record<string, unknown> }

function make(engine: Engine, params: Record<string, unknown> = {}, facts?: Record<string, unknown>): [Event, GameMap] {
  const command: Record<string, unknown> = {
    type: 'make_map', source: 'generator', plugin: 'flextale', procedure: 'flextale.dungeon',
    map: 'dungeon', reason: 'The party finds a way down.', params,
  }
  if (facts) command.facts = facts
  const events = engine.act(command, 'referee')
  return [events[0]!, engine.state().maps.dungeon!]
}

function between(aMap: GameMap, a: string, b: string): Connection {
  const found = (aMap.connections as unknown as Connection[]).find((c) => (c.a === a && c.b === b) || (c.a === b && c.b === a))
  assert.ok(found, `no connection between ${a} and ${b}`)
  return found
}

/** The column and row of the square of `CELL` map units that holds the area. */
function square(aMap: GameMap, areaId: string): [number, number] {
  const [x0, y0, x1, y1] = box(aMap.areas[areaId]!.shape!)
  return [Math.floor((x0 + x1) / 2 / CELL), Math.floor((y0 + y1) / 2 / CELL)]
}

function kinds(aMap: GameMap): unknown {
  return (aMap.plugins.flextale as { kinds: unknown }).kinds
}

test('every name that flextale registers starts with flextale.', (t) => {
  const data = tempFolder(t)
  writeTables(data)
  const registry = new Registry()

  new FlextalePlugin(data).register(registry)

  const names = [
    ...Object.keys(registry.procedures), ...Object.keys(registry.outcomes), ...Object.keys(registry.cardRules),
    ...Object.keys(registry.judgmentCategories), ...Object.keys(registry.mapFacts), ...Object.keys(registry.rules),
    ...Object.keys(registry.commands), ...Object.keys(registry.stateDefaults),
    ...[...registry.makeProcedures.values()].map((m) => m.name),
    ...registry.settings.map((s) => s.section),
  ]
  assert.ok(names.length > 20)
  assert.deepEqual(names.filter((name) => !name.startsWith('flextale.') && name !== 'flextale'), [])
  assert.deepEqual(Object.keys(registry.stateDefaults), ['flextale'])
})

// `packages/server/src/character.ts` holds the OSE abilities, saves and character generation.
const OSE_CODE = /from '[^']*(plugins\/ose\/|src\/character\.ts)/

test('flextale imports no OSE code', () => {
  const folder = fileURLToPath(new URL('../../../plugins/flextale', import.meta.url))
  const files = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.ts'))

  const importing = files.filter((e) => OSE_CODE.test(readFileSync(join(e.parentPath, e.name), 'utf8'))).map((e) => e.name)

  assert.deepEqual(importing, [])
})

test('make rolls the asked number of areas from an entrance with doors', (t) => {
  const { engine } = makeEngine(t, [1, 1, 3])

  const [made, theMap] = make(engine, { count: 3 })

  assert.equal(made.entrance, 'area-1')
  assert.deepEqual(Object.keys(theMap.areas), ['area-1', 'area-2', 'area-3'])
  assert.deepEqual(Object.values(theMap.areas).map((a) => a.name), ['Area 1', 'Area 2', 'Area 3'])
  assert.deepEqual(theMap.source, { kind: 'generator', plugin: 'flextale', procedure: 'flextale.dungeon' })
  assert.ok(!('door' in between(theMap, 'area-1', 'area-2')))
  assert.deepEqual(between(theMap, 'area-2', 'area-3').door, { state: 'closed' })
  assert.deepEqual(new Set(Object.values(theMap.areas).map((a) => a.fog)), new Set(['hidden']))
})

test('the kind of each area is plugin only data of the map', (t) => {
  const { engine } = makeEngine(t, [1, 3, 11])

  const [, theMap] = make(engine, { count: 3 })

  assert.deepEqual(kinds(theMap), { 'area-1': 'hall', 'area-2': 'chamber', 'area-3': 'dead-end' })
  assert.ok(Object.values(theMap.areas).every((a) => !('kind' in a)))
})

test('at the count each open way out becomes a wall', (t) => {
  const { engine } = makeEngine(t, [13, 1])

  const [, theMap] = make(engine, { count: 2 })

  assert.equal(Object.keys(theMap.areas).length, 2)
  assert.deepEqual((theMap.connections as unknown as Connection[]).map((c) => [c.a, c.b]), [['area-1', 'area-2']])
})

test('make grows breadth first from the entrance', (t) => {
  const { engine } = makeEngine(t, [13, 1, 1, 1, 1])

  const [, theMap] = make(engine, { count: 5 })

  const [x, y] = square(theMap, 'area-1')
  assert.deepEqual(square(theMap, 'area-2'), [x, y - 1])
  assert.deepEqual(square(theMap, 'area-3'), [x - 1, y])
  assert.deepEqual(square(theMap, 'area-4'), [x + 1, y])
  assert.deepEqual(square(theMap, 'area-5'), [x, y - 2])
  between(theMap, 'area-2', 'area-5')
})

test('a map whose branches all end early is smaller than the count', (t) => {
  const { engine } = makeEngine(t, [1, 11])

  const [made, theMap] = make(engine)

  assert.equal(Object.keys(theMap.areas).length, 2)
  assert.equal(made.entrance, 'area-1')
})

test('a way into a space that an area fills becomes a wall', (t) => {
  const { engine } = makeEngine(t, [6, 5, 5, 5])

  const [, theMap] = make(engine)

  assert.equal(Object.keys(theMap.areas).length, 4)
  assert.equal(theMap.connections.length, 3)
})

test('connected areas touch inside the map bounds and others do not', (t) => {
  const { engine } = makeEngine(t, [6, 5, 5, 5])

  const [, theMap] = make(engine)

  const ids = Object.keys(theMap.areas)
  const linked = new Set((theMap.connections as unknown as Connection[]).map((c) => [c.a, c.b].sort().join('|')))
  for (const a of ids) {
    for (const b of ids) {
      if (a < b) assert.equal(touches(theMap.areas[a]!.shape!, theMap.areas[b]!.shape!, 0.5), linked.has(`${a}|${b}`), `${a} ${b}`)
    }
  }
  const [width, height] = theMap.size as [number, number]
  for (const area of Object.values(theMap.areas)) {
    const [x0, y0, x1, y1] = box(area.shape!)
    assert.ok(x0 >= 0 && y0 >= 0 && x1 <= width && y1 <= height)
  }
})

test('a piece with an obstacle rolls the obstacle table for a locked door', (t) => {
  const { engine } = makeEngine(t, [1, 15, 16, 6])

  const [, theMap] = make(engine, { count: 2 })

  assert.deepEqual(between(theMap, 'area-1', 'area-2').door, { state: 'locked' })
})

test('a trapped and locked door gets a hidden trap', (t) => {
  const { engine } = makeEngine(t, [1, 15, 11])

  const [, theMap] = make(engine, { count: 2 })

  const door = between(theMap, 'area-1', 'area-2').door as { state: string; trap: { state: string; resets: boolean } }
  assert.equal(door.state, 'locked')
  assert.equal(door.trap.state, 'hidden')
  assert.equal(door.trap.resets, false)
})

test('an obstacle that is no door leaves an open way', (t) => {
  const { engine } = makeEngine(t, [1, 15, 1])

  const [, theMap] = make(engine, { count: 2 })

  assert.ok(!('door' in between(theMap, 'area-1', 'area-2')))
})

test('a roll again result rolls the piece again', (t) => {
  const { engine } = makeEngine(t, [17, 11])

  const [, theMap] = make(engine)

  assert.deepEqual(kinds(theMap), { 'area-1': 'dead-end' })
})

test('with down the area farthest from the entrance holds a stairs down link with no target', (t) => {
  const { engine } = makeEngine(t, [7, 1, 11, 1])

  const [, theMap] = make(engine, { count: 4, down: true })

  assert.deepEqual(theMap.links, [{ id: 'stairs-down', area: 'area-4', label: 'stairs down', target: null }])
})

test('without down the map has no link', (t) => {
  const { engine } = makeEngine(t, [1, 1])

  const [, theMap] = make(engine, { count: 2 })

  assert.deepEqual(theMap.links, [])
})

test('the difficulty context fact picks the map table', (t) => {
  const tables = { ...DEFAULT_TABLES, 'map-generator-c': [[1, 20, 'Dead end chamber']] as [number, number, string][] }
  const { engine } = makeEngine(t, [1], { tables })

  const [, theMap] = make(engine, {}, { 'flextale.difficulty_context': 'C' })

  assert.deepEqual(kinds(theMap), { 'area-1': 'dead-end' })
  assert.deepEqual(theMap.facts, { 'flextale.difficulty_context': 'C' })
})

test('make needs a count of one or more', (t) => {
  const { engine } = makeEngine(t, [1])

  assert.throws(() => make(engine, { count: 0 }), (e) => e instanceof IllegalActionError && /count/.test(e.message))
})

test('missing tables raise an error naming the import command', (t) => {
  const { engine } = makeEngine(t, [1], { drop: ['map-generator-a'] })

  assert.throws(() => make(engine), (e) => e instanceof FlextaleDataError && /solo-flextale-import/.test(e.message))
  assert.ok(!('dungeon' in engine.state().maps))
})

test('the party enters a made map and its first entry rolls the encounter of the area kind', (t) => {
  const { engine } = makeEngine(t, [1, 3, 3, 1])
  make(engine, { count: 2 })
  engine.act({ type: 'place_party', map: 'dungeon', area: 'area-1', reason: 'They climb down.' }, 'referee')

  const events = engine.act({ type: 'move', to: 'area-2' })

  const encounters = events.filter((e) => e.type === 'flextale.encounter')
  assert.equal(encounters.length, 1)
  assert.deepEqual([encounters[0]!.area, encounters[0]!.source], ['area-2', 'new area'])
  assert.equal(encounterState(engine).current!.table, 'quickstart/chamber-encounter-a')
})

test('flextale offers no explore action of its own', (t) => {
  const { engine } = makeEngine(t, [])

  assert.deepEqual(engine.availableActions().filter((a) => (a.command as { type: string }).type === 'explore'), [])
})
