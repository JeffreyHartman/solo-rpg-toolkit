/**
 * Tests for stockers: the engine runs the stocking triggers of the stocker that a map names, only on that map. Ported
 * from `tests/test_harness_stockers.py`.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { IllegalActionError, PluginError, StockerError } from '../src/errors.ts'
import { pyCopy } from '../src/python.ts'
import { Registry, type Plugin } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { Engine } from '../src/engine.ts'
import type { Event } from '../src/state.ts'
import { areaRoll, encounterState, enter, makeEngine } from './flextale-fakes.ts'
import { HAND_MADE_MAP, makeCampaign, reopen, tempFolder, testPlugin } from './fixtures.ts'

function encounters(events: Event[]): Event[] {
  return events.filter((e) => e.type === 'flextale.encounter')
}

test('on a map with no stocker flextale rolls nothing on entry rest or backtrack', (t) => {
  const { engine } = makeEngine(t, [], { stocker: null }) // ScriptedDice runs out if anything rolls

  const events = enter(engine)
  events.push(...engine.act({ type: 'procedure', name: 'ose.rest' }))
  for (const to of ['start', 'area-2', 'start', 'area-2', 'start', 'area-2', 'start', 'area-2']) {
    events.push(...engine.act({ type: 'move', to }))
  }

  assert.deepEqual(encounters(events), [])
  assert.deepEqual(encounterState(engine).rolls, [])
})

const TOWN = {
  type: 'make_map', source: 'referee', map: 'town', name: 'Town', reason: 'a market town',
  size: [100, 40],
  areas: [
    { id: 'square', name: 'Square', shape: [{ rect: [0, 0, 30, 30] }] },
    { id: 'alley', name: 'Alley', shape: [{ rect: [50, 0, 30, 30] }] },
  ],
  connections: [{ id: 'square-alley', a: 'square', b: 'alley' }],
}

function walkIntoTheTown(engine: Engine): Event[] {
  engine.act({ type: 'place_party', map: 'town', area: 'square', reason: 'the party arrives' }, 'referee')
  return engine.act({ type: 'move', to: 'alley' })
}

test('a map that the referee made with flextale as its stocker rolls flextale encounters', (t) => {
  const { engine } = makeEngine(t, [3]) // no encounter
  engine.act({ ...TOWN, stocker: 'flextale' }, 'referee')

  const rolled = encounters(walkIntoTheTown(engine))

  assert.equal(rolled.length, 1)
  assert.equal(rolled[0]!.area, 'alley')
  assert.equal(areaRoll(engine)!.table, 'quickstart/hallway-encounter-a')
})

test('a map that the referee made gets the ruleset as its stocker so flextale rolls nothing on it', (t) => {
  const { engine } = makeEngine(t, [])
  engine.act(TOWN, 'referee')

  assert.deepEqual(encounters(walkIntoTheTown(engine)), [])
  assert.equal(engine.state().maps.town!.stocker, 'ose')
})

test('a map that the referee made has no stocker when the ruleset is not a stocker', (t) => {
  const campaign = makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['plain'] })
  const engine = reopen(campaign, new ScriptedDice([]), { plain: () => testPlugin('plain', 'ruleset') })

  engine.act(TOWN, 'referee')

  assert.equal(engine.state().maps.town!.stocker, null)
})

test('on a flextale map a rest rolls only the flextale encounter', (t) => {
  const facts = { 'ose.wandering_table': 'ose/wandering-generic', 'ose.wandering_interval': 1 }
  const { engine } = makeEngine(t, [1, 3], { facts }) // entry and rest roll no encounter; a wandering check runs out of dice

  enter(engine)
  const events = engine.act({ type: 'procedure', name: 'ose.rest' })

  assert.deepEqual(events.filter((e) => e.procedure === 'ose.wandering_check'), [])
  assert.deepEqual(encounters(events).map((e) => e.source), ['rest'])
})

test('set map changes the stocker and the next entry follows it', (t) => {
  const { engine } = makeEngine(t, [3]) // one roll: no encounter

  engine.act({ type: 'set_map', map: 'level-1', change: 'stocker', stocker: null, reason: 'a quiet hall' }, 'referee')
  const quiet = enter(engine, 'chamber')
  engine.act({ type: 'set_map', change: 'stocker', stocker: 'flextale', reason: 'it stirs' }, 'referee')
  engine.act({ type: 'move', to: 'start' })
  const rolled = enter(engine, 'area-2')

  assert.deepEqual(encounters(quiet), [])
  assert.deepEqual(encounters(rolled).map((e) => e.area), ['area-2'])
})

const UNREGISTERED: Record<string, unknown>[] = [
  { ...TOWN, stocker: 'nobody' },
  {
    type: 'make_map', source: 'generator', plugin: 'flextale', procedure: 'flextale.dungeon', map: 'dungeon',
    reason: 'a way down', params: { count: 1 }, stocker: 'nobody',
  },
  { type: 'set_map', change: 'stocker', stocker: 'nobody', reason: 'x' },
]
for (const command of UNREGISTERED) {
  test(`the engine refuses a stocker that is not registered and changes nothing [${command.type as string}/${command.source as string}]`, (t) => {
    const { engine } = makeEngine(t, [11]) // a make rolls one dead end
    const before = engine.state()

    assert.throws(() => engine.act(command, 'referee'), (e) => e instanceof StockerError && /nobody/.test(e.message))

    assert.deepEqual(engine.state(), before)
  })
}

test('a generator map has its generator as stocker unless the referee names another', (t) => {
  const { engine } = makeEngine(t, [11, 11]) // each make rolls one dead end
  const make = {
    type: 'make_map', source: 'generator', plugin: 'flextale', procedure: 'flextale.dungeon', reason: 'a way down', params: { count: 1 },
  }

  engine.act({ ...make, map: 'own' }, 'referee')
  engine.act({ ...make, map: 'none', stocker: null }, 'referee')

  const maps = engine.state().maps
  assert.deepEqual([maps.own!.stocker, maps.none!.stocker], ['flextale', null])
})

test('a settlement has no stocker', (t) => {
  const { engine } = makeEngine(t, [])

  engine.act({ ...TOWN, settlement: true }, 'referee')

  const { settlement, stocker } = engine.state().maps.town!
  assert.deepEqual({ settlement, stocker }, { settlement: true, stocker: null })
})

test('a dungeon map that becomes a settlement loses its stocker, and gets none back when it stops being one', (t) => {
  const { engine } = makeEngine(t, [])

  engine.act({ type: 'set_map', change: 'settlement', settlement: true, reason: 'the cult is gone' }, 'referee')
  const during = engine.state().maps['level-1']!
  engine.act({ type: 'set_map', change: 'settlement', settlement: false, reason: 'the cult is back' }, 'referee')
  const after = engine.state().maps['level-1']!

  assert.deepEqual([during.settlement, during.stocker], [true, null])
  assert.deepEqual([Object.hasOwn(after, 'settlement'), after.stocker], [false, null])
})

const STOCKED_SETTLEMENTS: Record<string, unknown>[] = [
  { ...TOWN, map: 'new-town', settlement: true, stocker: 'ose' },
  { type: 'set_map', map: 'town', change: 'stocker', stocker: 'ose', reason: 'x' },
]
for (const command of STOCKED_SETTLEMENTS) {
  test(`the engine refuses a stocker on a settlement and changes nothing [${command.type as string}]`, (t) => {
    const { engine } = makeEngine(t, [])
    engine.act({ ...TOWN, settlement: true }, 'referee')
    const before = engine.state()

    assert.throws(() => engine.act(command, 'referee'), (e) => e instanceof StockerError && /a settlement has no stocker/.test(e.message))

    assert.deepEqual(engine.state(), before)
  })
}

test('the engine refuses a settlement change that is not true or false', (t) => {
  const { engine } = makeEngine(t, [])

  assert.throws(
    () => engine.act({ type: 'set_map', change: 'settlement', reason: 'x' }, 'referee'),
    (e) => e instanceof IllegalActionError && /true or false/.test(e.message),
  )
})

test('the player view of a map says that it is a settlement', (t) => {
  const { engine } = makeEngine(t, [])
  engine.act({ ...TOWN, settlement: true }, 'referee')
  engine.act({ type: 'place_party', map: 'town', area: 'square', reason: 'the party arrives' }, 'referee')

  const { maps } = engine.playerState()

  assert.deepEqual([maps.town!.settlement, maps['level-1']!.settlement], [true, undefined])
})

/** A fake ruleset that is a stocker: each move on a map that names it emits a `counter.stocked` event. */
function countingStocker(): Plugin {
  return testPlugin('counter', 'ruleset', (registry, plugin) => {
    registry.addEvent('counter.stocked', 'broadcast', 'The counting stocker stocked an area.')
    registry.addStocker(plugin, {
      moved: (_state, event) => [{ type: 'counter.stocked', map: event.map, area: event.to, text: 'Stocked.' }],
    })
  })
}

