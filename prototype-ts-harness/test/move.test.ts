/** Tests for the step of the party token through `Engine.act`, ported from `tests/test_harness_move.py`. */
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { CombatMoveError, NoConnectionError } from '../src/errors.ts'
import { fog, partyArea } from '../src/mapstate.ts'
import { bareEngine, HAND_MADE_MAP, makeCampaign, tempFolder } from './fixtures.ts'
import { openCampaign, type Engine } from '../src/engine.ts'

let cleanup = () => {}
afterEach(() => cleanup())
function engine(changes = {}, mapData = HAND_MADE_MAP): Engine {
  const temp = tempFolder()
  cleanup = temp.cleanup
  return bareEngine(temp.dir, changes, mapData)
}
const moveActions = (e: Engine) => Object.fromEntries(e.availableActions().filter((a) => a.command.type === 'move').map((a) => [a.id, [a.label, a.command]]))

test('a ruleset with no move command still moves the party along a connection', () => {
  const e = engine()
  const events = e.act({ type: 'move', to: 'hall' })
  assert.deepEqual(events.map((ev) => ev.type), ['area_revealed', 'wake', 'moved'])
  assert.equal(partyArea(e.state()), 'hall')
  assert.equal(fog(e.state(), 'hall'), 'explored')
})

test('a step to an explored area emits only its moved event and no wake', () => {
  const e = engine()
  e.act({ type: 'move', to: 'hall' })
  assert.deepEqual(e.act({ type: 'move', to: 'gate' }), [
    { type: 'moved', map: 'level-1', from: 'hall', to: 'gate', connection: 'gate-hall', text: 'The party moves from Long Hall to Gatehouse.' },
  ])
})

for (const to of ['crypt', 'nowhere', null]) {
  test(`a step with no connection from the party area is refused and changes nothing (to ${to})`, () => {
    const e = engine()
    const before = e.state()
    assert.throws(() => e.act({ type: 'move', to }), (err) => err instanceof NoConnectionError && /gate/.test(err.message))
    assert.deepEqual(e.state(), before)
  })
}

test('a step during combat is refused and changes nothing', () => {
  const e = engine({ combat: { round: 1 } })
  const before = e.state()
  assert.throws(() => e.act({ type: 'move', to: 'hall' }), CombatMoveError)
  assert.deepEqual(e.state(), before)
})

test('a step when the party is on no map is refused', () => {
  const e = engine({ active_map: null })
  assert.throws(() => e.act({ type: 'move', to: 'hall' }), (err) => err instanceof NoConnectionError && /no map/.test(err.message))
})

test('the available actions list each way out of the party area, also into a hidden area', () => {
  const e = engine()
  e.act({ type: 'move', to: 'hall' })
  assert.deepEqual(moveActions(e), {
    'move:gate': ['Go to Gatehouse', { type: 'move', to: 'gate' }],
    'move:crypt': ['Take the north stair', { type: 'move', to: 'crypt' }],
  })
})

test('there are no move actions when the party is on no map', () => {
  assert.deepEqual(moveActions(engine({ active_map: null })), {})
})

function twoWays(): Engine {
  const temp = tempFolder()
  cleanup = temp.cleanup
  const mapData = { ...HAND_MADE_MAP, connections: [
    { id: 'gate-hall-door', a: 'gate', b: 'hall', label: 'oak door', door: { state: 'closed' } },
    { id: 'gate-hall-arch', a: 'gate', b: 'hall', label: 'arch' },
  ] }
  return openCampaign(makeCampaign(temp.dir, mapData).root)
}

test('two connections to one area give two move actions that name their connection', () => {
  assert.deepEqual(moveActions(twoWays()), {
    'move:hall:gate-hall-door': ['Open the oak door', { type: 'move', to: 'hall', connection: 'gate-hall-door' }],
    'move:hall:gate-hall-arch': ['Take the arch', { type: 'move', to: 'hall', connection: 'gate-hall-arch' }],
  })
})

test('a step with a connection goes through that connection', () => {
  const e = twoWays()
  const events = e.act({ type: 'move', to: 'hall', connection: 'gate-hall-arch' })
  assert.equal(events.at(-1)?.connection, 'gate-hall-arch')
  assert.equal(partyArea(e.state()), 'hall')
})

test('a step with a connection that does not reach the area is refused', () => {
  assert.throws(() => engine().act({ type: 'move', to: 'hall', connection: 'hall-crypt' }), { message: "no connection 'hall-crypt' from 'gate' to 'hall'" })
})

test('a closed door with no ruleset door procedure opens with no roll, and the step goes on', () => {
  const e = twoWays()
  const events = e.act({ type: 'move', to: 'hall', connection: 'gate-hall-door' })
  assert.deepEqual(events.map((ev) => ev.type), ['door_opened', 'area_revealed', 'wake', 'moved'])
})
