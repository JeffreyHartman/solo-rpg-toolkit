/**
 * Tests for the drop of the party token, `{type: "drop", at: [x, y]}`, and the routes it runs, through `Engine.act`, and
 * for `Engine.routes`. Ported from `tests/test_harness_routes.py`.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { ActorError, CombatMoveError, DoorLockedError, DropError, IllegalActionError, MoveBlockedError, NoRouteError } from '../src/errors.ts'
import { fog, partyArea, partyToken, type MapData } from '../src/mapstate.ts'
import { FlextalePlugin } from '../../../plugins/flextale/server/index.ts'
import { OsePlugin } from '../../../plugins/ose/server/index.ts'
import { pyCopy } from '../src/python.ts'
import type { Registry } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import { wake, type Door, type Event, type State } from '../src/state.ts'
import { bareEngine, BUILTIN_PLUGINS, makeCampaign, NO_RULES, NO_WANDERING_PLUGINS, OSE_DATA_DIR, reopen, tempFolder, testRules } from './fixtures.ts'
import { encounterState, writeTables } from './flextale-fakes.ts'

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
    crypt: { refused: 'no open route leads to Crypt: in Well Room, the oak door is closed' },
    end: { refused: 'no open route leads to Dead End: in Well Room, the oak door is closed' },
  })
})

test('the engine lists no routes during combat', (t) => {
  const engine = bareEngine(t, { mapData: ROW_MAP, changes: { combat: { round: 1 } } })

  assert.deepEqual(engine.routes(), {})
})

const centre = (x0: number): [number, number] => [x0 + 15, 15]

type Register = (registry: Registry) => void

function oseEngine(t: TestContext, mapData: MapData = ROW_MAP): Engine {
  return reopen(makeCampaign(join(tempFolder(t), 'routes'), { plugins: ['ose'], mapData: pyCopy(mapData) }), new ScriptedDice([]), NO_WANDERING_PLUGINS)
}

/** `bare_engine` of the Python tests: an engine on a copy of `mapData` with the party in `start` and `changes` saved into its state. */
function bare(t: TestContext, options: { mapData?: MapData; start?: string; changes?: Partial<State> } = {}, register: Register = () => {}): Engine {
  return bareEngine(t, { mapData: pyCopy(options.mapData ?? ROW_MAP), start: options.start, changes: options.changes }, register)
}

/** A ruleset whose `moved` trigger runs `react(state, event)` on each step. */
function triggerEngine(t: TestContext, react: (state: State, event: Event) => Event[]): Engine {
  return bare(t, {}, (registry) => registry.addTrigger('moved', (state, event) => react(state, event)))
}

const narrow: Register = (registry) => registry.addMoveBlock((_state, step) => step.to === 'well' ? 'the way is too narrow' : null)

function refused(fn: () => unknown, kind: new (...args: never[]) => Error, pattern?: string): string {
  let message = ''
  assert.throws(fn, (e) => {
    message = (e as Error).message
    return e instanceof kind && (pattern === undefined || message.includes(pattern))
  })
  return message
}

const moved = (events: Event[]) => events.filter((e) => e.type === 'moved')

test('a drop three areas away moves the party there and takes a turn for each step', (t) => {
  const engine = oseEngine(t)

  const events = engine.act({ type: 'drop', at: centre(120) })

  assert.equal(partyArea(engine.state()), 'crypt')
  assert.deepEqual(moved(events).map((e) => [e.from, e.to]), [['gate', 'hall'], ['hall', 'well'], ['well', 'crypt']])
  assert.deepEqual(events.filter((e) => e.type === 'time_passed').map((e) => e.to), [600, 1200, 1800])
  assert.equal(engine.state().time, 1800)
})

test('a route shows one move card first that names the areas on the way', (t) => {
  const engine = bare(t)

  const events = engine.act({ type: 'drop', at: centre(120) })

  assert.deepEqual(events[0], {
    type: 'route',
    map: 'level-1',
    areas: ['gate', 'hall', 'well', 'crypt'],
    to: 'crypt',
    text: 'The party goes from Gatehouse to Crypt by way of Long Hall, Well Room.',
  })
  assert.deepEqual(events.slice(1).map((e) => e.type), ['moved', 'moved', 'moved'])
  assert.ok(events.slice(1).every((e) => e.route === true))
})

