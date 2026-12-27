/**
 * Tests for links, `{type: "move", link: id}`, through `Engine.act` (ADR 0006). Ported from
 * `tests/test_harness_links.py`.
 */
import type { LightSource } from '@solo-rpg/shared/protocol'
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { writeJson } from '../src/campaign.ts'
import { searchDoors } from '../src/doors.ts'
import type { Engine } from '../src/engine.ts'
import { CombatMoveError, DoorLockedError, IllegalActionError, NoConnectionError } from '../src/errors.ts'
import { activeMapId, fog, partyArea, type MapData } from '../src/mapstate.ts'
import { playerState } from '../src/playerview.ts'
import type { Door, State } from '../src/state.ts'
import { OsePlugin } from '../../../plugins/ose/server/index.ts'
import type { PyValue } from '../src/python.ts'
import type { RefereeEvent, ToolResultEvent } from '../src/referee/events.ts'
import { Call, ScriptedReferee } from '../src/referee/scripted.ts'
import { ScriptedDice } from '../src/rng.ts'
import { bareEngine, copyOseTables, goblinFight, HAND_MADE_MAP, makeCampaign, NO_RULES, reopen, tempFolder, writeTable, one } from './fixtures.ts'

const LEVEL_1: MapData = {
  ...HAND_MADE_MAP,
  links: [{ id: 'stairs-down', area: 'crypt', label: 'stairs down', target: { map: 'level-2', area: 'landing' } }],
}

const LEVEL_2: MapData = {
  name: 'Lower Vaults',
  areas: {
    landing: { name: 'Landing', shape: [{ rect: [0, 0, 30, 30] }] },
    vault: { name: 'Vault', shape: [{ rect: [50, 0, 30, 30] }] },
  },
  connections: [{ id: 'landing-vault', a: 'landing', b: 'vault' }],
  links: [{ id: 'stairs-up', area: 'landing', label: 'stairs up', target: { map: 'level-1', area: 'crypt' } }],
}

/** An engine for a campaign on `LEVEL_1` and a hidden `LEVEL_2`, with the party in the crypt of `LEVEL_1`. */
function twoMapEngine(t: TestContext, changes: Partial<State> = {}): Engine {
  return bareEngine(t, { mapData: LEVEL_1, start: 'crypt', extraMaps: { 'level-2': LEVEL_2 }, changes })
}

/** `engine` opened again after `change` edits its saved state. */
function reopened(engine: Engine, change: (state: State) => void): Engine {
  const state = engine.state()
  change(state)
  writeJson(engine.paths.state, state)
  return reopen(engine.paths.root)
}

test('the party takes a link down to the target area of another map', (t) => {
  const engine = twoMapEngine(t)

  engine.act({ type: 'move', link: 'stairs-down' })

  const state = engine.state()
  assert.equal(activeMapId(state), 'level-2')
  assert.equal(partyArea(state), 'landing')
  assert.equal(fog(state, 'landing'), 'explored')
  assert.equal(state.maps['level-2']!.fog, 'known')
})

test('the first entry to a target area emits a wake and a second entry does not', (t) => {
  const engine = twoMapEngine(t)

  const first = engine.act({ type: 'move', link: 'stairs-down' })
  engine.act({ type: 'move', link: 'stairs-up' })
  const second = engine.act({ type: 'move', link: 'stairs-down' })

  assert.deepEqual(first.map((e) => e.type), ['area_revealed', 'wake', 'moved'])
  assert.deepEqual(second, [{
    type: 'moved', map: 'level-2', from_map: 'level-1', from: 'crypt', to: 'landing',
    link: 'stairs-down', text: 'The party takes the stairs down from Crypt to Landing, on Lower Vaults.',
  }])
})

test('the party takes the return link and finds the first map as it left it', (t) => {
  const engine = twoMapEngine(t)
  engine.act({ type: 'move', to: 'hall' })
  engine.act({ type: 'move', to: 'crypt' })
  const left = engine.state().maps['level-1']

  engine.act({ type: 'move', link: 'stairs-down' })
  engine.act({ type: 'move', to: 'vault' })
  engine.act({ type: 'move', to: 'landing' })
  engine.act({ type: 'move', link: 'stairs-up' })

  const state = engine.state()
  assert.equal(activeMapId(state), 'level-1')
  assert.deepEqual(state.maps['level-1'], left)
  assert.deepEqual(state.maps['level-2']!.tokens, [])
})