test('a fake stocker runs only on the map that names it', (t) => {
  const stairs = { id: 'down', area: 'hall', label: 'stairs down', target: { map: 'below', area: 'gate' } }
  const below = { ...pyCopy(HAND_MADE_MAP), name: 'Below' }
  const campaign = makeCampaign(join(tempFolder(t), 'campaign'), {
    plugins: ['counter'], mapData: { ...pyCopy(HAND_MADE_MAP), stocker: 'counter', links: [stairs] }, start: 'gate',
    party: [{ name: 'Brannoc' }], extraMaps: { below },
  })
  const engine = reopen(campaign, new ScriptedDice([]), { counter: countingStocker })

  const above = engine.act({ type: 'move', to: 'hall' })
  const down = engine.act({ type: 'move', link: 'down' })
  const there = engine.act({ type: 'move', to: 'hall' })

  assert.deepEqual(above.filter((e) => e.type === 'counter.stocked').map((e) => e.area), ['hall'])
  assert.deepEqual([...down, ...there].filter((e) => e.type === 'counter.stocked'), [])
})

test('a plugin registers as a stocker only once', () => {
  const registry = new Registry()
  const plugin = testPlugin('counter', 'ruleset')
  registry.addStocker(plugin, {})

  assert.throws(() => registry.addStocker(plugin, {}), (e: Error) => e instanceof PluginError && /counter/.test(e.message))
})
