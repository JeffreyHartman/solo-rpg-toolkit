/** Tests for the Referee tool `set_map`, run through the scripted Referee and `Engine.act`. Ported from `tests/test_harness_set_map.py`. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import type { MapData } from '../src/mapstate.ts'
import { pyDict } from '../src/python.ts'
import { Call } from '../src/referee/scripted.ts'
import type { Registry, Plugin } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { Event, GameMap } from '../src/state.ts'
import { bareEngine, HAND_MADE_MAP, one, refereeTurn } from './fixtures.ts'

const SET_MAP = 'mcp__engine__set_map'

function copied<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

const LEVEL_1: MapData = { ...copied(HAND_MADE_MAP), links: [{ id: 'stairs-down', area: 'crypt', label: 'stairs down', target: null }] }
const LEVEL_2: MapData = {
  name: 'Lower Vaults',
  size: [100, 40],
  areas: {
    landing: { name: 'Landing', shape: [{ rect: [0, 0, 30, 30] }] },
    vault: { name: 'Vault', shape: [{ rect: [50, 0, 30, 30] }] },
  },
  connections: [{ id: 'landing-vault', a: 'landing', b: 'vault' }],
}

type Register = (registry: Registry, plugin: Plugin) => void
const bare: Register = () => {}

/** An engine on `LEVEL_1`, with the party in `start` and a hidden `LEVEL_2`. */
function makeEngine(t: TestContext, register: Register = bare, dice: number[] = [], start = 'gate', mapData: MapData = LEVEL_1): Engine {
  return bareEngine(t, { mapData, start, extraMaps: { 'level-2': LEVEL_2 }, dice: new ScriptedDice(dice) }, register)
}

function mapOf(engine: Engine, mapId = 'level-1'): GameMap {
  return engine.state().maps[mapId]!
}

function shown(events: Event[]): Event[] {
  return events.filter((e) => !e.hidden)
}

function actionIds(engine: Engine): Set<string> {
  return new Set(engine.availableActions().map((a) => a.id))
}

test('a scripted referee sets the fog of an area to known with a card that names it', async (t) => {
  const engine = makeEngine(t)

  const result = one(await refereeTurn(engine, Call(SET_MAP, { change: 'fog', area: 'crypt', fog: 'known', reason: 'A rumor names the crypt.' })))

  assert.ok(result.ok, result.error)
  assert.equal(mapOf(engine).areas.crypt!.fog, 'known')
  const card = one(shown(result.events))
  assert.ok((card.text as string).includes('Crypt'))
  assert.equal(card.reason, 'A rumor names the crypt.')
})

test('the engine refuses a set map call with no reason', async (t) => {
  const engine = makeEngine(t)

  const result = one(await refereeTurn(engine, Call(SET_MAP, { change: 'fog', area: 'crypt', fog: 'known', reason: ' ' })))

  assert.ok(!result.ok)
  assert.ok(result.error!.includes('reason'))
  assert.equal(mapOf(engine).areas.crypt!.fog, 'hidden')
})

test('the engine refuses to hide an explored area and allows it for a known one', async (t) => {
  const engine = makeEngine(t)
  await refereeTurn(engine, Call(SET_MAP, { change: 'fog', area: 'crypt', fog: 'known', reason: 'rumor' }))

  const [explored, known] = await refereeTurn(
    engine,
    Call(SET_MAP, { change: 'fog', area: 'gate', fog: 'hidden', reason: 'forget it' }),
    Call(SET_MAP, { change: 'fog', area: 'crypt', fog: 'hidden', reason: 'the rumor was false' }),
  )

  assert.ok(!explored!.ok && explored!.error!.includes('explored'))
  assert.equal(mapOf(engine).areas.gate!.fog, 'explored')
  assert.ok(known!.ok)
  assert.equal(mapOf(engine).areas.crypt!.fog, 'hidden')
  assert.deepEqual(shown(known!.events), [])
})