test('a route ends on a known area and explores it with a wake', (t) => {
  const engine = bare(t, { start: 'hall' })

  const events = engine.act({ type: 'drop', at: centre(160) })

  assert.equal(partyArea(engine.state()), 'end')
  assert.equal(fog(engine.state(), 'end'), 'explored')
  assert.ok(!('stopped' in events[0]!))
  assert.deepEqual(events.slice(-3).map((e) => e.type), ['area_revealed', 'wake', 'moved'])
})

test('a route does not pass a known area that is not explored', (t) => {
  const mapData = pyCopy(ROW_MAP)
  mapData.areas!.well!.fog = 'known'
  const engine = bare(t, { mapData })
  const before = engine.state()

  refused(() => engine.act({ type: 'drop', at: centre(120) }), NoRouteError, 'no route through explored areas leads to Crypt')

  assert.deepEqual(engine.state(), before)
})

test('a route stops where a step raises a wake and its card names the area and the reason', (t) => {
  const mapData = pyCopy(ROW_MAP)
  mapData.tokens = [{ id: 'monster-1', kind: 'monster', ref: 'goblin', label: '3 goblins', area: 'hall', x: 55, y: 15 }]
  const engine = bare(t, { mapData })

  const events = engine.act({ type: 'drop', at: centre(120) })

  assert.equal(partyArea(engine.state()), 'hall')
  assert.deepEqual(events[0]!.stopped, { area: 'hall', reason: 'the party enters Long Hall, where it meets 3 goblins' })
  assert.equal(events[0]!.text,
    'The party sets out from Gatehouse for Crypt. The route stops in Long Hall: the party enters Long Hall, where it meets 3 goblins.')
  assert.deepEqual(events.slice(1).map((e) => e.type), ['wake', 'moved'])
})

test('a route that stops leaves the token in the middle of the last area', (t) => {
  const mapData = pyCopy(ROW_MAP)
  mapData.tokens = [{ id: 'npc-1', kind: 'npc', ref: 'Old Wen', area: 'well', x: 85, y: 5 }]
  const engine = bare(t, { mapData })

  engine.act({ type: 'drop', at: [128, 8] })

  const token = partyToken(engine.state())
  assert.deepEqual([token.area, token.x, token.y], ['well', 95, 15])
})

test('a route stops where a trigger of a step raises a wake', (t) => {
  const engine = triggerEngine(t, (_state, event) => event.to === 'well' ? [wake('a draught')] : [])

  const events = engine.act({ type: 'drop', at: centre(120) })

  assert.equal(partyArea(engine.state()), 'well')
  assert.deepEqual(events[0]!.stopped, { area: 'well', reason: 'a draught' })
})

test('a route stops where combat starts', (t) => {
  const engine = triggerEngine(t, (state, event) => {
    if (event.to !== 'hall') return []
    state.combat = { round: 0, rows: [] }
    return [{ type: 'combat_started', text: 'Combat begins.' }]
  })

  const events = engine.act({ type: 'drop', at: centre(120) })

  assert.equal(partyArea(engine.state()), 'hall')
  assert.deepEqual(events[0]!.stopped, { area: 'hall', reason: 'combat started' })
})

for (const [kind, reason] of [['judgment_call', 'a judgment call waits for the player'], ['proposal', 'a proposal waits for the player']]) {
  test(`a route stops where a card waits for the player [${kind}]`, (t) => {
    const engine = triggerEngine(t, (_state, event) => event.to === 'hall' ? [{ type: kind!, text: '?' }] : [])

    const events = engine.act({ type: 'drop', at: centre(120) })

    assert.deepEqual(events[0]!.stopped, { area: 'hall', reason })
  })
}

test('a route stops before a step that the ruleset blocks', (t) => {
  const engine = bare(t, {}, narrow)

  const events = engine.act({ type: 'drop', at: centre(120) })

  assert.equal(partyArea(engine.state()), 'hall')
  assert.deepEqual(events[0]!.stopped, { area: 'hall', reason: 'the way is too narrow' })
})

test('a route whose first step is refused is refused whole with no change', (t) => {
  const engine = bare(t, { start: 'hall' }, narrow)
  const before = engine.state()

  refused(() => engine.act({ type: 'drop', at: centre(120) }), MoveBlockedError, 'too narrow')

  assert.deepEqual(engine.state(), before)
})

