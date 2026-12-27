/**
 * Tests for doors on connections: the step through a door, the `door` command, door actions and the player view.
 * Ported from `tests/test_harness_doors.py`.
 */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { doorProblems } from '../src/commands/doors.ts'
import { carrierKey, searchDoors, type Carrier } from '../src/doors.ts'
import type { Engine } from '../src/engine.ts'
import { DoorLockedError, IllegalActionError, NoConnectionError, PluginError } from '../src/errors.ts'
import { partyArea, type MapData } from '../src/mapstate.ts'
import type { Door, Event } from '../src/state.ts'
import { pyCopy } from '../src/python.ts'
import { Registry, type Plugin } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import { bareEngine, HAND_MADE_MAP, oseEngine, testPlugin, testRules } from './fixtures.ts'

type Register = (registry: Registry, plugin: Plugin) => void

/** An engine with the party in `gate` and `door` on the connection `gate-hall`, on the ruleset of `register`. */
function doorEngine(t: TestContext, door: Door | null, register: Register = () => {}, dice: number[] = []): Engine {
  const mapData = pyCopy(HAND_MADE_MAP)
  if (door !== null) mapData.connections[0]!.door = door
  return bareEngine(t, { mapData, dice: new ScriptedDice(dice) }, register)
}

function gateDoor(engine: Engine): Door {
  return engine.state().maps['level-1']!.connections[0]!.door!
}

const OUTCOMES = [{ id: 'gives', label: 'Gives way', tone: 'good' }, { id: 'holds', label: 'Holds', tone: 'bad' }]

function card(procedure: string, roll: number, gives: boolean): Event {
  return { type: 'mechanics', procedure, outcome: gives ? 'gives' : 'holds', dice: 'd6', rolls: [roll], total: roll, text: `Rolled ${roll}.` }
}

/** A ruleset whose closed-door procedure rolls a d6 and opens the door on a 1 or 2. */
const stuckDoor: Register = (registry, plugin) => {
  registry.addRules(testRules('bare'))
  registry.addDoorProcedure(plugin, 'closed', 'bare.force', (_state, _attempt, ctx) => {
    const roll = ctx.dice.roll(1, 6)
    return [roll <= 2, [card('bare.force', roll, roll <= 2)]]
  }, { label: 'Force the door', outcomes: OUTCOMES, rule: 'bare.rule' })
}

/** A ruleset with a locked-door procedure that succeeds on a d6 roll of 1 to 3. */
const lockpick: Register = (registry, plugin) => {
  registry.addRules(testRules('bare'))
  registry.addDoorProcedure(plugin, 'locked', 'bare.pick', (_state, _attempt, ctx) => {
    const roll = ctx.dice.roll(1, 6)
    return [roll <= 3, [card('bare.pick', roll, roll <= 3)]]
  }, { label: 'Pick the lock', outcomes: OUTCOMES, rule: 'bare.rule' })
}

const types = (events: Event[]) => events.map((e) => e.type)

test('with no door procedure a closed door opens with no roll and the party moves', (t) => {
  const engine = doorEngine(t, { state: 'closed' })

  const events = engine.act({ type: 'move', to: 'hall' })

  assert.deepEqual(types(events), ['door_opened', 'area_revealed', 'wake', 'moved'])
  assert.equal(gateDoor(engine).state, 'open')
  assert.equal(partyArea(engine.state()), 'hall')
})

test('a closed door procedure that succeeds opens the door and the party moves', (t) => {
  const engine = doorEngine(t, { state: 'closed' }, stuckDoor, [2])

  const events = engine.act({ type: 'move', to: 'hall' })

  assert.deepEqual(types(events), ['mechanics', 'door_opened', 'area_revealed', 'wake', 'moved'])
  assert.equal(gateDoor(engine).state, 'open')
  assert.equal(partyArea(engine.state()), 'hall')
})

test('a closed door procedure that fails keeps the party and the door closed with no wake', (t) => {
  const engine = doorEngine(t, { state: 'closed' }, stuckDoor, [5])

  const events = engine.act({ type: 'move', to: 'hall' })

  assert.deepEqual(types(events), ['mechanics', 'door_held'])
  assert.equal(gateDoor(engine).state, 'closed')
  assert.equal(partyArea(engine.state()), 'gate')
})

