/**
 * Tests for the OSE dungeon turn through `Engine.act`: Search, Listen, Rest, light, and the wandering trigger. Ported
 * from `tests/test_harness_dungeon_turn.py`.
 */
import type { LightSource } from '@solo-rpg/shared/protocol'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Combat } from '../src/combat.ts'
import type { Engine } from '../src/engine.ts'
import { PluginError, UnknownCommandError } from '../src/errors.ts'
import type { MapData } from '../src/mapstate.ts'
import { DEFAULT_WANDERING } from '../../../plugins/ose/server/dungeon-turn.ts'
import { oseData } from '../../../plugins/ose/server/data.ts'
import { OsePlugin } from '../../../plugins/ose/server/index.ts'
import type { PyValue } from '../src/python.ts'
import { Registry, type Plugin } from '../src/registry.ts'
import { RuntimeError } from '../src/rng.ts'
import { ScriptedDice } from '../src/rng.ts'
import { loadTable } from '../src/tables.ts'
import { copyOseTables, HAND_MADE_MAP, makeCampaign, NO_RULES, OSE_DATA_DIR, reopen, settlement, tempFolder, wakes, writeTable } from './fixtures.ts'

const WANDERING_TABLE = {
  name: 'ose/w', description: 'd', dice: 'd6', source: 'test',
  entries: ['bats', 'spiders', 'goblins', 'jelly', 'ghouls', 'rats'],
}
const SEARCH_TABLE = {
  name: 'ose/searching', description: 'd', dice: 'd6', source: 'OSE p12',
  entries: ['Found.', ...Array<string>(5).fill('Nothing found.')],
}
const LISTEN_TABLE = {
  name: 'ose/listen-at-door', description: 'd', dice: 'd6', source: 'OSE p12',
  entries: ['A sound is heard.', ...Array<string>(5).fill('Nothing heard.')],
}

const NO_WANDERING = { wandering: null }

interface EngineOptions {
  wandering?: Record<string, PyValue> | null
  /** The stocker of the start map. Default: `ose`. */
  stocker?: string | null
  /** A second map, with the id `town`. */
  town?: MapData
}

/** An engine on `makeCampaign` with the OSE ruleset, whose data folder holds the test tables, and `rolls`. */
function engineWith(t: TestContext, rolls: number[], options: EngineOptions = {}): Engine {
  const root = tempFolder(t)
  const data = join(root, 'data')
  copyOseTables(data)
  for (const table of [WANDERING_TABLE, SEARCH_TABLE, LISTEN_TABLE]) writeTable(data, table.name, table)
  const wandering = options.wandering === undefined ? DEFAULT_WANDERING : options.wandering
  const mapData = { ...HAND_MADE_MAP, stocker: options.stocker === undefined ? 'ose' : options.stocker }
  const campaign = makeCampaign(join(root, 'campaign'), { plugins: ['ose'], mapData, extraMaps: options.town ? { town: options.town } : {} })
  return reopen(campaign, new ScriptedDice(rolls), { ose: () => new OsePlugin(data, NO_RULES, wandering) })
}

const run = (engine: Engine, name: string) => engine.act({ type: 'procedure', name })
const types = (events: { type: string }[]) => events.map((e) => e.type)
/** The dungeon turn number from engine time, and the OSE rest counter. */
const dungeon = (engine: Engine) => {
  const state = engine.state()
  return { turn: Math.floor(state.time! / 600), turns_since_rest: oseData(state).turns_since_rest }
}
const light = (engine: Engine) => engine.state().light as LightSource[]

test('search is an available action', (t) => {
  const ids = engineWith(t, []).availableActions().map((a) => a.id)

  for (const id of ['ose.search', 'ose.listen', 'ose.rest']) assert.ok(ids.includes(id), id)
})

