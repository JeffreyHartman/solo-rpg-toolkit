/**
 * Tests for the engine commands `make_map` (source `referee`) and `place_party`, and the scenery fog rule. Ported from
 * `tests/test_harness_make_map.py`.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { CampaignPaths, writeJson } from '../src/campaign.ts'
import type { Engine } from '../src/engine.ts'
import { ActorError, IllegalActionError } from '../src/errors.ts'
import { pyHypot } from '../src/python.ts'
import { ValueError } from '../src/rng.ts'
import type { Event, ShapePart } from '../src/state.ts'
import { makeCampaign, NO_WANDERING_PLUGINS, reopen, tempFolder, one } from './fixtures.ts'

const GROTTO = {
  type: 'make_map',
  source: 'referee',
  map: 'grotto',
  name: 'The Drowned Grotto',
  reason: 'The party will need a way under the keep.',
  facts: { 'ose.dungeon_level': 1 },
  grid: { type: 'square', size: 10, distance: 10, units: 'ft' },
  size: [200, 100],
  ground: 'rock',
  areas: [
    {
      id: 'mouth', name: 'Root-choked mouth', terrain: 'cavern', fog: 'known',
      shape: [{ poly: [[0, 0], [60, 0], [60, 60], [0, 60]] }],
      features: [{ label: 'tangled roots', at: [20, 20], kind: 'tree' }],
    },
    {
      id: 'pool', name: 'Black pool', terrain: 'water', shape: [{ rect: [60, 0, 60, 60] }],
      features: [{ label: 'sunken idol', at: [90, 30], kind: 'statue' }],
    },
    { id: 'split', name: 'The Split', terrain: 'chasm', shape: [{ rect: [0, 60, 120, 20] }] },
    { id: 'shrine', name: 'Drowned shrine', terrain: 'stone', shape: [{ rect: [150, 0, 40, 40] }] },
  ] as Record<string, unknown>[],
  connections: [
    { id: 'c1', a: 'mouth', b: 'pool', label: 'shelving shore' },
    { id: 'c2', a: 'pool', b: 'shrine', label: 'flooded crawl' },
  ] as Record<string, unknown>[],
}

/** An engine that sends every command as the Referee, the only actor of the map commands. */
class RefereeEngine {
  readonly engine: Engine

  constructor(engine: Engine) {
    this.engine = engine
  }

  act(command: Record<string, unknown>): Event[] {
    return this.engine.act(command, 'referee')
  }

  state() {
    return this.engine.state()
  }
}

function campaign(t: TestContext): string {
  return makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['ose'] })
}

function openEngine(root: string): RefereeEngine {
  return new RefereeEngine(reopen(root, undefined, NO_WANDERING_PLUGINS))
}

function engineFor(t: TestContext): RefereeEngine {
  return openEngine(campaign(t))
}

/** A deep copy of `value`. */
function copied<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function grotto(changes: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...copied(GROTTO), ...changes }
}

function refusal(engine: RefereeEngine, command: Record<string, unknown>): string {
  let message = ''
  assert.throws(() => engine.act(command), (e) => {
    message = (e as Error).message
    return e instanceof IllegalActionError
  })
  return message
}

test('make map with facts that are text fails as a ValueError, as Python dict() does', (t) => {
  const engine = engineFor(t)
  assert.throws(
    () => engine.act(grotto({ facts: 'x' })),
    (e) => e instanceof ValueError && e.message === 'dictionary update sequence element #0 has length 1; 2 is required',
  )
})

test('make map refuses a wandering chance that is not a whole number', (t) => {
  const engine = engineFor(t)

  const message = refusal(engine, grotto({ facts: { 'ose.wandering_chance': '2' } }))

  assert.equal(message, `the map 'grotto' was not made: the map fact ose.wandering_chance must be a whole number of 0 or more, got "2"`)
  assert.ok(!('grotto' in engine.state().maps))
})