test('a map that becomes known shows a card that names the map', async (t) => {
  const engine = makeEngine(t)

  const result = one(await refereeTurn(engine, Call(SET_MAP, { map: 'level-2', change: 'fog', fog: 'known', reason: 'A map of the vaults turns up.' })))

  assert.equal(mapOf(engine, 'level-2').fog, 'known')
  const card = one(shown(result.events))
  assert.ok((card.text as string).includes('Lower Vaults'))
})

test('an area of a hidden map that becomes known shows no card', async (t) => {
  const engine = makeEngine(t)

  const result = one(await refereeTurn(engine, Call(SET_MAP, {
    map: 'level-2', change: 'fog', area: 'vault', fog: 'known', reason: 'The Referee notes the vault.',
  })))

  assert.equal(mapOf(engine, 'level-2').areas.vault!.fog, 'known')
  assert.deepEqual(shown(result.events), [])
})

test('an area set to explored shows no card', async (t) => {
  const engine = makeEngine(t)

  const result = one(await refereeTurn(engine, Call(SET_MAP, { change: 'fog', area: 'crypt', fog: 'explored', reason: 'seen' })))

  assert.equal(mapOf(engine).areas.crypt!.fog, 'explored')
  assert.deepEqual(shown(result.events), [])
})

test('the engine refuses a fog the map or the area cannot have', async (t) => {
  const engine = makeEngine(t)

  const [onMap, onArea] = await refereeTurn(
    engine,
    Call(SET_MAP, { change: 'fog', fog: 'explored', reason: 'x' }),
    Call(SET_MAP, { change: 'fog', area: 'crypt', fog: 'foggy', reason: 'x' }),
  )

  assert.ok(!onMap!.ok && !onArea!.ok)
})

test('the engine refuses to hide the map the party is on', async (t) => {
  const engine = makeEngine(t)

  const result = one(await refereeTurn(engine, Call(SET_MAP, { change: 'fog', fog: 'hidden', reason: 'x' })))

  assert.ok(!result.ok && result.error!.includes('the party is on it'))
  assert.equal(engine.state().maps[engine.state().active_map!]!.fog, 'known')
})

test('a scripted referee sets a map fact and the record of a map with no card', async (t) => {
  const engine = makeEngine(t)

  const [fact, record, cleared] = await refereeTurn(
    engine,
    Call(SET_MAP, { change: 'fact', key: 'ose.dungeon_level', value: 2, reason: 'deeper than thought' }),
    Call(SET_MAP, { map: 'level-2', change: 'record', record: 'Lower Vaults', reason: 'a place record' }),
    Call(SET_MAP, { change: 'record', record: 'Old Keep', reason: 'a place record' }),
  )

  assert.ok(fact!.ok && record!.ok && cleared!.ok)
  assert.equal(mapOf(engine).facts['ose.dungeon_level'], 2)
  assert.equal(mapOf(engine, 'level-2').record, 'Lower Vaults')
  assert.equal(mapOf(engine).record, 'Old Keep')
  assert.ok([fact, record, cleared].every((r) => shown(r!.events).length === 0))
})

test('the record of a map can be cleared and a fact needs a key', async (t) => {
  const engine = makeEngine(t)

  const [, cleared, noKey] = await refereeTurn(
    engine,
    Call(SET_MAP, { change: 'record', record: 'Old Keep', reason: 'a place record' }),
    Call(SET_MAP, { change: 'record', record: null, reason: 'the record is gone' }),
    Call(SET_MAP, { change: 'fact', value: 2, reason: 'x' }),
  )

  assert.ok(cleared!.ok)
  assert.equal(mapOf(engine).record, null)
  assert.ok(!noKey!.ok)
})

/** A fake ruleset that registers itself as a stocker with no stocking triggers. */
const stockingRuleset: Register = (registry, plugin) => registry.addStocker(plugin, {})

test('a scripted referee sets a registered stocker and then none', async (t) => {
  const engine = makeEngine(t, stockingRuleset)

  const [named, cleared] = await refereeTurn(
    engine,
    Call(SET_MAP, { map: 'level-2', change: 'stocker', stocker: 'bare', reason: 'a themed dungeon' }),
    Call(SET_MAP, { change: 'stocker', stocker: null, reason: 'a quiet keep' }),
  )

  assert.ok(named!.ok && cleared!.ok)
  assert.equal(mapOf(engine, 'level-2').stocker, 'bare')
  assert.equal(mapOf(engine).stocker, null)
  assert.deepEqual(shown(named!.events), [])
})