test('a step through an open door runs no door procedure', (t) => {
  const engine = doorEngine(t, { state: 'open' }, stuckDoor)

  assert.deepEqual(types(engine.act({ type: 'move', to: 'hall' })), ['area_revealed', 'wake', 'moved'])
})

test('the first try of a locked door sets the flag and keeps the party with no wake', (t) => {
  const engine = doorEngine(t, { state: 'locked' }, stuckDoor)

  const events = engine.act({ type: 'move', to: 'hall' })

  assert.deepEqual(events, [{ type: 'door_locked', map: 'level-1', connection: 'gate-hall', text: 'The east arch is locked.' }])
  assert.deepEqual(gateDoor(engine), { state: 'locked', lock_known: true })
  assert.equal(partyArea(engine.state()), 'gate')
})

test('a step through a door the party knows is locked is refused and changes nothing', (t) => {
  const engine = doorEngine(t, { state: 'locked', lock_known: true })
  const before = engine.state()

  assert.throws(() => engine.act({ type: 'move', to: 'hall' }), (e) => e instanceof DoorLockedError && e.message.includes('locked'))

  assert.deepEqual(engine.state(), before)
})

test('close the door closes an open door with one event and no wake', (t) => {
  const engine = doorEngine(t, { state: 'open' })

  const events = engine.act({ type: 'door', connection: 'gate-hall', action: 'close' })

  assert.deepEqual(types(events), ['door_closed'])
  assert.equal(gateDoor(engine).state, 'closed')
})

for (const door of [{ state: 'closed' }, { state: 'locked' }] as Door[]) {
  test(`close the door is refused for a door that the player sees closed [${door.state}]`, (t) => {
    const engine = doorEngine(t, door)

    assert.throws(
      () => engine.act({ type: 'door', connection: 'gate-hall', action: 'close' }),
      (e) => e instanceof IllegalActionError && e.message.includes('not open'),
    )
  })
}

test('a door action on a connection out of another area is refused', (t) => {
  const engine = doorEngine(t, { state: 'open' })

  assert.throws(() => engine.act({ type: 'door', connection: 'hall-crypt', action: 'close' }), NoConnectionError)
})

function doorActions(engine: Engine) {
  return Object.fromEntries(engine.availableActions().filter((a) => 'door' in a).map((a) => [a.id, a]))
}

test('a locked door procedure is offered only once the party knows of the lock', (t) => {
  const engine = doorEngine(t, { state: 'locked' }, lockpick)
  assert.deepEqual(Object.fromEntries(Object.entries(doorActions(engine)).map(([k, a]) => [k, a.label])), { 'move:hall': 'Open the east arch' })

  engine.act({ type: 'move', to: 'hall' })

  assert.deepEqual(Object.fromEntries(Object.entries(doorActions(engine)).map(([k, a]) => [k, [a.label, a.command]])), {
    'door:gate-hall:bare.pick': ['Pick the lock', { type: 'door', connection: 'gate-hall', action: 'bare.pick' }],
  })
})

test('a locked door procedure that succeeds leaves a closed door', (t) => {
  const engine = doorEngine(t, { state: 'locked', lock_known: true }, lockpick, [3])

  const events = engine.act({ type: 'door', connection: 'gate-hall', action: 'bare.pick' })

  assert.deepEqual(types(events), ['mechanics', 'door_unlocked'])
  assert.equal(gateDoor(engine).state, 'closed')
})

test('a locked door procedure that fails leaves the door locked', (t) => {
  const engine = doorEngine(t, { state: 'locked', lock_known: true }, lockpick, [6])

  const events = engine.act({ type: 'door', connection: 'gate-hall', action: 'bare.pick' })

  assert.deepEqual(types(events), ['mechanics'])
  assert.equal(gateDoor(engine).state, 'locked')
})

