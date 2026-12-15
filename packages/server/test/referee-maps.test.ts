/** Tests for the Referee tools `make_map` and `place_party`, run through the scripted Referee. Ported from `tests/test_harness_referee_maps.py`. */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import type { RefereeEvent, ToolResultEvent } from '../src/referee/events.ts'
import { Call, ScriptedReferee, type Step } from '../src/referee/scripted.ts'
import { makeEngine as flextaleEngine } from './flextale-fakes.ts'
import { makeCampaign, NO_WANDERING_PLUGINS, reopen, tempFolder, one } from './fixtures.ts'

const MAKE_MAP = 'mcp__engine__make_map'
const PLACE_PARTY = 'mcp__engine__place_party'

const SHIP = {
  source: 'referee',
  map: 'ship',
  name: "The Gull's Wake",
  reason: 'The party books passage south.',
  grid: { type: 'square', size: 5, distance: 5, units: 'ft' },
  size: [120, 40],
  ground: 'sea',
  areas: [
    {
      id: 'deck', name: 'Main deck', terrain: 'deck', fog: 'explored',
      shape: [{ poly: [[10, 5], [90, 5], [110, 20], [90, 35], [10, 35]] }],
      features: [{ label: 'main mast', at: [50, 20], kind: 'mast' }],
    },
    { id: 'hold', name: 'Hold', terrain: 'floor' },
    { id: 'cabin', name: "Captain's cabin", terrain: 'floor', shape: [{ rect: [0, 10, 10, 20] }] },
  ],
  connections: [
    { id: 'hatch', a: 'deck', b: 'hold', label: 'hatch' },
    { id: 'cabin-door', a: 'deck', b: 'cabin' },
  ],
}

/** `open_engine(make_campaign(...))` of `harness_fixtures.py`: OSE with no wandering checks, the party at the gate. */
function engineAtGate(t: TestContext): Engine {
  return reopen(makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['ose'] }), undefined, NO_WANDERING_PLUGINS)
}

async function runTurn(engine: Engine, ...steps: Step[]): Promise<ToolResultEvent[]> {
  const referee = new ScriptedReferee(engine, engine.paths, [steps])
  const events: RefereeEvent[] = []
  for await (const event of referee.turn('Go on.')) events.push(event)
  return events.filter((e): e is ToolResultEvent => e.type === 'tool_result')
}

type Output = Record<string, unknown>

test('a scripted referee makes a hidden map and learns where the engine laid out areas', async (t) => {
  const engine = engineAtGate(t)

  const result = one(await runTurn(engine, Call(MAKE_MAP, SHIP)))

  assert.ok(result.ok, result.error)
  const state = engine.state()
  const ship = state.maps.ship!
  assert.equal(ship.fog, 'hidden')
  assert.equal(ship.areas.deck!.features![0]!.kind, 'mast')
  assert.equal(state.active_map, 'level-1')
  const output = result.output as Output
  assert.equal(output.map, 'ship')
  assert.deepEqual(output.laid_out, { hold: ship.areas.hold!.shape })
  assert.deepEqual(result.events.map((e) => e.type), ['map_made'])
})

test('the referee reads every structure problem in a refused map', async (t) => {
  const engine = engineAtGate(t)
  const bad = JSON.parse(JSON.stringify(SHIP)) as typeof SHIP
  bad.areas.push({ id: 'deck', name: 'Second deck' } as (typeof SHIP.areas)[number])
  bad.connections.push({ id: 'plank', a: 'deck', b: 'dock' })

  const result = one(await runTurn(engine, Call(MAKE_MAP, bad)))

  assert.equal(result.ok, false)
  assert.ok(result.error!.includes("area id 'deck'"))
  assert.ok(result.error!.includes("'dock'"))
  assert.ok(!('ship' in engine.state().maps))
})

test('a scripted referee places the party on the new map with a card', async (t) => {
  const engine = engineAtGate(t)

  const [, placed] = await runTurn(
    engine,
    Call(MAKE_MAP, SHIP),
    Call(PLACE_PARTY, { map: 'ship', area: 'deck', reason: 'The party boards at dawn.' }),
  )

  assert.ok(placed!.ok, placed!.error)
  assert.deepEqual(placed!.output, { map: 'ship', area: 'deck', events: placed!.events })
  assert.equal(placed!.events.length, 1)
  const card = one(placed!.events)
  assert.equal(card.type, 'mechanics')
  assert.equal(card.reason, 'The party boards at dawn.')
  assert.equal(engine.state().active_map, 'ship')
})

test('the referee cannot use either map tool with no reason', async (t) => {
  const engine = engineAtGate(t)

  const [made, placed] = await runTurn(
    engine,
    Call(MAKE_MAP, { ...SHIP, reason: '' }),
    Call(PLACE_PARTY, { map: 'level-1', area: 'hall', reason: '' }),
  )

  assert.ok(!made!.ok && made!.error!.includes('reason'))
  assert.ok(!placed!.ok && placed!.error!.includes('reason'))
  assert.equal(engine.state().maps['level-1']!.tokens[0]!.area, 'gate')
})

test('a scripted referee rolls a flextale level and places the party at its entrance', async (t) => {
  const { engine } = flextaleEngine(t, [1, 1, 3]) // straight hall, straight hall, straight chamber
  const dungeon = {
    source: 'generator', plugin: 'flextale', procedure: 'flextale.dungeon', map: 'dungeon',
    params: { count: 3, down: true }, facts: { 'ose.dungeon_level': 1 }, reason: 'The way down.',
  }

  const [listed, made] = await runTurn(engine, Call('mcp__engine__state', {}), Call(MAKE_MAP, dungeon))
  const entrance = (made!.output as Output).entrance
  const [, placed] = await runTurn(
    engine, Call('mcp__engine__state', {}), Call(PLACE_PARTY, { map: 'dungeon', area: entrance, reason: 'They climb down.' }),
  )

  const makers = (listed!.output as Output).make_procedures as Output[]
  assert.equal(makers.length, 1)
  assert.deepEqual([makers[0]!.plugin, makers[0]!.procedure], ['flextale', 'flextale.dungeon'])
  assert.ok(made!.ok, made!.error)
  assert.equal(entrance, 'area-1')
  assert.deepEqual((made!.output as Output).links, [{ id: 'stairs-down', area: 'area-3', label: 'stairs down', target: null }])
  assert.ok(placed!.ok, placed!.error)
  const state = engine.state()
  assert.deepEqual([state.active_map, state.maps.dungeon!.source.kind], ['dungeon', 'generator'])
})

test('a scripted referee reads the stockers and makes a map that flextale stocks', async (t) => {
  const { engine } = flextaleEngine(t, [])

  const [listed, made] = await runTurn(engine, Call('mcp__engine__state', {}), Call(MAKE_MAP, { ...SHIP, stocker: 'flextale' }))

  assert.deepEqual((listed!.output as Output).stockers, ['ose', 'flextale'])
  assert.ok(made!.ok, made!.error)
  assert.equal(engine.state().maps.ship!.stocker, 'flextale')
})