test('a link with no target changes no map and emits a wake', (t) => {
  const engine = reopened(twoMapEngine(t), (state) => (state.maps['level-1']!.links[0]!.target = null))
  const before = engine.state()

  const events = engine.act({ type: 'move', link: 'stairs-down' })

  assert.deepEqual(events.map((e) => e.type), ['wake'])
  assert.ok((events[0]!.reason as string).includes('stairs-down'))
  const after = engine.state()
  assert.equal(activeMapId(after), 'level-1')
  assert.equal(partyArea(after), 'crypt')
  assert.deepEqual(after.maps, before.maps)
})

test('a link whose target map is named constructor leads to a map that does not exist', (t) => {
  const engine = reopened(twoMapEngine(t), (state) => {
    state.maps['level-1']!.links[0]!.target = { map: 'constructor', area: 'landing' }
  })

  assert.throws(
    () => engine.act({ type: 'move', link: 'stairs-down' }),
    new NoConnectionError("link 'stairs-down' leads to constructor/landing, which does not exist"),
  )
})

test('the engine refuses a link during combat and changes nothing', (t) => {
  const engine = twoMapEngine(t, { combat: goblinFight('level-1') })
  const before = engine.state()

  assert.throws(() => engine.act({ type: 'move', link: 'stairs-down' }), CombatMoveError)

  assert.deepEqual(engine.state(), before)
})

for (const link of ['stairs-up', 'nowhere', null]) {
  test(`a link that is not in the party area is refused [${link}]`, (t) => {
    const engine = twoMapEngine(t)

    assert.throws(() => engine.act({ type: 'move', link }), (e) => e instanceof NoConnectionError && e.message.includes('crypt'))
  })
}

test('the engine offers one available action for each link in the party area', (t) => {
  const actions = twoMapEngine(t).availableActions().filter((a) => a.command.link)

  assert.deepEqual(actions, [{ id: 'link:stairs-down', label: 'Take the stairs down', command: { type: 'move', link: 'stairs-down' } }])
})

/** `twoMapEngine` with `door` on the link down. */
function doorEngine(t: TestContext, door: Door): Engine {
  return reopened(twoMapEngine(t), (state) => (state.maps['level-1']!.links[0]!.door = door))
}

/**
 * An OSE engine on `LEVEL_1`, with no facts, and `LEVEL_2` with `level2Facts`, both stocked by OSE. The wandering table is
 * `ose/w`. The link down takes `time` seconds, or none.
 */
function oseTwoLevelEngine(t: TestContext, rolls: number[], level2Facts: Record<string, PyValue>, time?: number): Engine {
  const root = tempFolder(t)
  copyOseTables(`${root}/data`)
  writeTable(`${root}/data`, 'ose/w', { name: 'ose/w', description: 'd', dice: 'd6', source: 'test', entries: Array<string>(6).fill('bats') })
  const links = [{ ...LEVEL_1.links![0]!, ...(time === undefined ? {} : { time }) }]
  const campaign = makeCampaign(`${root}/ose`, {
    plugins: ['ose'], mapData: { ...LEVEL_1, links, stocker: 'ose' }, start: 'crypt',
    extraMaps: { 'level-2': { ...LEVEL_2, facts: level2Facts, stocker: 'ose' } },
  })
  return reopen(campaign, new ScriptedDice(rolls), { ose: () => new OsePlugin(`${root}/data`, NO_RULES, { table: 'ose/w', interval: 2 }) })
}

const wanderingCards = (events: readonly Record<string, unknown>[]) => events.filter((e) => e.procedure === 'ose.wandering_check')

test('the next wandering check uses the facts of the new map', (t) => {
  const engine = oseTwoLevelEngine(t, [7], { 'ose.dungeon_level': 2, 'ose.wandering_interval': 1, 'ose.wandering_die': 8 })

  const [card, ...others] = wanderingCards(engine.act({ type: 'move', link: 'stairs-down' }))

  assert.deepEqual(others, [])
  assert.deepEqual([card!.dice, card!.rolls, card!.outcome], ['d8', [7], 'none'])
  assert.ok((card!.target as { source: string }).source.includes('level 2'))
})

