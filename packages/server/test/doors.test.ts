/**
 * Tests for doors on connections: the step through a door, the `door` command, door actions and the player view.
 * Ported from `tests/test_harness_doors.py`. The OSE door and search tests come with #155.
 */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { carrierKey, doorProblems, type Carrier } from '../src/commands/doors.ts'
import type { Engine } from '../src/engine.ts'
import { DoorLockedError, IllegalActionError, NoConnectionError, PluginError } from '../src/errors.ts'
import { partyArea, searchDoors } from '../src/mapstate.ts'
import type { Door, Event } from '../src/state.ts'
import { pyCopy } from '../src/python.ts'
import { Registry, type Plugin } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import { bareEngine, HAND_MADE_MAP, TEST_RULES, testPlugin } from './fixtures.ts'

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
  registry.addRules(TEST_RULES)
  registry.addDoorProcedure(plugin, 'closed', 'force', (_state, _attempt, ctx) => {
    const roll = ctx.dice.roll(1, 6)
    return [roll <= 2, [card('force', roll, roll <= 2)]]
  }, { label: 'Force the door', outcomes: OUTCOMES, rule: 'test.rule' })
}

/** A ruleset with a locked-door procedure that succeeds on a d6 roll of 1 to 3. */
const lockpick: Register = (registry, plugin) => {
  registry.addRules(TEST_RULES)
  registry.addDoorProcedure(plugin, 'locked', 'pick', (_state, _attempt, ctx) => {
    const roll = ctx.dice.roll(1, 6)
    return [roll <= 3, [card('pick', roll, roll <= 3)]]
  }, { label: 'Pick the lock', outcomes: OUTCOMES, rule: 'test.rule' })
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
    'door:gate-hall:pick': ['Pick the lock', { type: 'door', connection: 'gate-hall', action: 'pick' }],
  })
})

test('a locked door procedure that succeeds leaves a closed door', (t) => {
  const engine = doorEngine(t, { state: 'locked', lock_known: true }, lockpick, [3])

  const events = engine.act({ type: 'door', connection: 'gate-hall', action: 'pick' })

  assert.deepEqual(types(events), ['mechanics', 'door_unlocked'])
  assert.equal(gateDoor(engine).state, 'closed')
})

test('a locked door procedure that fails leaves the door locked', (t) => {
  const engine = doorEngine(t, { state: 'locked', lock_known: true }, lockpick, [6])

  const events = engine.act({ type: 'door', connection: 'gate-hall', action: 'pick' })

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
  const generator = testPlugin('gen', 'generator')

  assert.throws(
    () => new Registry().addDoorProcedure(generator, 'locked', 'pick', () => [true, []]),
    (e) => e instanceof PluginError && e.message.includes('ruleset'),
  )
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

test('carrier key tells a link from a connection by its shape', () => {
  for (const [carrier, key] of CARRIERS) assert.deepEqual(carrierKey(carrier), key)
})

test('a door with a null trap has no problems and a search finds no trap on it', (t) => {
  assert.deepEqual(doorProblems('c1', { state: 'open', trap: null }), [])
  const engine = doorEngine(t, { state: 'closed', trap: null })
  const state = engine.state()

  assert.deepEqual(searchDoors(state), [])
})