test('with no locked door procedure a known locked door offers no action', (t) => {
  assert.deepEqual(doorActions(doorEngine(t, { state: 'locked', lock_known: true })), {})
})

test('an open door offers the step and close the door', (t) => {
  const engine = doorEngine(t, { state: 'open' })

  assert.deepEqual(Object.fromEntries(Object.entries(doorActions(engine)).map(([k, a]) => [k, [a.label, a.door]])), {
    'move:hall': ['Take the east arch', 'gate-hall'],
    'door:gate-hall:close': ['Close the east arch', 'gate-hall'],
  })
})

test('a connection with no door offers no door action', (t) => {
  assert.deepEqual(doorActions(doorEngine(t, null)), {})
})

test('a ruleset registers at most one closed door procedure', () => {
  const registry = new Registry()
  const bare = testPlugin('bare', 'ruleset')
  registry.addDoorProcedure(bare, 'closed', 'force', () => [true, []])

  assert.throws(() => registry.addDoorProcedure(bare, 'closed', 'kick', () => [true, []]), (e) => e instanceof PluginError && e.message.includes('already'))
})

test('only a ruleset registers a door procedure', () => {
  const extra = testPlugin('gen', 'module')

  assert.throws(
    () => new Registry().addDoorProcedure(extra, 'locked', 'pick', () => [true, []]),
    (e) => e instanceof PluginError && e.message.includes('ruleset'),
  )
})

/** An OSE engine with no wandering checks, `door` on `gate-hall`, and Brannoc's STR set to `strength`. */
function oseDoorEngine(t: TestContext, door: Door, dice: number[], strength: number | null = null): Engine {
  const mapData = pyCopy(HAND_MADE_MAP)
  mapData.connections[0]!.door = door
  const party = [strength === null ? { name: 'Brannoc' } : { name: 'Brannoc', abilities: { STR: strength } }]
  return oseEngine(t, dice, { mapData, party })
}

const dungeonTurn = (engine: Engine) => Math.floor(engine.state().time! / 600)

test('an ose step through a closed door rolls to force it and on a success moves and takes a turn', (t) => {
  const engine = oseDoorEngine(t, { state: 'closed' }, [3], 13)

  const events = engine.act({ type: 'move', to: 'hall' })

  assert.deepEqual(events.map((e) => e.type), ['mechanics', 'door_opened', 'area_revealed', 'wake', 'moved', 'time_passed'])
  const card = events[0]!
  assert.deepEqual([card.procedure, card.dice, card.rolls, card.outcome], ['ose.force_door', 'd6', [3], 'success'])
  assert.equal(card.text, 'Brannoc forces the east arch: rolled 3, needs 3 or less. Success.')
  assert.equal(partyArea(engine.state()), 'hall')
  assert.equal(dungeonTurn(engine), 1)
})

test('an ose door that holds keeps the party and the turn passes with no wake', (t) => {
  const engine = oseDoorEngine(t, { state: 'closed' }, [4], 13)

  const events = engine.act({ type: 'move', to: 'hall' })

  assert.deepEqual(events.map((e) => e.type), ['mechanics', 'door_held', 'time_passed'])
  assert.equal(events[0]!.outcome, 'failure')
  assert.equal(partyArea(engine.state()), 'gate')
  assert.equal(dungeonTurn(engine), 1)
  assert.equal(gateDoor(engine).state, 'closed')
})

for (const [strength, needs] of [[3, 1], [8, 1], [9, 2], [12, 2], [13, 3], [16, 4], [18, 5], [null, 2]] as const) {
  test(`the ose chance to force a door follows the strongest member str[${strength}-${needs}]`, (t) => {
    const engine = oseDoorEngine(t, { state: 'closed' }, [6], strength)

    const [card] = engine.act({ type: 'move', to: 'hall' })

    assert.ok((card!.text as string).includes(`needs ${needs} or less`))
  })
}