test('the engine refuses a stocker that is not registered', async (t) => {
  const engine = makeEngine(t)

  const result = one(await refereeTurn(engine, Call(SET_MAP, { change: 'stocker', stocker: 'bare', reason: 'x' })))

  assert.ok(!result.ok)
  assert.ok(result.error!.includes('stocker'))
  assert.equal(mapOf(engine).stocker ?? null, null)
})

test('a scripted referee adds a hidden area with a connection and the party can walk there', async (t) => {
  const engine = makeEngine(t, bare, [], 'hall')

  const result = one(await refereeTurn(engine, Call(SET_MAP, {
    change: 'add_area', reason: 'A tunnel opens behind the hall.',
    area: { id: 'tunnel', name: 'Tunnel', terrain: 'cavern', shape: [{ rect: [130, 40, 20, 20] }] },
    connections: [{ id: 'hall-tunnel', a: 'hall', b: 'tunnel', label: 'crack' }],
  })))

  assert.ok(result.ok, result.error)
  assert.equal(mapOf(engine).areas.tunnel!.fog, 'hidden')
  assert.deepEqual(shown(result.events), [])
  assert.ok(actionIds(engine).has('move:tunnel'))
  engine.act({ type: 'move', to: 'tunnel' })
  assert.equal(mapOf(engine).areas.tunnel!.fog, 'explored')
})

test('the engine lays out a new area with no shape on a map with a size', async (t) => {
  const engine = makeEngine(t)

  const result = one(await refereeTurn(engine, Call(SET_MAP, {
    map: 'level-2', change: 'add_area', reason: 'a side room',
    area: { id: 'cell', name: 'Cell' },
    connections: [{ id: 'vault-cell', a: 'vault', b: 'cell' }],
  })))

  assert.ok(result.ok, result.error)
  assert.ok(mapOf(engine, 'level-2').areas.cell!.shape)
})

test('the engine refuses a new area that breaks the structure and names each problem', async (t) => {
  const engine = makeEngine(t)

  const result = one(await refereeTurn(engine, Call(SET_MAP, {
    change: 'add_area', reason: 'x',
    area: { id: 'hall', name: '', shape: [{ rect: [0, 0, 0, 5] }] },
    connections: [{ id: 'gate-hall', a: 'hall', b: 'moon' }],
  })))

  assert.ok(!result.ok)
  for (const words of ["area id 'hall'", 'needs a name', 'bad shape', "'gate-hall' is used twice", "'moon'"]) {
    assert.ok(result.error!.includes(words), words)
  }
  assert.equal(mapOf(engine).areas.hall!.name, 'Long Hall')
})

test('a new area that the player can see shows a card', async (t) => {
  const engine = makeEngine(t)

  const result = one(await refereeTurn(engine, Call(SET_MAP, {
    change: 'add_area', reason: 'The quake opens a chasm.',
    area: { id: 'chasm', name: 'Chasm', fog: 'known', shape: [{ rect: [0, 0, 30, 30] }] },
  })))

  const card = one(shown(result.events))
  assert.ok((card.text as string).includes('Chasm'))
})

test('a link with no target gets a target and the party then takes it to the new map', async (t) => {
  const engine = makeEngine(t, bare, [], 'crypt')
  const woke = engine.act({ type: 'move', link: 'stairs-down' })

  const result = one(await refereeTurn(engine, Call(SET_MAP, {
    change: 'link_target', link: 'stairs-down', target: { map: 'level-2', area: 'landing' }, reason: 'The stairs lead to the vaults.',
  })))
  engine.act({ type: 'move', link: 'stairs-down' })

  assert.deepEqual(woke.map((e) => e.type), ['wake'])
  assert.ok(result.ok, result.error)
  assert.deepEqual(shown(result.events), [])
  const state = engine.state()
  assert.deepEqual([state.active_map, state.maps['level-2']!.tokens[0]!.area], ['level-2', 'landing'])
})

