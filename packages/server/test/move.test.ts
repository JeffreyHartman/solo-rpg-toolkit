/**
 * Tests for the step of the party token, `{type: "move", to: area}`, through `Engine.act`. Ported from
 * `tests/test_harness_move.py`.
 */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { buildRegistry, type MoveBlock } from '../src/registry.ts'
import type { Engine } from '../src/engine.ts'
import { CombatMoveError, MoveBlockedError, NoConnectionError } from '../src/errors.ts'
import { fog, partyArea } from '../src/mapstate.ts'
import type { Event } from '../src/state.ts'
import { bareEngine, BUILTIN_PLUGINS, HAND_MADE_MAP, oseEngine } from './fixtures.ts'

test('a ruleset with no move command still moves the party along a connection', (t) => {
  const engine = bareEngine(t)

  const events = engine.act({ type: 'move', to: 'hall' })

  assert.deepEqual(events.map((e) => e.type), ['area_revealed', 'wake', 'moved'])
  assert.equal(partyArea(engine.state()), 'hall')
  assert.equal(fog(engine.state(), 'hall'), 'explored')
})

test('a step to an explored area emits only its moved event and no wake', (t) => {
  const engine = bareEngine(t)
  engine.act({ type: 'move', to: 'hall' })

  const events = engine.act({ type: 'move', to: 'gate' })

  assert.deepEqual(events, [
    { type: 'moved', map: 'level-1', from: 'hall', to: 'gate', connection: 'gate-hall', text: 'The party moves from Long Hall to Gatehouse.' },
  ])
})

for (const to of ['crypt', 'nowhere', null]) {
  test(`a step with no connection from the party area is refused and changes nothing [${to}]`, (t) => {
    const engine = bareEngine(t)
    const before = engine.state()

    assert.throws(() => engine.act({ type: 'move', to }), (e) => e instanceof NoConnectionError && e.message.includes('gate'))

    assert.deepEqual(engine.state(), before)
  })
}

test('a step during combat is refused and changes nothing', (t) => {
  const engine = bareEngine(t, { changes: { combat: { round: 1 } } })
  const before = engine.state()

  assert.throws(() => engine.act({ type: 'move', to: 'hall' }), CombatMoveError)

  assert.deepEqual(engine.state(), before)
})

test('a step when the party is on no map is refused', (t) => {
  const engine = bareEngine(t, { changes: { active_map: null } })

  assert.throws(() => engine.act({ type: 'move', to: 'hall' }), (e) => e instanceof NoConnectionError && e.message.includes('no map'))
})

test('a step that the ruleset blocks is refused with its reason and changes nothing', (t) => {
  const narrow: MoveBlock = (_state, step) => (step.to === 'crypt' ? 'the crypt stair is too narrow' : null)
  const engine = bareEngine(t, {}, (registry) => registry.addMoveBlock(narrow))
  engine.act({ type: 'move', to: 'hall' })
  const before = engine.state()

  assert.throws(() => engine.act({ type: 'move', to: 'crypt' }), (e) => e instanceof MoveBlockedError && e.message.includes('too narrow'))

  assert.deepEqual(engine.state(), before)
})

test('a ruleset block gets the step and lets other steps pass', (t) => {
  const seen: Event[] = []
  const watchful: MoveBlock = (_state, step) => {
    seen.push(step)
    return null
  }
  const engine = bareEngine(t, {}, (registry) => registry.addMoveBlock(watchful))

  engine.act({ type: 'move', to: 'hall' })

  assert.deepEqual(seen.map((s) => [s.map, s.from, s.to, s.connection]), [['level-1', 'gate', 'hall', 'gate-hall']])
  assert.equal(partyArea(engine.state()), 'hall')
})

function moveActions(engine: Engine) {
  return Object.fromEntries(engine.availableActions().filter((a) => a.command.type === 'move').map((a) => [a.id, [a.label, a.command]]))
}

test('the ose ruleset registers no move command', () => {
  assert.ok(!Object.hasOwn(buildRegistry(['ose'], BUILTIN_PLUGINS).commands, 'move'))
})

test('an ose step takes a turn through the moved trigger', (t) => {
  const engine = oseEngine(t)

  const events = engine.act({ type: 'move', to: 'hall' })

  assert.deepEqual(events.map((e) => e.type), ['area_revealed', 'wake', 'moved', 'time_passed'])
  assert.equal(Math.floor(engine.state().time! / 600), 1)
})

test('the available actions list each way out of the party area also into a hidden area', (t) => {
  const engine = bareEngine(t)
  engine.act({ type: 'move', to: 'hall' })

  assert.deepEqual(moveActions(engine), {
    'move:gate': ['Go to Gatehouse', { type: 'move', to: 'gate' }],
    'move:crypt': ['Take the north stair', { type: 'move', to: 'crypt' }],
  })
})

test('there are no move actions when the party is on no map', (t) => {
  assert.deepEqual(moveActions(bareEngine(t, { changes: { active_map: null } })), {})
})

/** An engine with the party in `gate` and two connections to `hall`: a closed oak door, then an open arch. */
function twoWaysEngine(t: TestContext): Engine {
  return bareEngine(t, {
    mapData: {
      ...HAND_MADE_MAP,
      connections: [
        { id: 'gate-hall-door', a: 'gate', b: 'hall', label: 'oak door', door: { state: 'closed' } },
        { id: 'gate-hall-arch', a: 'gate', b: 'hall', label: 'arch' },
      ],
    },
  })
}

test('two connections to one area give two move actions that name their connection', (t) => {
  assert.deepEqual(moveActions(twoWaysEngine(t)), {
    'move:hall:gate-hall-door': ['Open the oak door', { type: 'move', to: 'hall', connection: 'gate-hall-door' }],
    'move:hall:gate-hall-arch': ['Take the arch', { type: 'move', to: 'hall', connection: 'gate-hall-arch' }],
  })
})

test('two open ways to one known area are told apart by their names', (t) => {
  const engine = bareEngine(t, {
    mapData: {
      ...HAND_MADE_MAP,
      connections: [{ id: 'c1', a: 'gate', b: 'hall', label: 'arch' }, { id: 'c2', a: 'gate', b: 'hall', label: 'crawl' }],
    },
  })
  engine.act({ type: 'move', to: 'hall', connection: 'c1' })

  assert.deepEqual(Object.values(moveActions(engine)).map(([label]) => label), ['Take the arch', 'Take the crawl'])
})

test('a step with a connection goes through that connection', (t) => {
  const engine = twoWaysEngine(t)

  const events = engine.act({ type: 'move', to: 'hall', connection: 'gate-hall-arch' })

  assert.equal(events.at(-1)?.connection, 'gate-hall-arch')
  assert.equal(partyArea(engine.state()), 'hall')
})

test('a step with a connection that does not reach the area is refused', (t) => {
  const engine = bareEngine(t)

  assert.throws(() => engine.act({ type: 'move', to: 'hall', connection: 'hall-crypt' }), {
    name: 'NoConnectionError',
    message: "no connection 'hall-crypt' from 'gate' to 'hall'",
  })
})