test('on a tie of str the ose door roll goes to the name that sorts last, as max of tuples does', (t) => {
  const mapData = pyCopy(HAND_MADE_MAP)
  mapData.connections[0]!.door = { state: 'closed' }
  const party = [{ name: 'Aldo', abilities: { STR: 13 } }, { name: 'Brannoc', abilities: { STR: 13 } }, { name: 'Cy', abilities: {} }]
  const engine = oseEngine(t, [6], { mapData, party })

  const [card] = engine.act({ type: 'move', to: 'hall' })

  assert.equal(card!.text, 'Brannoc forces the east arch: rolled 6, needs 3 or less. Failure.')
  assert.equal(card!.detail, 'd6 6 vs 3-in-6 for STR 13')
})

test('an ose door that the party finds locked takes no roll', (t) => {
  const engine = oseDoorEngine(t, { state: 'locked' }, [])

  assert.deepEqual(engine.act({ type: 'move', to: 'hall' }).map((e) => e.type), ['door_locked'])
})

test('a step through a hidden secret door is refused as if there were no connection', (t) => {
  const engine = doorEngine(t, { state: 'open', secret: 'hidden' })
  const before = engine.state()

  assert.throws(() => engine.act({ type: 'move', to: 'hall' }), { name: 'NoConnectionError', message: "no connection from 'gate' to 'hall'" })

  assert.deepEqual(engine.state(), before)
})

test('a hidden secret door offers no move and no door action', (t) => {
  const engine = doorEngine(t, { state: 'open', secret: 'hidden' })

  assert.deepEqual(engine.availableActions().filter((a) => a.id.startsWith('move:') || a.id.startsWith('door:')), [])
  assert.throws(() => engine.act({ type: 'door', connection: 'gate-hall', action: 'close' }), NoConnectionError)
})

test('a found secret door works as a normal door', (t) => {
  const engine = doorEngine(t, { state: 'closed', secret: 'found' })

  assert.deepEqual(types(engine.act({ type: 'move', to: 'hall' })), ['door_opened', 'area_revealed', 'wake', 'moved'])
})

const NEEDLE = 'A needle in the latch.'

for (const [resets, after] of [[false, 'spent'], [true, 'found']] as const) {
  test(`a step through a door with a hidden trap springs it with a wake and the party moves [${resets}]`, (t) => {
    const engine = doorEngine(t, { state: 'closed', trap: { state: 'hidden', text: NEEDLE, ...(resets ? { resets: true } : {}) } })

    const events = engine.act({ type: 'move', to: 'hall' })

    assert.deepEqual(types(events), ['door_opened', 'trap_sprung', 'wake', 'area_revealed', 'wake', 'moved'])
    assert.deepEqual(events[1], { type: 'trap_sprung', map: 'level-1', connection: 'gate-hall', text: `A trap springs on the east arch: ${NEEDLE}` })
    assert.ok((events[2]!.reason as string).includes('trap'))
    assert.equal(gateDoor(engine).trap!.state, after)
    assert.equal(partyArea(engine.state()), 'hall')
  })
}

for (const trapState of ['found', 'spent'] as const) {
  test(`a step through a door with a found or spent trap does not spring it [${trapState}]`, (t) => {
    const engine = doorEngine(t, { state: 'open', trap: { state: trapState, text: NEEDLE } })

    assert.deepEqual(types(engine.act({ type: 'move', to: 'hall' })), ['area_revealed', 'wake', 'moved'])
    assert.equal(gateDoor(engine).trap!.state, trapState)
  })
}

test('a door that holds does not spring its trap', (t) => {
  const engine = doorEngine(t, { state: 'closed', trap: { state: 'hidden', text: NEEDLE } }, stuckDoor, [6])

  assert.deepEqual(types(engine.act({ type: 'move', to: 'hall' })), ['mechanics', 'door_held'])
  assert.equal(gateDoor(engine).trap!.state, 'hidden')
})

for (const [resets, after] of [[false, 'spent'], [true, 'found']] as const) {
  test(`the party can set off a found trap on purpose with a wake [${resets}]`, (t) => {
    const engine = doorEngine(t, { state: 'closed', trap: { state: 'found', text: NEEDLE, resets } })
    assert.equal(doorActions(engine)['door:gate-hall:spring']!.label, 'Set off the trap on the east arch')

    const events = engine.act({ type: 'door', connection: 'gate-hall', action: 'spring' })

    assert.deepEqual(types(events), ['trap_sprung', 'wake'])
    assert.equal(gateDoor(engine).trap!.state, after)
    assert.equal(gateDoor(engine).state, 'closed')
    assert.equal(partyArea(engine.state()), 'gate')
  })
}