test('make map stores a hidden map with shapes terrain and features and keeps the active map', (t) => {
  const engine = engineFor(t)
  engine.act(grotto())

  const state = engine.state()
  const made = state.maps.grotto!
  assert.equal(state.active_map, 'level-1')
  assert.equal(made.fog, 'hidden')
  assert.deepEqual(made.source, { kind: 'referee' })
  assert.equal(made.name, 'The Drowned Grotto')
  assert.deepEqual(made.facts, { 'ose.dungeon_level': 1 })
  assert.deepEqual(made.size, [200, 100])
  assert.equal(made.ground, 'rock')
  assert.equal(made.grid.size, 10)
  assert.deepEqual(made.areas.mouth, {
    name: 'Root-choked mouth', terrain: 'cavern', fog: 'known',
    shape: [{ poly: [[0, 0], [60, 0], [60, 60], [0, 60]] }],
    features: [{ label: 'tangled roots', at: [20, 20], kind: 'tree' }],
  })
  assert.equal(made.areas.pool!.fog, 'hidden')
  assert.deepEqual(made.connections[0], { id: 'c1', a: 'mouth', b: 'pool', label: 'shelving shore' })
  assert.deepEqual(made.tokens, [])
})

test('make map shows no card and the Referee log keeps the reason', (t) => {
  const root = campaign(t)
  const engine = openEngine(root)
  const events = engine.act(grotto())

  assert.deepEqual(events.map((e) => e.type), ['map_made'])
  assert.equal(events[0]!.hidden, true)
  const log = readFileSync(new CampaignPaths(root).refereeLog(engine.state().session), 'utf8')
  assert.ok(log.includes('The Drowned Grotto'))
  assert.ok(log.includes('The party will need a way under the keep.'))
})

test('make map refuses a repeated area id and names it', (t) => {
  const engine = engineFor(t)
  const areas = [...GROTTO.areas, { id: 'pool', name: 'Second pool', shape: [{ rect: [150, 50, 20, 20] }] }]

  const message = refusal(engine, grotto({ areas }))

  assert.ok(message.includes("area id 'pool'"))
  assert.ok(!('grotto' in engine.state().maps))
})

test('make map refuses a repeated connection id', (t) => {
  const engine = engineFor(t)
  const connections = [...GROTTO.connections, { id: 'c1', a: 'mouth', b: 'split' }]

  assert.ok(refusal(engine, grotto({ connections })).includes("connection id 'c1'"))
})

test('make map refuses a map id that is taken', (t) => {
  assert.ok(refusal(engineFor(t), grotto({ map: 'level-1' })).includes("map id 'level-1'"))
})

test('make map refuses a connection to a missing area and names both', (t) => {
  const engine = engineFor(t)
  const connections = [...GROTTO.connections, { id: 'c9', a: 'pool', b: 'vault' }]

  const message = refusal(engine, grotto({ connections }))

  assert.ok(message.includes("connection 'c9'"))
  assert.ok(message.includes("'vault'"))
})

test('make map refuses a shape outside the bounds and names the area', (t) => {
  const engine = engineFor(t)
  const areas = copied(GROTTO.areas)
  areas[3]!.shape = [{ rect: [180, 0, 40, 40] }]

  const message = refusal(engine, grotto({ areas }))

  assert.ok(message.includes("'shrine'"))
  assert.ok(message.includes('200 x 100'))
})

test('make map reports every problem at once', (t) => {
  const engine = engineFor(t)
  const areas = copied(GROTTO.areas)
  areas[3]!.shape = [{ poly: [[150, 0], [250, 0], [150, 40]] }]
  const connections = [...GROTTO.connections, { id: 'c9', a: 'pool', b: 'vault' }]

  const message = refusal(engine, grotto({ areas, connections }))

  assert.ok(message.includes("'shrine'"))
  assert.ok(message.includes("'vault'"))
})

test('make map needs a reason and a size', (t) => {
  const engine = engineFor(t)

  assert.ok(refusal(engine, grotto({ reason: ' ' })).includes('reason'))
  assert.ok(refusal(engine, grotto({ size: null })).includes('size'))
})