test('search shows a mechanics card for the roll', (t) => {
  const [card] = run(engineWith(t, [1]), 'ose.search')

  assert.equal(card!.type, 'mechanics')
  assert.equal(card!.procedure, 'ose.search')
  assert.deepEqual([card!.dice, card!.rolls, card!.total], ['d6', [1], 1])
  assert.deepEqual([card!.outcome, card!.tone], ['found', 'good'])
  assert.ok((card!.text as string).endsWith('Found.'))
  const cite = card!.cite as { rule: string; pages: string }
  assert.deepEqual([cite.rule, cite.pages], ['ose.searching', '13'])
})

test('search takes a turn and burns the torch', (t) => {
  const engine = engineWith(t, [2])

  const events = run(engine, 'ose.search')

  assert.deepEqual(types(events), ['mechanics', 'time_passed'])
  assert.equal(dungeon(engine).turn, 1)
  assert.equal(light(engine)[0]!.remaining.value, 3000)
})

test('listen rolls the listen table and takes a turn', (t) => {
  const engine = engineWith(t, [1])

  const [card] = run(engine, 'ose.listen')

  assert.equal(card!.procedure, 'ose.listen')
  assert.equal(card!.outcome, 'heard')
  assert.ok((card!.text as string).endsWith('A sound is heard.'))
  assert.equal(dungeon(engine).turn, 1)
})

test('rest takes a turn without a roll and resets the rest clock', (t) => {
  const engine = engineWith(t, [2], NO_WANDERING)
  run(engine, 'ose.search')
  assert.equal(dungeon(engine).turns_since_rest, 1)

  const events = run(engine, 'ose.rest')

  assert.deepEqual(types(events), ['time_passed'])
  assert.deepEqual([events[0]!.seconds, events[0]!.rested, events[0]!.text], [600, true, 'Day 1, turn 3. The party rests.'])
  assert.equal(dungeon(engine).turns_since_rest, 0)
})

test('a dungeon turn passes engine time and the clock reads the turn from it, with no state.dungeon', (t) => {
  const engine = engineWith(t, [2], NO_WANDERING)

  const [, passed] = run(engine, 'ose.search')

  assert.ok(!Object.hasOwn(engine.state(), 'dungeon'))
  assert.deepEqual([passed!.from, passed!.to, passed!.crossed], [0, 600, { round: 60, turn: 1, day: 0 }])
  assert.equal(passed!.text, 'Day 1, turn 2.')
  assert.equal(engine.statusLine().clock, 'Day 1, turn 2')
})

test('the clock reads the day of the campaign and the dungeon turn of that day', (t) => {
  const engine = engineWith(t, [])
  const clocks = [[0, 'turn'], [143, 'turn'], [144, 'turn'], [3, 'day']].map(([amount, unit]) => {
    engine.act({ type: 'set_time', amount, unit })
    return engine.statusLine().clock
  })

  assert.deepEqual(clocks, ['Day 1, turn 1', 'Day 1, turn 144', 'Day 2, turn 1', 'Day 4, turn 1'])
})

test('the rest counter grows by the dungeon turns of each time_passed and says when a rest is due', (t) => {
  const engine = engineWith(t, [], NO_WANDERING)
  for (let i = 0; i < 5; i++) engine.act({ type: 'move', to: i % 2 ? 'gate' : 'hall' })
  assert.equal(dungeon(engine).turns_since_rest, 5)

  const events = engine.act({ type: 'move', to: 'gate' })

  assert.equal(dungeon(engine).turns_since_rest, 6)
  assert.deepEqual(events.filter((e) => e.type === 'ose.rest_due').map((e) => e.text), ['The party must rest.'])
})

test('the wandering check runs on the second turn only', (t) => {
  const engine = engineWith(t, [2, 2, 4])

  const first = run(engine, 'ose.search')
  const second = run(engine, 'ose.search')

  assert.deepEqual(types(first), ['mechanics', 'time_passed'])
  assert.deepEqual(types(second), ['mechanics', 'time_passed', 'mechanics'])
  const check = second[2]!
  assert.equal(check.procedure, 'ose.wandering_check')
  assert.deepEqual([check.dice, check.rolls, check.outcome, check.tone], ['d6', [4], 'none', 'good'])
  assert.equal(check.text, 'Wandering monster check: rolled 4, needs 1-in-6. No encounter.')
  assert.equal(check.detail, 'd6 4, 1-in-6, every 2 turns')
  assert.deepEqual(check.target, { value: 1, compare: '<=', source: '1-in-6, every 2 turns, dungeon level 1' })
})