const NOT_OPEN: [Door, string][] = [
  [{ state: 'closed' }, 'closed'],
  [{ state: 'locked' }, 'closed'],
  [{ state: 'locked', lock_known: true }, 'locked'],
]
for (const [door, shown] of NOT_OPEN) {
  test(`a route never passes a door that is not open and the refusal names it [${JSON.stringify(door)}]`, (t) => {
    const engine = bare(t, { mapData: withDoors({ 'hall-well': door }) })
    const before = engine.state()

    refused(() => engine.act({ type: 'drop', at: centre(120) }), NoRouteError, `no open route leads to Crypt: in Long Hall, the oak door is ${shown}`)

    assert.deepEqual(engine.state(), before)
  })
}

test('a route passes an open door', (t) => {
  const engine = bare(t, { mapData: withDoors({ 'hall-well': { state: 'open' } }) })

  engine.act({ type: 'drop', at: centre(120) })

  assert.equal(partyArea(engine.state()), 'crypt')
})

test('a route never passes a secret door that is not found and does not name it', (t) => {
  const engine = bare(t, { mapData: withDoors({ 'hall-well': { state: 'open', secret: 'hidden' } }) })

  const message = refused(() => engine.act({ type: 'drop', at: centre(120) }), NoRouteError)

  assert.ok(!message.includes('door'))
})

test('a route passes a found secret door that is open', (t) => {
  const engine = bare(t, { mapData: withDoors({ 'hall-well': { state: 'open', secret: 'found' } }) })

  engine.act({ type: 'drop', at: centre(120) })

  assert.equal(partyArea(engine.state()), 'crypt')
})

test('a route takes the open way round a closed door', (t) => {
  const mapData = withDoors({ 'hall-well': { state: 'closed' } })
  mapData.areas!.yard = { name: 'Yard', fog: 'explored', shape: [{ rect: [60, 40, 30, 30] }] }
  mapData.connections!.push({ id: 'hall-yard', a: 'hall', b: 'yard' }, { id: 'yard-well', a: 'yard', b: 'well' })
  const engine = bare(t, { mapData })

  const events = engine.act({ type: 'drop', at: centre(120) })

  assert.deepEqual(events[0]!.areas, ['gate', 'hall', 'yard', 'well', 'crypt'])
})

test('a drop on the next area through a closed door runs the door rules as one step', (t) => {
  const engine = bare(t, { mapData: withDoors({ 'gate-hall': { state: 'closed' } }) })

  const events = engine.act({ type: 'drop', at: centre(40) })

  assert.deepEqual(events.map((e) => e.type), ['door_opened', 'moved'])
  assert.equal(partyArea(engine.state()), 'hall')
})

const OUTCOMES = [{ id: 'gives', label: 'Gives way', tone: 'good' }, { id: 'holds', label: 'Holds', tone: 'bad' }]

/** A ruleset whose closed-door procedure never opens the door. */
const stuckDoor = (registry: Registry): void => {
  registry.addRules(testRules('bare'))
  const plugin = { name: 'bare', kind: 'ruleset' as const, register: () => {} }
  registry.addDoorProcedure(plugin, 'closed', 'bare.force', () => [false, [
    { type: 'mechanics', procedure: 'bare.force', outcome: 'holds', dice: 'd6', rolls: [6], total: 6, text: 'Rolled 6.' },
  ]], { label: 'Force the door', outcomes: OUTCOMES, rule: 'bare.rule' })
}

test('a drop on the next area through a door that holds leaves the party and its token', (t) => {
  const engine = bare(t, { mapData: withDoors({ 'gate-hall': { state: 'closed' } }) }, stuckDoor)
  const token = partyToken(engine.state())

  const events = engine.act({ type: 'drop', at: centre(40) })

  assert.deepEqual(events.map((e) => e.type), ['mechanics', 'door_held'])
  assert.deepEqual(partyToken(engine.state()), token)
})

test('a drop on the next area through a door known to be locked is refused', (t) => {
  const engine = bare(t, { mapData: withDoors({ 'gate-hall': { state: 'locked', lock_known: true } }) })

  refused(() => engine.act({ type: 'drop', at: centre(40) }), DoorLockedError, 'oak door is locked')
})