test('make map refuses a source other than referee', (t) => {
  assert.ok(refusal(engineFor(t), grotto({ source: 'module' })).includes('module'))
})

const FEN = {
  type: 'make_map',
  source: 'referee',
  map: 'fen',
  name: 'The Fenwold',
  reason: 'The road north crosses the fen.',
  grid: { type: 'none', size: 1, distance: 1, units: 'mi' },
  size: [60, 40],
  areas: [
    ...['inn', 'ferry', 'abbey', 'tree', 'stones', 'tower'].map((name) => ({ id: name, name: name[0]!.toUpperCase() + name.slice(1) })),
    { id: 'mere', name: 'The Mere', terrain: 'water', shape: [{ rect: [24, 12, 12, 12] }] },
  ],
  connections: [
    { id: 'c1', a: 'inn', b: 'ferry' },
    { id: 'c2', a: 'ferry', b: 'abbey' },
    { id: 'c3', a: 'abbey', b: 'tree' },
    { id: 'c4', a: 'tree', b: 'stones' },
    { id: 'c5', a: 'stones', b: 'tower' },
    { id: 'c6', a: 'ferry', b: 'mere', label: 'punt' },
  ],
}

/** The `[x0, y0, x1, y1]` box around every point of `shape`. */
function box(shape: ShapePart[]): [number, number, number, number] {
  const points: [number, number][] = []
  for (const part of shape) {
    if ('rect' in part) {
      const [x, y, w, h] = part.rect
      points.push([x, y], [x + w, y + h])
    } else points.push(...part.poly.map(([x, y]) => [x, y] as [number, number]))
  }
  const xs = points.map((p) => p[0])
  const ys = points.map((p) => p[1])
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

function centre(shape: ShapePart[]): [number, number] {
  const [x0, y0, x1, y1] = box(shape)
  return [(x0 + x1) / 2, (y0 + y1) / 2]
}

test('the engine lays out areas with no shape inside the bounds with no overlap', (t) => {
  const engine = engineFor(t)
  engine.act(FEN)

  const made = engine.state().maps.fen!.areas
  assert.deepEqual(made.mere!.shape, [{ rect: [24, 12, 12, 12] }])
  const boxes = new Map(Object.entries(made).map(([id, a]) => [id, box(a.shape!)]))
  for (const [id, [x0, y0, x1, y1]] of boxes) assert.ok(0 <= x0 && x0 < x1 && x1 <= 60 && 0 <= y0 && y0 < y1 && y1 <= 40, id)
  const ids = [...boxes.keys()].sort()
  ids.forEach((one, i) => {
    for (const other of ids.slice(i + 1)) {
      const a = boxes.get(one)!
      const b = boxes.get(other)!
      assert.ok(a[2] <= b[0] || b[2] <= a[0] || a[3] <= b[1] || b[3] <= a[1], `${one} ${other}`)
    }
  })
})

test('the layout puts connected areas nearer than the ends of a long chain', (t) => {
  const engine = engineFor(t)
  engine.act(FEN)

  const made = engine.state().maps.fen!.areas
  const gap = (one: string, other: string) => {
    const [ax, ay] = centre(made[one]!.shape!)
    const [bx, by] = centre(made[other]!.shape!)
    return pyHypot(ax - bx, ay - by)
  }
  for (const [one, other] of [['inn', 'ferry'], ['ferry', 'abbey'], ['abbey', 'tree'], ['tree', 'stones'], ['stones', 'tower']] as const) {
    assert.ok(gap(one, other) < gap('inn', 'tower'), `${one} ${other}`)
  }
})

test('the make map event names the areas that the engine laid out', (t) => {
  const event = one(engineFor(t).act(FEN))

  assert.deepEqual([...(event.laid_out as string[])].sort(), ['abbey', 'ferry', 'inn', 'stones', 'tower', 'tree'])
})

function place(changes: Record<string, unknown> = {}): Record<string, unknown> {
  return { type: 'place_party', map: 'grotto', area: 'mouth', reason: 'The party climbs down the well.', ...changes }
}

test('place party moves the party with no link and shows a card with the reason', (t) => {
  const engine = engineFor(t)
  engine.act(grotto())

  const events = engine.act(place())

  const state = engine.state()
  assert.equal(state.active_map, 'grotto')
  assert.equal(state.maps.grotto!.fog, 'known')
  assert.equal(state.maps.grotto!.areas.mouth!.fog, 'explored')
  assert.deepEqual(state.maps.grotto!.tokens.filter((t) => t.kind === 'party').map((t) => t.area), ['mouth'])
  assert.deepEqual(state.maps['level-1']!.tokens.filter((t) => t.kind === 'party'), [])
  const [card, ...scenery] = events as [Event, ...Event[]]
  assert.equal(card.type, 'mechanics')
  assert.ok(scenery.every((e) => e.type === 'area_known'))
  assert.equal(card.reason, 'The party climbs down the well.')
  assert.ok((card.text as string).includes('Root-choked mouth'))
  assert.ok(!card.hidden)
  assert.ok(!events.some((e) => e.type === 'wake'))
})

test('only the referee can make a map or place the party', (t) => {
  const engine = engineFor(t)

  assert.throws(() => engine.engine.act(grotto()), ActorError)
  engine.act(grotto())
  assert.throws(() => engine.engine.act(place()), ActorError)
})

test('place party refuses with no reason and changes nothing', (t) => {
  const engine = engineFor(t)
  engine.act(grotto())

  assert.ok(refusal(engine, place({ reason: '' })).includes('reason'))
  assert.equal(engine.state().active_map, 'level-1')
})

test('place party refuses during combat', (t) => {
  const root = campaign(t)
  let engine = openEngine(root)
  engine.act(grotto())
  const state = engine.state()
  state.combat = { map: state.active_map, round: 1, phase_label: '', rows: [], plugins: {} }
  writeJson(new CampaignPaths(root).state, state)
  engine = openEngine(root)

  assert.ok(refusal(engine, place()).includes('combat'))
})

test('place party refuses a missing map or area', (t) => {
  const engine = engineFor(t)
  engine.act(grotto())

  assert.ok(refusal(engine, place({ map: 'cellar' })).includes("'cellar'"))
  assert.ok(refusal(engine, place({ area: 'vault' })).includes("'vault'"))
})

test('place party refuses an area with no connection', (t) => {
  const engine = engineFor(t)
  engine.act(grotto())

  assert.ok(refusal(engine, place({ area: 'split' })).includes("'split'"))
})

test('an area with no connection becomes known when a touching area becomes explored', (t) => {
  const engine = engineFor(t)
  engine.act(grotto())
  engine.act(place({ area: 'shrine' }))
  const split = () => engine.state().maps.grotto!.areas.split!.fog
  assert.equal(split(), 'hidden')

  engine.engine.act({ type: 'move', to: 'pool' })

  assert.equal(split(), 'known')
})

test('an area with no connection beside an area that starts explored starts known', (t) => {
  const engine = engineFor(t)
  const command = grotto()
  ;(command.areas as Record<string, unknown>[])[1]!.fog = 'explored'

  engine.act(command)
  engine.act(place({ area: 'pool' }))

  assert.equal(engine.state().maps.grotto!.areas.split!.fog, 'known')
})

test('make map stores links with and without a target', (t) => {
  const engine = engineFor(t)
  const links = [
    { id: 'up', area: 'mouth', label: 'root ladder', target: { map: 'level-1', area: 'gate' } },
    { id: 'down', area: 'shrine', label: 'stairs down' },
  ]

  engine.act(grotto({ links }))

  assert.deepEqual(engine.state().maps.grotto!.links, [{ ...links[0] }, { ...links[1], target: null }])
})

test('make map stores the time of a link in seconds', (t) => {
  const engine = engineFor(t)

  engine.act(grotto({ links: [{ id: 'road', area: 'mouth', label: 'road', time: { amount: 24, unit: 'turn' } }] }))

  assert.deepEqual(engine.state().maps.grotto!.links, [{ id: 'road', area: 'mouth', label: 'road', target: null, time: 14400 }])
})

test('make map refuses a link that names a missing area or target', (t) => {
  const engine = engineFor(t)
  const links = [
    { id: 'a', area: 'nowhere', label: 'hole' },
    { id: 'b', area: 'mouth', label: 'hole', target: { map: 'cellar', area: 'x' } },
    { id: 'c', area: 'mouth', label: 'hole', target: { map: 'level-1', area: 'attic' } },
    { id: 'c', area: 'mouth', label: 'hole' },
    { id: 'e', area: 'mouth' },
  ]

  const message = refusal(engine, grotto({ links }))

  for (const part of ["'nowhere'", "'cellar'", "'attic'", "link id 'c' is used twice", "link 'e' needs a label"]) {
    assert.ok(message.includes(part), part)
  }
  assert.ok(!('grotto' in engine.state().maps))
})

test('a link makes its area and its target area places the party can stand', (t) => {
  const engine = engineFor(t)
  engine.act(grotto({ links: [{ id: 'rope', area: 'split', label: 'rope down' }] }))

  engine.act(place({ area: 'split' }))

  assert.equal(engine.state().active_map, 'grotto')
})

test('a link target counts as a connection for the scenery rule', (t) => {
  const engine = engineFor(t)
  engine.act(grotto({ links: [{ id: 'rope', area: 'pool', label: 'rope down', target: { map: 'grotto', area: 'split' } }] }))
  engine.act(place({ area: 'shrine' }))

  engine.engine.act({ type: 'move', to: 'pool' })

  assert.equal(engine.state().maps.grotto!.areas.split!.fog, 'hidden')
})

test('make map keeps the door of a connection', (t) => {
  const engine = engineFor(t)
  const connections = [{ ...GROTTO.connections[0], door: { state: 'locked' } }, GROTTO.connections[1]]

  engine.act(grotto({ connections }))

  assert.deepEqual(engine.state().maps.grotto!.connections[0]!.door, { state: 'locked' })
})

test('make map refuses a door with no known state and names the connection', (t) => {
  const engine = engineFor(t)
  const connections = [{ ...GROTTO.connections[0], door: { state: 'ajar' } }, GROTTO.connections[1]]

  const message = refusal(engine, grotto({ connections }))

  assert.ok(message.includes("connection 'c1'"))
  assert.ok(message.includes('door'))
})

test('make map keeps a secret door with a trap', (t) => {
  const engine = engineFor(t)
  const door = { state: 'closed', secret: 'hidden', trap: { state: 'hidden', text: 'Darts.', resets: true } }
  const connections = [{ ...GROTTO.connections[0], door }, GROTTO.connections[1]]

  engine.act(grotto({ connections }))

  assert.deepEqual(engine.state().maps.grotto!.connections[0]!.door, door)
})

const BAD_DOORS: [Record<string, unknown>, string][] = [
  [{ state: 'closed', secret: 'lost' }, 'secret'],
  [{ state: 'closed', trap: { state: 'armed', text: 'Darts.' } }, 'trap'],
  [{ state: 'closed', trap: { state: 'hidden' } }, 'trap'],
  [{ state: 'closed', trap: 'darts' }, 'trap'],
]
for (const [door, names] of BAD_DOORS) {
  test(`make map refuses a door with a bad secret or trap and names the connection [${JSON.stringify(door)}]`, (t) => {
    const engine = engineFor(t)
    const connections = [{ ...GROTTO.connections[0], door }, GROTTO.connections[1]]

    const message = refusal(engine, grotto({ connections }))

    assert.ok(message.includes("connection 'c1'"))
    assert.ok(message.includes(names))
  })
}