test('the engine refuses a link target that names no area or no link', async (t) => {
  const engine = makeEngine(t)

  const [noArea, noLink] = await refereeTurn(
    engine,
    Call(SET_MAP, { change: 'link_target', link: 'stairs-down', target: { map: 'level-2', area: 'moon' }, reason: 'x' }),
    Call(SET_MAP, { change: 'link_target', link: 'rope', target: null, reason: 'x' }),
  )

  assert.ok(!noArea!.ok && noArea!.error!.includes("'moon'"))
  assert.ok(!noLink!.ok && noLink!.error!.includes("'rope'"))
  assert.equal(mapOf(engine).links[0]!.target, null)
})

test('a scripted referee adds a link and a return link and the party takes both', async (t) => {
  const engine = makeEngine(t)

  const [there, back] = await refereeTurn(
    engine,
    Call(SET_MAP, {
      change: 'add_link', reason: 'A trapdoor in the gatehouse.',
      link: { id: 'trapdoor', area: 'gate', label: 'iron trapdoor', target: { map: 'level-2', area: 'vault' } },
    }),
    Call(SET_MAP, {
      map: 'level-2', change: 'add_link', reason: 'The way back up.',
      link: { id: 'ladder', area: 'vault', label: 'ladder', target: { map: 'level-1', area: 'gate' } },
    }),
  )
  engine.act({ type: 'move', link: 'trapdoor' })
  engine.act({ type: 'move', link: 'ladder' })

  assert.ok(there!.ok && back!.ok, `${there!.error} ${back!.error}`)
  assert.match(readFileSync(engine.paths.refereeLog(1), 'utf8'), /In Gatehouse, an iron trapdoor appears\./)
  assert.equal(engine.state().active_map, 'level-1')
  assert.equal(mapOf(engine, 'level-2').areas.vault!.fog, 'explored')
})

const withHours: Register = (registry, plugin) => registry.setTimeUnits(plugin, pyDict([['hour', { label: 'hour', seconds: 3600 }]]))

test('a scripted referee adds a link with a time, changes the time and clears it', async (t) => {
  const engine = makeEngine(t, withHours)
  const road = { id: 'road', area: 'gate', label: 'road', target: { map: 'level-2', area: 'vault' } }
  const label = () => engine.availableActions().find((a) => a.id === 'link:road')!.label
  const change = async (args: object) => assert.ok(one(await refereeTurn(engine, Call(SET_MAP, { reason: 'The road.', ...args }))).ok)

  await change({ change: 'add_link', link: { ...road, time: { amount: 4, unit: 'hour' } } })
  assert.equal(label(), 'Take the road (4 hours)')

  await change({ change: 'link_time', link: 'road', time: { amount: 48, unit: 'hour' } })
  assert.equal(label(), 'Take the road (2 days)')

  await change({ change: 'link_time', link: 'road', time: null })
  assert.equal(label(), 'Take the road')
  assert.deepEqual(mapOf(engine).links[1], road)
  assert.match(readFileSync(engine.paths.refereeLog(1), 'utf8'), /The road now takes 2 days\.[^]*The road now takes no time\./)
})

test('the engine refuses a link time that is not a positive amount of a time unit', async (t) => {
  const engine = makeEngine(t, withHours)
  const refusals: [unknown, string][] = [
    [{ amount: -4, unit: 'hour' }, 'positive'], [{ amount: 0, unit: 'hour' }, 'positive'], [{ amount: 1.5, unit: 'hour' }, 'whole number'],
    [{ amount: 1, unit: 'moon' }, "no time unit 'moon'"], [4, '{amount, unit}'],
  ]

  for (const [time, words] of refusals) {
    for (const change of [
      { change: 'link_time', link: 'stairs-down', time },
      { change: 'add_link', link: { id: 'road', area: 'gate', label: 'road', time } },
    ]) {
      const result = one(await refereeTurn(engine, Call(SET_MAP, { ...change, reason: 'x' })))
      assert.ok(!result.ok && result.error!.includes(words), result.error ?? 'accepted')
    }
  }

  assert.deepEqual(mapOf(engine).links, LEVEL_1.links)
})