test('the wandering check on a map with no facts uses the declared defaults', (t) => {
  const engine = oseTwoLevelEngine(t, [4], {})
  engine.act({ type: 'move', to: 'hall' })

  const [card, ...others] = wanderingCards(engine.act({ type: 'move', to: 'crypt' }))

  assert.deepEqual(others, [])
  assert.deepEqual([card!.dice, card!.rolls], ['d6', [4]])
  assert.ok((card!.target as { source: string }).source.includes('level 1'))
})

const SAVED_WANDERING: [Record<string, PyValue>, string][] = [
  [{ 'ose.wandering_chance': '2' }, '2-in-6, every 1 turns, dungeon level 1'],
  [{ 'ose.wandering_chance': 'often' }, '1-in-6, every 1 turns, dungeon level 1'],
  [{ 'ose.wandering_chance': null }, '1-in-6, every 1 turns, dungeon level 1'],
  [{ 'ose.wandering_die': 0 }, '1-in-6, every 1 turns, dungeon level 1'],
]

for (const [facts, source] of SAVED_WANDERING) {
  test(`a saved wandering fact that is not a whole number does not stop a move [${JSON.stringify(facts)}]`, (t) => {
    const engine = oseTwoLevelEngine(t, [4], { 'ose.wandering_interval': 1, ...facts })

    const [card] = wanderingCards(engine.act({ type: 'move', link: 'stairs-down' }))

    assert.equal((card!.target as { source: string }).source, source)
    assert.equal(partyArea(engine.state()), 'landing')
  })
}

const REFUSED_WANDERING: [string, PyValue, string][] = [
  ['ose.wandering_chance', '2', '0 or more, got "2"'],
  ['ose.wandering_chance', 1.5, '0 or more, got 1.5'],
  ['ose.wandering_interval', null, '0 or more, got null'],
  ['ose.wandering_die', 0, '1 or more, got 0'],
]

for (const [key, value, message] of REFUSED_WANDERING) {
  test(`set_map refuses a wandering fact that is not a whole number [${key} ${JSON.stringify(value)}]`, (t) => {
    const engine = oseTwoLevelEngine(t, [], {})

    assert.throws(
      () => engine.act({ type: 'set_map', change: 'fact', key, value, reason: 'x' }, 'referee'),
      (e) => e instanceof IllegalActionError && e.message === `the map fact ${key} must be a whole number of ${message}`,
    )

    assert.deepEqual(engine.state().maps['level-1']!.facts, {})
  })
}

test('a saved wandering interval that is not a number reads as the default', (t) => {
  const engine = oseTwoLevelEngine(t, [], { 'ose.wandering_interval': 'often' })

  engine.act({ type: 'move', link: 'stairs-down' })

  assert.equal(partyArea(engine.state()), 'landing')
})

test('the turn clock and the light continue across the change of map', (t) => {
  const engine = oseTwoLevelEngine(t, [4], { 'ose.wandering_table': null })
  engine.act({ type: 'move', to: 'hall' })
  engine.act({ type: 'move', to: 'crypt' })

  engine.act({ type: 'move', link: 'stairs-down' })
  engine.act({ type: 'move', to: 'vault' })

  assert.equal(Math.floor(engine.state().time! / 600), 4)
  assert.deepEqual((engine.state().light as LightSource[])[0]!.remaining, { value: 1200, max: 3600 })
})

const HOUR = 3600
const EVERY_TURN = { 'ose.wandering_interval': 1 }
const linkLabel = (engine: Engine) => engine.availableActions().find((a) => a.command.link)!.label