const KEEP = {
  type: 'make_map', source: 'referee', map: 'keep', name: 'Keep', reason: 'a ruined keep', size: [100, 40],
  areas: [
    { id: 'yard', name: 'Yard', shape: [{ rect: [0, 0, 30, 30] }] },
    { id: 'tower', name: 'Tower', shape: [{ rect: [50, 0, 30, 30] }] },
  ],
  connections: [{ id: 'yard-tower', a: 'yard', b: 'tower' }],
}

test('on a referee map in an ose campaign the wandering check runs every two dungeon turns', (t) => {
  const engine = engineWith(t, [2, 2, 4, 2, 2, 5], { stocker: null })
  engine.act(KEEP, 'referee')
  engine.act({ type: 'place_party', map: 'keep', area: 'yard', reason: 'the party climbs in' }, 'referee')

  const checks = [1, 2, 3, 4].map(() => run(engine, 'ose.search').filter((e) => e.procedure === 'ose.wandering_check').length)

  assert.equal(engine.state().maps.keep!.stocker, 'ose')
  assert.deepEqual(checks, [0, 1, 0, 1])
})

test('on a map with no stocker no wandering check rolls', (t) => {
  const engine = engineWith(t, [2, 2, 2, 2], { stocker: null }) // ScriptedDice runs out if a check rolls

  const events = [1, 2, 3, 4].flatMap(() => run(engine, 'ose.search'))

  assert.deepEqual(events.filter((e) => e.procedure === 'ose.wandering_check'), [])
})

test('the referee sets the stocker of a map to none and the wandering check stops', (t) => {
  const engine = engineWith(t, [2, 2]) // ScriptedDice runs out if a check rolls

  engine.act({ type: 'set_map', change: 'stocker', stocker: null, reason: 'a quiet keep' }, 'referee')
  const events = [1, 2].flatMap(() => run(engine, 'ose.search'))

  assert.deepEqual(events.filter((e) => e.procedure === 'ose.wandering_check'), [])
})

const TOWN: MapData = { ...settlement(), links: [{ id: 'road', area: 'hall', label: 'road', target: { map: 'level-1', area: 'gate' } }] }

/** `engineWith` with the party at the gate of the settlement `town`. */
function engineInTown(t: TestContext, rolls: number[], town = TOWN): Engine {
  const engine = engineWith(t, rolls, { town })
  engine.act({ type: 'place_party', map: 'town', area: 'gate', reason: 'the party arrives' }, 'referee')
  return engine
}

test('three days on a settlement bring no check, no encounter, no rest warning and no darkness warning', (t) => {
  const engine = engineInTown(t, []) // ScriptedDice runs out if a check rolls

  const events = engine.act({ type: 'pass_time', amount: 3, unit: 'day' }, 'referee')

  assert.deepEqual(types(events), ['time_passed', 'light_out'])
  assert.equal(dungeon(engine).turns_since_rest, 0)
  assert.equal(engine.statusLine().clock, 'Day 4, turn 1')
  assert.ok(readFileSync(engine.paths.stateNote, 'utf8').includes('Light: none'))
})

test('a move on a settlement passes no engine time', (t) => {
  const engine = engineInTown(t, [])

  const events = engine.act({ type: 'move', to: 'hall' })

  assert.ok(types(events).includes('moved'))
  assert.equal(engine.state().time, 0)
})

test('a try at a door that holds passes no engine time on a settlement', (t) => {
  const engine = engineInTown(t, [6], { ...TOWN, connections: [{ id: 'gate-hall', a: 'gate', b: 'hall', door: { state: 'closed' } }] })

  const events = engine.act({ type: 'move', to: 'hall' })

  assert.ok(types(events).includes('door_held'))
  assert.equal(engine.state().time, 0)
})