test('the engine refuses a new link that breaks the structure', async (t) => {
  const engine = makeEngine(t)

  const result = one(await refereeTurn(engine, Call(SET_MAP, {
    change: 'add_link', reason: 'x', link: { id: 'stairs-down', area: 'moon', label: '', target: { map: 'level-9', area: 'x' } },
  })))

  assert.ok(!result.ok)
  for (const words of ["'stairs-down' is used twice", 'needs a label', "'moon'", "'level-9'"]) assert.ok(result.error!.includes(words), words)
  assert.equal(mapOf(engine).links.length, 1)
})

test('a removed link is gone from the available actions and from the map', async (t) => {
  const engine = makeEngine(t, bare, [], 'crypt')
  assert.ok(actionIds(engine).has('link:stairs-down'))

  const result = one(await refereeTurn(engine, Call(SET_MAP, { change: 'remove_link', link: 'stairs-down', reason: 'The stairs collapse.' })))

  assert.ok(result.ok, result.error)
  assert.ok(!actionIds(engine).has('link:stairs-down'))
  assert.deepEqual(mapOf(engine).links, [])
  assert.deepEqual(shown(result.events), [])
})

test('a door change in the area of the party shows a card', async (t) => {
  const engine = makeEngine(t)

  const result = one(await refereeTurn(engine, Call(SET_MAP, {
    change: 'door', connection: 'gate-hall', door: { state: 'closed' }, reason: 'The east door slams shut.',
  })))

  assert.ok(result.ok, result.error)
  assert.deepEqual(mapOf(engine).connections[0]!.door, { state: 'closed' })
  const card = one(shown(result.events))
  assert.ok((card.text as string).includes('east arch'))
  assert.equal(card.reason, 'The east door slams shut.')
})

test('a door change in another area shows no card', async (t) => {
  const engine = makeEngine(t)

  const result = one(await refereeTurn(engine, Call(SET_MAP, {
    change: 'door', connection: 'hall-crypt', door: { state: 'locked' }, reason: 'The cult bars the crypt.',
  })))

  assert.ok(result.ok, result.error)
  assert.deepEqual(mapOf(engine).connections[1]!.door, { state: 'locked' })
  assert.deepEqual(shown(result.events), [])
})

test('a door change that the player cannot see shows no card in the area of the party', async (t) => {
  const engine = makeEngine(t)
  await refereeTurn(engine, Call(SET_MAP, { change: 'door', connection: 'gate-hall', door: { state: 'closed' }, reason: 'x' }))

  const [trap, secret] = await refereeTurn(
    engine,
    Call(SET_MAP, { change: 'door', connection: 'gate-hall', door: { trap: { state: 'hidden', text: 'darts' } }, reason: 'A dart trap.' }),
    Call(SET_MAP, {
      map: 'level-1', change: 'add_link', reason: 'x',
      link: { id: 'panel', area: 'gate', label: 'panel', target: null, door: { state: 'closed', secret: 'hidden' } },
    }),
  )
  const locked = one(await refereeTurn(engine, Call(SET_MAP, { change: 'door', link: 'panel', door: { state: 'locked' }, reason: 'x' })))
  const opened = one(await refereeTurn(engine, Call(SET_MAP, { change: 'door', connection: 'gate-hall', door: { state: 'open' }, reason: 'x' })))

  assert.deepEqual(mapOf(engine).connections[0]!.door, { state: 'open', trap: { state: 'hidden', text: 'darts' } })
  assert.deepEqual(shown(trap!.events), [])
  assert.ok(secret!.ok, secret!.error)
  assert.deepEqual(shown(locked.events), [])
  const card = one(shown(opened.events))
  assert.deepEqual(card.door, { state: 'open' })
})

test('a door field set to null is cleared and a null door leaves an open way', async (t) => {
  const engine = makeEngine(t)
  await refereeTurn(engine, Call(SET_MAP, { change: 'door', connection: 'hall-crypt', door: { state: 'closed', secret: 'hidden' }, reason: 'x' }))

  const [found, gone] = await refereeTurn(
    engine,
    Call(SET_MAP, { change: 'door', connection: 'hall-crypt', door: { secret: null }, reason: 'x' }),
    Call(SET_MAP, { change: 'door', connection: 'hall-crypt', door: null, reason: 'The door rots away.' }),
  )

  assert.ok(found!.ok && gone!.ok)
  assert.deepEqual(found!.events[0]!.door, { state: 'closed' })
  assert.ok(!('door' in mapOf(engine).connections[1]!))
})

