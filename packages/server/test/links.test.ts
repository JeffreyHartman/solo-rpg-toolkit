/**
 * Tests for links, `{type: "move", link: id}`, through `Engine.act` (ADR 0006). Ported from
 * `tests/test_harness_links.py`. The OSE tests (wandering check, turn clock and light) come with #155, and the
 * Referee tests (scripted staircase, state tool) with #153.
 */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { writeJson } from '../src/campaign.ts'
import type { Engine } from '../src/engine.ts'
import { CombatMoveError, DoorLockedError, NoConnectionError } from '../src/errors.ts'
import { activeMapId, fog, partyArea, searchDoors, type MapData } from '../src/mapstate.ts'
import { playerState } from '../src/playerview.ts'
import type { Door, State } from '../src/state.ts'
import { bareEngine, HAND_MADE_MAP, reopen } from './fixtures.ts'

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
  const engine = twoMapEngine(t, { combat: { round: 1 } })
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