test('a single step shows its moved card and no route card', (t) => {
  const engine = bare(t)

  const events = engine.act({ type: 'drop', at: centre(40) })

  assert.deepEqual(events.map((e) => e.type), ['moved'])
  assert.ok(!('route' in events[0]!))
})

for (const at of [[35, 50], [500, 500]]) {
  test(`a drop on rock is refused with its reason [${JSON.stringify(at)}]`, (t) => {
    const engine = bare(t)
    const before = engine.state()

    refused(() => engine.act({ type: 'drop', at }), DropError, 'the party knows of no area there')

    assert.deepEqual(engine.state(), before)
  })
}

test('a drop on a hidden area is refused with the reason of rock', (t) => {
  const mapData = pyCopy(ROW_MAP)
  mapData.areas!.end!.fog = 'hidden'
  const engine = bare(t, { mapData, start: 'crypt' })

  refused(() => engine.act({ type: 'drop', at: centre(160) }), DropError, 'the party knows of no area there')
})

for (const at of [null, [1], ['a', 2], 5]) {
  test(`a drop with no point is refused [${JSON.stringify(at)}]`, (t) => {
    const engine = bare(t)

    refused(() => engine.act({ type: 'drop', at }), IllegalActionError, 'a drop needs a point')
  })
}

test('the referee cannot drop the party token', (t) => {
  const engine = bare(t)

  refused(() => engine.act({ type: 'drop', at: centre(40) }, 'referee'), ActorError)
})

test('a drop inside the party area only moves the token with no card', (t) => {
  const engine = bare(t)

  const events = engine.act({ type: 'drop', at: [3, 26] })

  const token = partyToken(engine.state())
  assert.deepEqual(events, [])
  assert.deepEqual([token.area, token.x, token.y], ['gate', 5, 25])
})

test('with snap on the token stands in the middle of the grid space under the drop point', (t) => {
  const engine = bare(t)

  engine.act({ type: 'drop', at: [127, 3] })

  const token = partyToken(engine.state())
  assert.deepEqual([token.area, token.x, token.y], ['crypt', 125, 5])
})

test('with snap off the token stands at the drop point', (t) => {
  const engine = bare(t, { mapData: { ...pyCopy(ROW_MAP), grid: { snap: false } } as MapData })

  engine.act({ type: 'drop', at: [127.5, 3.25] })

  const token = partyToken(engine.state())
  assert.deepEqual([token.x, token.y], [127.5, 3.25])
})

test('a drop with snap false puts the token at the drop point on a map that snaps', (t) => {
  const engine = bare(t)

  engine.act({ type: 'drop', at: [127.5, 3.25], snap: false })

  const token = partyToken(engine.state())
  assert.deepEqual([token.x, token.y], [127.5, 3.25])
})

test('a drop with snap true snaps the token on a map that does not snap', (t) => {
  const engine = bare(t, { mapData: { ...pyCopy(ROW_MAP), grid: { snap: false } } as MapData })

  engine.act({ type: 'drop', at: [127.5, 3.25], snap: true })

  const token = partyToken(engine.state())
  assert.deepEqual([token.x, token.y], [125, 5])
})

test('a drop refuses a snap that is not true or false', (t) => {
  const engine = bare(t)

  refused(() => engine.act({ type: 'drop', at: [127.5, 3.25], snap: 'no' }), DropError, 'snap must be true or false')
})

test('with no grid the token stands at the drop point', (t) => {
  const engine = bare(t, { mapData: { ...pyCopy(ROW_MAP), grid: { type: 'none' } } as MapData })

  engine.act({ type: 'drop', at: [3.5, 26] })

  const token = partyToken(engine.state())
  assert.deepEqual([token.x, token.y], [3.5, 26])
})

test('the digest gives a route one line that does not repeat each step', (t) => {
  const engine = oseEngine(t)

  engine.act({ type: 'drop', at: centre(120) })

  assert.deepEqual(engine.unseenDigest().referee!.split('\n').slice(1), [
    '- The party goes from Gatehouse to Crypt by way of Long Hall, Well Room. Day 1, turn 2. Day 1, turn 3. Day 1, turn 4.',
  ])
})