test('the engine refuses a door with no state or a bad trap or no way', async (t) => {
  const engine = makeEngine(t)

  const [noState, badTrap, noWay] = await refereeTurn(
    engine,
    Call(SET_MAP, { change: 'door', connection: 'gate-hall', door: { secret: 'hidden' }, reason: 'x' }),
    Call(SET_MAP, { change: 'door', connection: 'gate-hall', door: { state: 'open', trap: { state: 'armed' } }, reason: 'x' }),
    Call(SET_MAP, { change: 'door', connection: 'moon-gate', door: { state: 'open' }, reason: 'x' }),
  )

  assert.ok(!noState!.ok && noState!.error!.includes('state'))
  assert.ok(!badTrap!.ok && badTrap!.error!.includes('trap'))
  assert.ok(!noWay!.ok && noWay!.error!.includes("'moon-gate'"))
  assert.ok(!('door' in mapOf(engine).connections[0]!))
})

/** A fake ruleset whose closed-door procedure rolls a d6 and opens the door on a 1 or 2. */
const stuckDoorRuleset: Register = (registry, plugin) => {
  registry.addDoorProcedure(plugin, 'closed', 'bare.force', (_state, _attempt, ctx) => {
    const roll = ctx.dice.roll(1, 6)
    return [roll <= 2, [{ type: 'bare.forced', roll, text: `Rolled ${roll}.` }]]
  }, { label: 'Force the door' })
  registry.addEvent('bare.forced', 'broadcast', 'The test ruleset rolled to force a door.')
}

test('a link with a closed door runs the door procedure before the party takes it', async (t) => {
  const engine = makeEngine(t, stuckDoorRuleset, [5, 1], 'crypt')
  await refereeTurn(
    engine,
    Call(SET_MAP, { change: 'link_target', link: 'stairs-down', target: { map: 'level-2', area: 'landing' }, reason: 'x' }),
    Call(SET_MAP, { change: 'door', link: 'stairs-down', door: { state: 'closed' }, reason: 'An iron grate.' }),
  )

  const held = engine.act({ type: 'move', link: 'stairs-down' })
  assert.deepEqual(held.map((e) => e.type), ['bare.forced', 'door_held'])
  assert.equal(engine.state().active_map, 'level-1')

  const passed = engine.act({ type: 'move', link: 'stairs-down' })
  assert.deepEqual(passed.map((e) => e.type).slice(0, 2), ['bare.forced', 'door_opened'])
  assert.equal(engine.state().active_map, 'level-2')
})

/** An engine on `LEVEL_1` with a chasm, an area with no connection that touches the hall, and the party in the gate. */
function sceneryEngine(t: TestContext): Engine {
  const mapData = copied(LEVEL_1)
  mapData.areas!.chasm = { name: 'Chasm', shape: [{ rect: [120, 40, 20, 30] }] }
  return makeEngine(t, bare, [], 'gate', mapData)
}

test('a step that makes scenery known shows a card that names it', (t) => {
  const engine = sceneryEngine(t)

  const events = engine.act({ type: 'move', to: 'hall' })

  assert.equal(mapOf(engine).areas.chasm!.fog, 'known')
  const card = one(events.filter((e) => e.type === 'area_known'))
  assert.equal(card.area, 'chasm')
  assert.ok((card.text as string).includes('Chasm'))
})

test('an area that set map explores makes its scenery known with a card', async (t) => {
  const engine = sceneryEngine(t)

  const result = one(await refereeTurn(engine, Call(SET_MAP, { change: 'fog', area: 'hall', fog: 'explored', reason: 'seen' })))

  assert.equal(mapOf(engine).areas.chasm!.fog, 'known')
  const card = one(shown(result.events))
  assert.deepEqual([card.type, card.area], ['area_known', 'chasm'])
})