for (const trapState of ['hidden', 'spent'] as const) {
  test(`a hidden or spent trap cannot be set off on purpose [${trapState}]`, (t) => {
    const engine = doorEngine(t, { state: 'closed', trap: { state: trapState, text: NEEDLE } })
    assert.ok(!('door:gate-hall:spring' in doorActions(engine)))

    assert.throws(
      () => engine.act({ type: 'door', connection: 'gate-hall', action: 'spring' }),
      (e) => e instanceof IllegalActionError && e.message.includes('no trap'),
    )
  })
}

const CARRIERS: [Carrier, ReturnType<typeof carrierKey>][] = [
  [{ id: 'down', area: 'gate', label: 'trapdoor' }, { link: 'down' }],
  [{ id: 'down', area: 'gate', label: 'trapdoor', target: null }, { link: 'down' }],
  [{ id: 'gate-hall', a: 'gate', b: 'hall' }, { connection: 'gate-hall' }],
]

test('a successful ose search finds the secret door and the trap of the party area each with a card', (t) => {
  const door: Door = { state: 'closed', secret: 'hidden', trap: { state: 'hidden', text: NEEDLE } }
  const engine = oseDoorEngine(t, door, [1])

  const events = engine.act({ type: 'procedure', name: 'ose.search' })

  assert.deepEqual(events.filter((e) => e.type === 'secret_door_found' || e.type === 'trap_found'), [
    { type: 'secret_door_found', map: 'level-1', connection: 'gate-hall', text: 'The search finds a secret door: the east arch.' },
    { type: 'trap_found', map: 'level-1', connection: 'gate-hall', text: `The search finds a trap on the east arch: ${NEEDLE}` },
  ])
  assert.deepEqual(gateDoor(engine), { state: 'closed', secret: 'found', trap: { state: 'found', text: NEEDLE } })
  assert.ok(engine.availableActions().some((a) => a.id === 'move:hall'))
})

test('a failed ose search finds nothing', (t) => {
  const door: Door = { state: 'closed', secret: 'hidden', trap: { state: 'hidden', text: NEEDLE } }
  const engine = oseDoorEngine(t, door, [4])

  const events = engine.act({ type: 'procedure', name: 'ose.search' })

  assert.deepEqual(events.filter((e) => e.type === 'secret_door_found' || e.type === 'trap_found'), [])
  assert.equal(gateDoor(engine).secret, 'hidden')
})

test('a search finds nothing on a door out of another area', (t) => {
  const mapData = pyCopy(HAND_MADE_MAP)
  mapData.connections[0]!.door = { state: 'closed' }
  mapData.connections[1]!.door = { state: 'closed', secret: 'hidden' }
  const engine = oseEngine(t, [1], { mapData })

  const events = engine.act({ type: 'procedure', name: 'ose.search' })

  assert.deepEqual(events.filter((e) => e.type === 'secret_door_found'), [])
})

test('carrier key tells a link from a connection by its shape', () => {
  for (const [carrier, key] of CARRIERS) assert.deepEqual(carrierKey(carrier), key)
})

test('a door with a null trap has no problems and a search finds no trap on it', (t) => {
  assert.deepEqual(doorProblems('c1', { state: 'open', trap: null }), [])
  const engine = doorEngine(t, { state: 'closed', trap: null })
  const state = engine.state()

  assert.deepEqual(searchDoors(state), [])
})