test('search and listen roll on a settlement and pass no engine time', (t) => {
  const engine = engineInTown(t, [2, 1])

  const events = ['ose.search', 'ose.listen'].map((name) => run(engine, name))

  assert.deepEqual(events.map((e) => [types(e), e[0]!.outcome]), [[['mechanics'], 'nothing'], [['mechanics', 'wake'], 'heard']])
  assert.equal(engine.state().time, 0)
  assert.equal(light(engine)[0]!.remaining.value, 3600)
})

test('the rest of one turn is refused on a settlement and points to the inn', (t) => {
  const engine = engineInTown(t, [])

  assert.throws(() => run(engine, 'ose.rest'), /no dungeon turn runs on a settlement: rest there for a day at the inn/)
})

test('a long rest that the Referee passes in the dungeon puts the rest counter at 0 and brings no rest warning', (t) => {
  const engine = engineWith(t, [2], NO_WANDERING)
  run(engine, 'ose.search')

  const events = engine.act({ type: 'pass_time', amount: 48, unit: 'turn', rest: true }, 'referee')

  assert.ok(!types(events).includes('ose.rest_due'))
  assert.equal(dungeon(engine).turns_since_rest, 0)
})

test('the dungeon rules run again when the party leaves the settlement for a dungeon', (t) => {
  const engine = engineInTown(t, [4, 4, 4])
  engine.act({ type: 'pass_time', amount: 1, unit: 'day' }, 'referee')
  engine.act({ type: 'move', to: 'hall' })

  const events = [{ link: 'road' }, ...['hall', 'gate', 'hall', 'gate', 'hall'].map((to) => ({ to }))]
    .map((step) => engine.act({ type: 'move', ...step }))

  assert.deepEqual(events.map((e) => e.filter((event) => event.procedure === 'ose.wandering_check').length), [0, 1, 0, 1, 0, 1])
  assert.deepEqual(events.map((e) => types(e).includes('ose.darkness')), Array(6).fill(true))
  assert.deepEqual(events.map((e) => types(e).includes('ose.rest_due')), [false, false, false, false, false, true])
  assert.equal(engine.state().time, 86400 + 6 * 600)
})

const A_DAY = { amount: 1, unit: 'day' }

test('a link time of a day to a settlement passes once and leaves the rest counter as it was', (t) => {
  const engine = engineWith(t, [2], { town: TOWN })
  engine.act({
    type: 'set_map', change: 'add_link', reason: 'the road to town',
    link: { id: 'to-town', area: 'gate', label: 'road', target: { map: 'town', area: 'hall' }, time: A_DAY },
  }, 'referee')
  run(engine, 'ose.search')

  const events = engine.act({ type: 'move', link: 'to-town' })

  assert.deepEqual(events.filter((e) => e.type === 'time_passed').map((e) => [e.seconds, e.link_time]), [[86400, true]])
  assert.ok(!types(events).some((type) => ['mechanics', 'ose.rest_due', 'ose.darkness'].includes(type)))
  assert.equal(engine.statusLine().clock, 'Day 2, turn 2')
  assert.equal(dungeon(engine).turns_since_rest, 1)
})

test('a link time of a day from a settlement passes once, and the dungeon turns count from the arrival', (t) => {
  const engine = engineInTown(t, [])
  engine.act({ type: 'set_map', change: 'link_time', link: 'road', time: A_DAY, reason: 'a long road' }, 'referee')
  engine.act({ type: 'move', to: 'hall' })

  const events = engine.act({ type: 'move', link: 'road' })

  assert.deepEqual(events.filter((e) => e.type === 'time_passed').map((e) => [e.seconds, e.link_time]), [[86400, true]])
  assert.ok(!types(events).some((type) => ['mechanics', 'ose.rest_due', 'ose.darkness'].includes(type)))
  assert.equal(engine.statusLine().clock, 'Day 2, turn 1')
  assert.equal(dungeon(engine).turns_since_rest, 0)

  engine.act({ type: 'move', to: 'hall' })

  assert.equal(engine.statusLine().clock, 'Day 2, turn 2')
  assert.equal(dungeon(engine).turns_since_rest, 1)
})