test('a link passes its link time before the party arrives, and no wandering check or OSE warning follows', (t) => {
  const engine = oseTwoLevelEngine(t, [], EVERY_TURN, 4 * HOUR)

  const events = engine.act({ type: 'move', link: 'stairs-down' })

  assert.deepEqual(events.map((e) => e.type), ['time_passed', 'light_out', 'area_revealed', 'wake', 'moved'])
  assert.deepEqual([events[0]!.link_time, events[0]!.seconds, events[0]!.text], [true, 24 * 600, 'The party travels for 4 hours.'])
  const state = engine.state()
  assert.equal(state.time, 24 * 600)
  assert.deepEqual([activeMapId(state), partyArea(state)], ['level-2', 'landing'])
  assert.deepEqual(state.light, [])
})

test('the dungeon turns and the wandering checks go on after a link time', (t) => {
  const engine = oseTwoLevelEngine(t, [6], EVERY_TURN, 4 * HOUR)
  engine.act({ type: 'move', link: 'stairs-down' })

  const events = engine.act({ type: 'move', to: 'vault' })

  assert.equal(engine.state().time, 25 * 600)
  assert.equal(wanderingCards(events).length, 1)
  assert.ok(events.some((e) => e.type === 'ose.darkness'))
  assert.ok(!events.some((e) => e.type === 'ose.rest_due'))
})

test('a door that holds a link with a link time costs a dungeon turn and not the link time', (t) => {
  const engine = oseTwoLevelEngine(t, [6], {}, 4 * HOUR)
  engine.act({ type: 'set_map', change: 'door', link: 'stairs-down', door: { state: 'closed' }, reason: 'A gate.' }, 'referee')

  const events = engine.act({ type: 'move', link: 'stairs-down' })

  assert.ok(events.some((e) => e.type === 'door_held'))

  assert.equal(partyArea(engine.state()), 'crypt')
  assert.equal(engine.state().time, 600)
})

for (const [time, label] of [
  [undefined, 'Take the stairs down'],
  [4 * HOUR, 'Take the stairs down (4 hours)'],
  [HOUR, 'Take the stairs down (1 hour)'],
  [48 * HOUR, 'Take the stairs down (2 days)'],
  [36 * HOUR, 'Take the stairs down (1 day 12 hours)'],
  [HOUR / 2, 'Take the stairs down (30 minutes)'],
] as const) {
  test(`the action of a link of ${time ?? 'no'} seconds reads "${label}"`, (t) => {
    assert.equal(linkLabel(oseTwoLevelEngine(t, [], {}, time)), label)
  })
}

test('the player sees the time of a link', (t) => {
  assert.equal(playerState(oseTwoLevelEngine(t, [], {}, HOUR).state()).maps['level-1']!.links[0]!.time, HOUR)
})

async function toolResults(engine: Engine, calls: ReturnType<typeof Call>[], text: string): Promise<ToolResultEvent[]> {
  const referee = new ScriptedReferee(engine, engine.paths, [calls])
  const events: RefereeEvent[] = []
  for await (const event of referee.turn(text)) events.push(event)
  return events.filter((e): e is ToolResultEvent => e.type === 'tool_result')
}

test('a scripted referee takes the staircase down and back', async (t) => {
  const engine = oseTwoLevelEngine(t, [7, 4], { 'ose.dungeon_level': 2, 'ose.wandering_interval': 1, 'ose.wandering_die': 8 })
  const level1 = engine.state().maps['level-1']!

  const [down, up] = await toolResults(engine, [
    Call('mcp__engine__move', { link: 'stairs-down' }), Call('mcp__engine__move', { link: 'stairs-up' }),
  ], 'Take the stairs.')

  assert.ok(down!.ok, JSON.stringify(down))
  const output = (result: ToolResultEvent) => result.output as { map: string; area: string }
  assert.deepEqual([output(down!).map, output(down!).area], ['level-2', 'landing'])
  assert.deepEqual(wanderingCards(down!.events).map((c) => [c.dice, c.rolls]), [['d8', [7]]])
  assert.deepEqual([output(up!).map, output(up!).area], ['level-1', 'crypt'])
  assert.deepEqual(wanderingCards(up!.events).map((c) => [c.dice, c.rolls]), [['d6', [4]]])
  const after = engine.state().maps['level-1']!
  const fogs = (map: typeof after) => Object.entries(map.areas).map(([id, a]) => [id, a.fog])
  assert.deepEqual(fogs(after), fogs(level1))
  assert.deepEqual(after.tokens, level1.tokens)
})