/** The party in `cave`, with two ways west to `hall` and `pit`, one way north to `loft` and a stair down. */
function caveMap(): MapData {
  const room = (name: string, x: number, y: number) => ({ name, shape: [{ rect: [x, y, 30, 30] as [number, number, number, number] }] })
  return {
    name: 'Cave',
    areas: { cave: room('Cave', 100, 100), hall: room('Long Hall', 0, 80), pit: room('Pit', 0, 120), loft: room('Loft', 100, 0) },
    connections: [
      { id: 'w2', a: 'cave', b: 'pit', door: { state: 'closed' } },
      { id: 'w1', a: 'hall', b: 'cave', door: { state: 'open' } },
      { id: 'n1', a: 'cave', b: 'loft' },
    ],
    links: [{ id: 'down', area: 'cave', label: 'stairs down', target: null }],
  }
}

function caveEngine(t: TestContext, edit: (map: MapData) => void = () => {}): Engine {
  const mapData = caveMap()
  edit(mapData)
  return oseEngine(t, [1], { mapData, start: 'cave' })
}

const wayLabels = (engine: Engine) =>
  engine.availableActions().filter((a) => a.command.type === 'move' || a.command.type === 'door').map((a) => a.label)

test('a way with no label is named by its side and by what it is', (t) => {
  const engine = caveEngine(t, (map) => { map.connections!.shift() })

  assert.deepEqual(wayLabels(engine), ['Take the west door', 'Close the west door', 'Take the north passage', 'Take the stairs down'])
})

test('of two doors on one side the one to an area that the player knows names that area', (t) => {
  const engine = caveEngine(t, (map) => { map.areas!.hall!.fog = 'explored' })

  assert.deepEqual(wayLabels(engine).slice(0, 3), ['Open the west door', 'Go to Long Hall', 'Close the west door (to Long Hall)'])
})

test('two ways to known areas of one name are offered by the way, not by the area', (t) => {
  const engine = caveEngine(t, (map) => {
    for (const id of ['hall', 'loft']) Object.assign(map.areas![id]!, { name: 'Cell', fog: 'explored' })
  })

  assert.deepEqual(engine.availableActions().filter((a) => ['move:hall', 'move:loft'].includes(a.id)).map((a) => a.label), [
    'Take the west door (to Cell)', 'Take the north passage',
  ])
})

test('two doors on one side to hidden areas get numbers in the order of their ids', (t) => {
  const engine = caveEngine(t)

  assert.deepEqual(wayLabels(engine).slice(0, 3), ['Open the west door 2', 'Take the west door 1', 'Close the west door 1'])
  assert.equal(engine.act({ type: 'door', connection: 'w1', action: 'close' })[0]!.text, 'The party closes the west door 1.')
})

test('a link and a connection with one label are told apart', (t) => {
  const engine = caveEngine(t, (map) => { map.connections![2]!.label = 'stairs down' })

  assert.deepEqual(wayLabels(engine).slice(3), ['Take the stairs down 2', 'Take the stairs down 1'])
})

test('an area with no shape gives a door and a passage with no side', (t) => {
  const engine = caveEngine(t, (map) => { delete map.areas!.cave!.shape })

  assert.deepEqual(wayLabels(engine), [
    'Open the door 2', 'Take the door 1', 'Close the door 1', 'Take the passage', 'Take the stairs down',
  ])
})

test('an authored label shows from both ends', (t) => {
  const engine = caveEngine(t, (map) => { Object.assign(map.connections![0]!, { label: 'rope bridge' }) })
  assert.ok(wayLabels(engine).includes('Open the rope bridge'))

  const events = engine.act({ type: 'move', to: 'pit' })

  assert.ok(events.some((e) => e.text === 'The party opens the rope bridge.'))
  assert.ok(wayLabels(engine).includes('Close the rope bridge'))
})

test('a search names each secret door that it finds as the actions then name it', (t) => {
  const engine = caveEngine(t, (map) => {
    for (const connection of map.connections!.slice(0, 2)) connection.door = { state: 'closed', secret: 'hidden' }
  })

  const events = engine.act({ type: 'procedure', name: 'ose.search' })

  assert.deepEqual(events.filter((e) => e.type === 'secret_door_found').map((e) => e.text), [
    'The search finds a secret door: the west door 2.', 'The search finds a secret door: the west door 1.',
  ])
  assert.deepEqual(wayLabels(engine).slice(0, 2), ['Open the west door 2', 'Open the west door 1'])
})