// search, search, check 1 (hit), monster 3, distance 3+4, surprise 6 and 5, reaction 1+1, hp d8 4, initiative 5 vs 2
const HIT_ROLLS = [2, 2, 1, 3, 3, 4, 6, 5, 1, 1, 4, 5, 2]

test('a wandering hit shows its card and an encounter of the rolled monster', (t) => {
  const engine = engineWith(t, HIT_ROLLS, { wandering: { table: 'ose/w', interval: 2 } })
  run(engine, 'ose.search')

  const events = run(engine, 'ose.search')

  const encounter = events.find((e) => e.type === 'encounter')!
  assert.deepEqual([events[2]!.outcome, events[2]!.tone], ['encounter', 'bad'])
  assert.deepEqual([encounter.cause, encounter.monsters], ['wandering', 'goblins'])
})

test('no wandering config means no check', (t) => {
  const engine = engineWith(t, [2, 2], NO_WANDERING)

  run(engine, 'ose.search')
  const events = run(engine, 'ose.search')

  assert.deepEqual(types(events), ['mechanics', 'time_passed'])
})

test('the torch goes out after six turns', (t) => {
  const engine = engineWith(t, [], NO_WANDERING)
  for (let i = 0; i < 5; i++) run(engine, 'ose.rest')

  const events = run(engine, 'ose.rest')

  assert.deepEqual(types(events), ['time_passed', 'light_out', 'ose.darkness'])
  assert.deepEqual(light(engine), [])
})

test('the state note shows the turn and the light', (t) => {
  const engine = engineWith(t, [], NO_WANDERING)
  run(engine, 'ose.rest')

  const note = readFileSync(engine.paths.stateNote, 'utf8')

  assert.ok(note.includes('Time: Day 1, turn 2'), note)
  assert.ok(note.includes('Light: torch 5/6 (Brannoc)'), note)
})

test('the state note reports darkness', (t) => {
  const engine = engineWith(t, [], NO_WANDERING)
  for (let i = 0; i < 6; i++) run(engine, 'ose.rest')

  const note = readFileSync(engine.paths.stateNote, 'utf8')

  assert.ok(note.includes('Light: darkness'), note)
})

test('the raw log records the mechanics card text', (t) => {
  const engine = engineWith(t, [1], NO_WANDERING)

  run(engine, 'ose.search')

  assert.ok(readFileSync(engine.paths.rawLog(1), 'utf8').includes('Search: rolled 1 on d6. Found.'))
})

test('a failed procedure leaves the turn unchanged', (t) => {
  const engine = engineWith(t, [], NO_WANDERING) // no scripted roll for the search

  assert.throws(() => run(engine, 'ose.search'), RuntimeError)

  assert.equal(dungeon(engine).turn, 0)
})

test('an unknown procedure is refused', (t) => {
  assert.throws(() => run(engineWith(t, []), 'dance'), UnknownCommandError)
})

test('the default wandering table ships with the ose data', () => {
  assert.ok(loadTable(DEFAULT_WANDERING.table as string, OSE_DATA_DIR).entries!.length)
})

/** A plugin whose `ping` procedure emits a `ping.ping` event and whose trigger answers it. */
function pingPlugin(loop = false): Plugin {
  return {
    name: 'ping',
    kind: 'ruleset',
    register(registry) {
      for (const name of ['ping.ping', 'ping.pong', 'ping.echo'] as const) registry.addEvent(name, 'broadcast', 'A ping test event.')
      registry.addProcedure('ping.ping', () => [{ type: 'ping.ping', text: 'ping' }])
      const reply = loop ? 'ping.ping' : 'ping.pong'
      registry.addTrigger('ping.ping', () => [{ type: reply, text: reply }])
      registry.addTrigger('ping.pong', () => [{ type: 'ping.echo', text: 'echo' }])
    },
  }
}