test('the state tool lists the declared map facts with their defaults', async (t) => {
  const engine = oseTwoLevelEngine(t, [], {})

  const result = one(await toolResults(engine, [Call('mcp__engine__state', {})], 'Look.'))

  const facts = (result.output as { map_facts: { key: string; default: unknown }[] }).map_facts
  const byKey = new Map(facts.map((f) => [f.key, f]))
  assert.equal(byKey.get('ose.dungeon_level')!.default, 1)
  assert.deepEqual(byKey.get('ose.wandering_table'), {
    key: 'ose.wandering_table', default: 'ose/w', plugin: 'ose', description: 'The wandering monster table, or null for no wandering checks.',
  })
})

test('a closed door on a link opens before the party takes it', (t) => {
  const engine = doorEngine(t, { state: 'closed' })

  const events = engine.act({ type: 'move', link: 'stairs-down' })

  assert.deepEqual(events[0], { type: 'door_opened', map: 'level-1', link: 'stairs-down', text: 'The party opens the stairs down.' })
  assert.equal(activeMapId(engine.state()), 'level-2')
  assert.equal(engine.state().maps['level-1']!.links[0]!.door!.state, 'open')
})

test('a locked door on a link holds the party and then refuses the link', (t) => {
  const engine = doorEngine(t, { state: 'locked' })

  const held = engine.act({ type: 'move', link: 'stairs-down' })

  assert.deepEqual(held.map((e) => e.type), ['door_locked'])
  assert.equal(activeMapId(engine.state()), 'level-1')
  assert.throws(() => engine.act({ type: 'move', link: 'stairs-down' }), DoorLockedError)
  assert.deepEqual(engine.availableActions().filter((a) => a.link).map((a) => a.id), [])
})

test('the party closes the open door of a link with a door action', (t) => {
  const engine = doorEngine(t, { state: 'open' })
  const [close, ...others] = engine.availableActions().filter((a) => a.command.type === 'door')
  assert.equal(others.length, 0)

  engine.act(close!.command)

  assert.equal(close!.id, 'door:link:stairs-down:close')
  assert.equal(close!.link, 'stairs-down')
  assert.equal(engine.state().maps['level-1']!.links[0]!.door!.state, 'closed')
})

test('the player sees a locked link door as closed', (t) => {
  const [link, ...others] = playerState(doorEngine(t, { state: 'locked' }).state()).maps['level-1']!.links

  assert.equal(others.length, 0)
  assert.deepEqual(link!.door, { state: 'closed' })
})

test('a link with a hidden secret door is not shown offered or taken', (t) => {
  const engine = doorEngine(t, { state: 'closed', secret: 'hidden' })

  assert.deepEqual(playerState(engine.state()).maps['level-1']!.links, [])
  assert.deepEqual(engine.availableActions().filter((a) => a.link || a.id.startsWith('link:')), [])
  assert.throws(() => engine.act({ type: 'move', link: 'stairs-down' }), { name: 'NoConnectionError', message: "no link 'stairs-down' in 'crypt'" })
})

test('a search finds the secret door and the trap of a link in the party area', (t) => {
  const state = doorEngine(t, { state: 'closed', secret: 'hidden', trap: { state: 'hidden', text: 'Loose steps.' } }).state()

  const events = searchDoors(state)

  assert.deepEqual(events.map((e) => [e.type, e.link]), [['secret_door_found', 'stairs-down'], ['trap_found', 'stairs-down']])
  assert.deepEqual(state.maps['level-1']!.links[0]!.door, { state: 'closed', secret: 'found', trap: { state: 'found', text: 'Loose steps.' } })
})

test('taking a link whose door has a hidden trap springs it with a wake', (t) => {
  const engine = doorEngine(t, { state: 'open', trap: { state: 'hidden', text: 'Loose steps.' } })

  const events = engine.act({ type: 'move', link: 'stairs-down' })

  assert.deepEqual(events.map((e) => e.type).slice(0, 2), ['trap_sprung', 'wake'])
  assert.equal(activeMapId(engine.state()), 'level-2')
  assert.equal(engine.state().maps['level-1']!.links[0]!.door!.trap!.state, 'spent')
})