test('the raw log keeps each step of a route', (t) => {
  const engine = bare(t)

  engine.act({ type: 'drop', at: centre(120) })

  assert.ok(readFileSync(engine.paths.rawLog(1), 'utf8').includes('The party moves from Long Hall to Well Room.'))
})

test('a route into visited areas counts each step for the flextale backtrack trigger', (t) => {
  const root = tempFolder(t)
  const data = join(root, 'data')
  writeTables(data)
  const campaign = makeCampaign(join(root, 'campaign'), { plugins: ['ose', 'flextale'], mapData: { ...pyCopy(ROW_MAP), stocker: 'flextale' } })
  const engine = reopen(campaign, new ScriptedDice([]), {
    ...BUILTIN_PLUGINS, ose: () => new OsePlugin(OSE_DATA_DIR, NO_RULES, null), flextale: () => new FlextalePlugin(data),
  })
  engine.act({ type: 'drop', at: centre(120) })
  assert.equal(encounterState(engine).backtracks, 0)

  engine.act({ type: 'drop', at: centre(0) })

  assert.equal(encounterState(engine).backtracks, 3)
})

test('a drop on another area during combat is refused', (t) => {
  const engine = bare(t, { changes: { combat: { round: 1 } } })

  refused(() => engine.act({ type: 'drop', at: centre(80) }), CombatMoveError)
})

test('a route stops where a hidden trap on an open door springs', (t) => {
  const trap = { state: 'hidden', text: 'A needle in the latch.' }
  const engine = bare(t, { mapData: withDoors({ 'hall-well': { state: 'open', trap } as Door }) })

  const events = engine.act({ type: 'drop', at: centre(120) })

  assert.equal(partyArea(engine.state()), 'well')
  assert.equal((events[0]!.stopped as { reason: string }).reason, 'a trap springs on the oak door')
  assert.ok(events.some((e) => e.type === 'trap_sprung'))
})

/** `ROW_MAP` with a closed door from Long Hall to Well Room listed before an open arch between the same areas. */
function withDoorAndArch(): MapData {
  const mapData = pyCopy(ROW_MAP)
  mapData.connections!.splice(1, 1,
    { id: 'hall-well-door', a: 'hall', b: 'well', label: 'oak door', door: { state: 'closed' } },
    { id: 'hall-well-arch', a: 'hall', b: 'well', label: 'arch' })
  return mapData
}

test('a route steps through the connection it chose when two join the same areas', (t) => {
  const engine = bare(t, { mapData: withDoorAndArch() })

  const events = engine.act({ type: 'drop', at: centre(120) })

  assert.equal(partyArea(engine.state()), 'crypt')
  assert.deepEqual(moved(events).map((e) => e.connection), ['gate-hall', 'hall-well-arch', 'well-crypt'])
})

test('a drop on a connected area takes the open way before a closed door', (t) => {
  const engine = bare(t, { mapData: withDoorAndArch(), start: 'hall' })
  assert.deepEqual((engine.routes().well as { connections: string[] }).connections, ['hall-well-arch'])

  const events = engine.act({ type: 'drop', at: centre(80) })

  assert.deepEqual(moved(events).map((e) => e.connection), ['hall-well-arch'])
})

test('a route stops before a link with a time, which passes with a click of its own', (t) => {
  const mapData = pyCopy(ROW_MAP)
  mapData.connections = mapData.connections!.filter((c) => c.id !== 'well-crypt')
  mapData.links = [{ id: 'road', area: 'well', label: 'road', target: { map: 'level-1', area: 'crypt' }, time: 3600 }]
  const engine = bare(t, { mapData })

  assert.throws(() => engine.act({ type: 'drop', at: centre(120) }), NoRouteError)
  engine.act({ type: 'drop', at: centre(80) })

  assert.deepEqual([partyArea(engine.state()), engine.state().time], ['well', 0])

  engine.act(engine.availableActions().find((a) => a.command.link === 'road')!.command)

  assert.deepEqual([partyArea(engine.state()), engine.state().time], ['crypt', 3600])
})

test('a drop on the passage between two areas steps through it', (t) => {
  const engine = bare(t)

  engine.act({ type: 'drop', at: [35, 15] })

  assert.equal(partyArea(engine.state()), 'hall')
})