function pingEngine(t: TestContext, loop: boolean): Engine {
  return reopen(makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['ping'] }), new ScriptedDice([]), { ping: () => pingPlugin(loop) })
}

test('trigger events follow their source event and fire further triggers', (t) => {
  assert.deepEqual(types(pingEngine(t, false).act({ type: 'procedure', name: 'ping.ping' })), ['ping.ping', 'ping.pong', 'ping.echo'])
})

test('triggers that fire each other forever are stopped', (t) => {
  assert.throws(() => pingEngine(t, true).act({ type: 'procedure', name: 'ping.ping' }), PluginError)
})

test('a procedure with an unknown confirm level is not accepted', () => {
  assert.throws(() => new Registry().addProcedure('x', () => [], 'sometimes'), PluginError)
})

test('moving takes a dungeon turn and burns the torch', (t) => {
  const engine = engineWith(t, [], NO_WANDERING)

  const events = engine.act({ type: 'move', to: 'hall' })

  assert.deepEqual(types(events), ['area_revealed', 'wake', 'moved', 'time_passed'])
  assert.equal(dungeon(engine).turn, 1)
  assert.equal(light(engine)[0]!.remaining.value, 3000)
})

test('moving runs the wandering check on the second turn', (t) => {
  const engine = engineWith(t, [2, 4])
  run(engine, 'ose.search')

  const events = engine.act({ type: 'move', to: 'hall' })

  assert.deepEqual(events.filter((e) => e.type === 'mechanics').map((e) => e.procedure), ['ose.wandering_check'])
})

test('a wandering encounter starts combat with the rolled monsters', (t) => {
  const engine = engineWith(t, HIT_ROLLS, { wandering: { table: 'ose/w', interval: 2 } })
  run(engine, 'ose.search')

  const events = run(engine, 'ose.search')

  const combat = engine.state().combat as Combat
  assert.ok(types(events).includes('combat_started'))
  const tokens = engine.state().maps[combat.map!]!.tokens.filter((token) => token.kind === 'monster')
  assert.equal(tokens.length, 1)
  assert.equal(tokens[0]!.area, 'gate')
  assert.deepEqual(combat.rows.map((m) => [m.name, (m.hp as { value: number }).value, m.token]), [['goblin', 4, tokens[0]!.id]])
  assert.ok(!Object.hasOwn(events.find((e) => e.type === 'combat_started')!, 'outcome'))
})

test('a wandering check that finds no monster raises no wake', (t) => {
  const engine = engineWith(t, [2, 2, 4])
  run(engine, 'ose.search')

  assert.deepEqual(wakes(run(engine, 'ose.search')), [])
})

test('a wandering check that finds a monster wakes the referee', (t) => {
  const engine = engineWith(t, HIT_ROLLS, { wandering: { table: 'ose/w', interval: 2 } })
  run(engine, 'ose.search')

  const [wake, ...others] = wakes(run(engine, 'ose.search'))

  assert.deepEqual(others, [])
  assert.ok((wake!.reason as string).includes('goblins'))
})

for (const name of ['ose.search', 'ose.listen']) {
  test(`a search or listen that finds something wakes the referee and one that fails does not[${name}]`, (t) => {
    const engine = engineWith(t, [1, 2], NO_WANDERING)

    assert.equal(wakes(run(engine, name)).length, 1)
    assert.deepEqual(wakes(run(engine, name)), [])
  })
}

test('a wandering encounter places one group token in the party area', (t) => {
  const engine = engineWith(t, HIT_ROLLS, { wandering: { table: 'ose/w', interval: 2 } })
  run(engine, 'ose.search')

  run(engine, 'ose.search')

  const state = engine.state()
  const tokens = state.maps[state.active_map!]!.tokens.filter((token) => token.kind === 'monster')
  assert.equal(tokens.length, 1)
  assert.deepEqual([tokens[0]!.ref, tokens[0]!.label, tokens[0]!.area], ['goblin', 'goblin', 'gate'])
})
