/**
 * Tests for the generator `make` contract, ported from `tests/test_harness_generators.py`: a plugin registers a `make`
 * procedure, and `make_map` with source `generator` runs it and stores the map it returns.
 *
 * `Burrow` is a fake generator. Its `warren` procedure lays a chain of dens and records what it was called with.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { IllegalActionError, PluginError } from '../src/errors.ts'
import { pyDict, type PyValue } from '../src/python.ts'
import { Registry, type MakeRequest } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { CampaignSettings } from '../src/settings.ts'
import type { Event } from '../src/state.ts'
import { makeCampaign, NO_WANDERING_PLUGINS, reopen, tempFolder, testPlugin, one } from './fixtures.ts'

function warren(request: MakeRequest): Record<string, unknown> {
  const rooms = request.params.rooms as number
  const depth = request.dice.roll(1, 6)
  const areas = pyDict<Record<string, unknown>>()
  for (let i = 1; i <= rooms; i++) areas[`den-${i}`] = { name: `Den ${i}`, shape: [{ rect: [i * 20, 0, 20, 20] }] }
  if (request.params.loose) delete areas['den-1']!.shape
  const connections: Record<string, unknown>[] = []
  for (let i = 1; i < rooms; i++) connections.push({ id: `tunnel-${i}`, a: `den-${i}`, b: `den-${i + 1}` })
  if (request.params.broken) connections.push({ id: 'tunnel-x', a: 'den-1', b: 'nowhere' })
  const links = request.params.hatch ? [{ id: 'hatch', area: 'den-1', label: 'hatch' }] : []
  const settings = request.settings as CampaignSettings
  return {
    map: {
      name: 'The Warren',
      links,
      size: [20 * rooms + 20, 40],
      areas,
      connections,
      plugins: { burrow: { depth, facts: request.facts, dug_by: settings.get('burrow', 'digger', 'nobody') } },
    },
    entrance: request.params.entrance || 'den-1',
  }
}

const WARREN_PARAMS = pyDict([
  ['rooms', pyDict<PyValue>([['type', 'integer'], ['label', 'Rooms'], ['default', 2]])],
  ['loose', pyDict<PyValue>([['type', 'boolean'], ['label', 'Leave the first den unshaped'], ['default', false]])],
  ['broken', pyDict<PyValue>([['type', 'boolean'], ['label', 'Dig a tunnel to nowhere'], ['default', false]])],
  ['entrance', pyDict<PyValue>([['type', 'string'], ['label', 'Entrance'], ['default', '']])],
  ['hatch', pyDict<PyValue>([['type', 'boolean'], ['label', 'Dig a hatch that leads to no map yet'], ['default', false]])],
])

const burrow = () => testPlugin('burrow', 'module', (registry, plugin) => {
  registry.addMapFact(plugin, 'burrow.softness', 3, 'How soft the earth is.')
  registry.addMakeProcedure(plugin, 'burrow.warren', warren, { label: 'Dig a warren', params: WARREN_PARAMS })
})

function engineFor(t: TestContext): Engine {
  const root = makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['ose', 'burrow'] })
  return reopen(root, new ScriptedDice([4, 4, 4]), { ...NO_WANDERING_PLUGINS, burrow })
}

function dig(engine: Engine, changes: Record<string, unknown> = {}): Event[] {
  const command = {
    type: 'make_map', source: 'generator', plugin: 'burrow', procedure: 'burrow.warren', map: 'warren',
    reason: 'The party hears scratching below.', ...changes,
  }
  return engine.act(command, 'referee')
}

function refusal(engine: Engine, changes: Record<string, unknown> = {}): string {
  const before = engine.state()
  let message = ''
  assert.throws(() => dig(engine, changes), (e) => {
    message = (e as Error).message
    return e instanceof IllegalActionError
  })
  assert.deepEqual(engine.state(), before)
  return message
}

test('a map from a module that is not a stocker gets the ruleset as its stocker', (t) => {
  const engine = engineFor(t)

  dig(engine)

  assert.equal(engine.state().maps.warren!.stocker, 'ose')
})

test('make map stores the map of a make procedure with source generator', (t) => {
  const engine = engineFor(t)
  const events = dig(engine, { params: { rooms: 3 } })

  const state = engine.state()
  const made = state.maps.warren!
  assert.equal(state.active_map, 'level-1')
  assert.equal(made.fog, 'hidden')
  assert.deepEqual(made.source, { kind: 'generator', plugin: 'burrow', procedure: 'burrow.warren' })
  assert.equal(made.name, 'The Warren')
  assert.deepEqual(Object.keys(made.areas), ['den-1', 'den-2', 'den-3'])
  assert.deepEqual(new Set(Object.values(made.areas).map((a) => a.fog)), new Set(['hidden']))
  assert.equal((made.plugins.burrow as { depth: number }).depth, 4)
  const madeEvent = one(events)
  assert.deepEqual([madeEvent.type, madeEvent.map, madeEvent.entrance, madeEvent.source], ['map_made', 'warren', 'den-1', 'generator'])
  assert.equal(madeEvent.hidden, true)
})

test('make map refuses facts that are not an object', (t) => {
  const engine = engineFor(t)

  assert.throws(() => dig(engine, { facts: 'x' }), {
    name: 'IllegalActionError', message: `facts must be an object of map facts, such as {"ose.dungeon_level": 2}, got 'x'`,
  })
})

test('a make procedure gets the map facts with their defaults and the campaign settings', (t) => {
  const engine = engineFor(t)
  dig(engine, { facts: { dungeon_level: 2 } })

  const made = engine.state().maps.warren!
  const plugin = made.plugins.burrow as { facts: Record<string, unknown>; dug_by: string }
  assert.deepEqual([plugin.facts['burrow.softness'], plugin.facts.dungeon_level], [3, 2])
  assert.equal(plugin.dug_by, 'nobody')
  assert.deepEqual(made.facts, { dungeon_level: 2 })
})

test('a generator link with no target is stored with target none', (t) => {
  const engine = engineFor(t)
  dig(engine, { params: { hatch: true } })

  assert.deepEqual(engine.state().maps.warren!.links, [{ id: 'hatch', area: 'den-1', label: 'hatch', target: null }])
})

test('make map with a generator takes a name that overrides the made one', (t) => {
  const engine = engineFor(t)
  dig(engine, { name: 'The Mole Halls' })

  assert.equal(engine.state().maps.warren!.name, 'The Mole Halls')
})

test('the parameters of a make procedure are checked against its schema', (t) => {
  const engine = engineFor(t)

  assert.ok(refusal(engine, { params: { depth: 2 } }).includes("no parameter 'depth'"))
  assert.ok(refusal(engine, { params: { rooms: 'many' } }).includes('rooms must be a whole number'))
  assert.ok(refusal(engine, { params: { rooms: 1e21 } }).includes('rooms must be a whole number, got 1e+21'))
  assert.ok(refusal(engine, { params: { loose: 'yes' } }).includes('loose must be true or false'))
})

test('make map refuses an unknown generator or procedure and names the known ones', (t) => {
  const engine = engineFor(t)

  assert.ok(refusal(engine, { plugin: 'mole' }).includes('burrow/burrow.warren'))
  assert.ok(refusal(engine, { procedure: 'burrow.tunnel' }).includes('burrow/burrow.warren'))
})

test('the engine refuses a generator map that fails the structure check', (t) => {
  const engine = engineFor(t)
  const message = refusal(engine, { params: { broken: true } })

  assert.ok(message.includes('nowhere'))
  assert.ok(!('warren' in engine.state().maps))
})

test('the engine refuses a generator map whose entrance is not an area', (t) => {
  assert.ok(refusal(engineFor(t), { params: { entrance: 'den-9' } }).includes('entrance'))
})

test('the engine lays out an area of a generator map with no shape', (t) => {
  const engine = engineFor(t)
  const made = one(dig(engine, { params: { loose: true } }))

  assert.deepEqual(made.laid_out, ['den-1'])
  assert.ok(engine.state().maps.warren!.areas['den-1']!.shape)
})

test('the party can be placed at the entrance of a generator map', (t) => {
  const engine = engineFor(t)
  dig(engine)
  engine.act({ type: 'place_party', map: 'warren', area: 'den-1', reason: 'They climb down.' }, 'referee')

  assert.equal(engine.state().active_map, 'warren')
})

test('the engine lists each make procedure with its parameters', (t) => {
  const maker = one(engineFor(t).makeProcedures())

  assert.deepEqual([maker.plugin, maker.procedure, maker.label], ['burrow', 'burrow.warren', 'Dig a warren'])
  assert.deepEqual((maker.params as unknown[])[0], { name: 'rooms', type: 'integer', label: 'Rooms', default: 2, required: false })
})

test('only a module registers a make procedure', () => {
  const ruleset = testPlugin('rules', 'ruleset')

  assert.throws(() => new Registry().addMakeProcedure(ruleset, 'warren', warren), (e) => e instanceof PluginError && e.message.includes('only a module'))
})

test('make procedures whose plugin and name join to the same text are two procedures, as Python keys them by a tuple', () => {
  const registry = new Registry()
  registry.addMakeProcedure(testPlugin('a/b', 'module'), 'c', warren)
  registry.addMakeProcedure(testPlugin('a', 'module'), 'b/c', warren)

  assert.deepEqual([...registry.makeProcedures.values()].map((maker) => [maker.plugin, maker.name]), [['a/b', 'c'], ['a', 'b/c']])
  assert.throws(() => registry.addMakeProcedure(testPlugin('a', 'module'), 'b/c', warren), (e) =>
    e instanceof PluginError && e.message === "make procedure 'a/b/c' is already registered")
})
