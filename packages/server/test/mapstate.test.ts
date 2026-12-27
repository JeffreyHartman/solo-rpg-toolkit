/** Tests for `mapstate.ts`, the one module that reads and writes the maps and the party token. Ported from `tests/test_harness_mapstate.py`. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as mapstate from '../src/mapstate.ts'
import type { State } from '../src/state.ts'
import { pyCopy, pyDict } from '../src/python.ts'
import { HAND_MADE_MAP } from './fixtures.ts'

function emptyState(): State {
  return { version: 1, session: 1, party: { members: [] }, maps: pyDict(), active_map: null }
}

function keepState(): State {
  const state = emptyState()
  mapstate.addMap(state, 'keep', HAND_MADE_MAP)
  mapstate.placeParty(state, 'keep', 'gate')
  return state
}

test('place party makes the map active with the party token in an explored area', () => {
  const state = keepState()

  assert.equal(mapstate.activeMapId(state), 'keep')
  assert.equal(mapstate.partyArea(state), 'gate')
  assert.equal(mapstate.fog(state, 'gate'), 'explored')
  assert.equal(mapstate.fog(state, 'hall'), 'hidden')
  assert.equal(mapstate.activeMap(state).fog, 'known')
  assert.equal(mapstate.area(state, 'hall')!.name, 'Long Hall')
  assert.equal(mapstate.area(state, 'nowhere'), undefined)
})

test('the party token is the one store of the party position', () => {
  const state = keepState()

  assert.deepEqual(mapstate.activeMap(state).tokens, [{ id: 'party', kind: 'party', ref: 'party', area: 'gate', x: 20, y: 55 }])
  assert.ok(!('area' in state.party))
})

test('add map stores a hidden map with the save format defaults', () => {
  const state = keepState()

  mapstate.addMap(state, 'town', { name: 'Town', areas: { square: { name: 'Square' } } })

  const town = mapstate.maps(state).town!
  assert.equal(town.fog, 'hidden')
  assert.deepEqual(town.source, { kind: 'referee' })
  assert.deepEqual(town.grid, { type: 'square', size: 10, distance: 10, units: 'ft', snap: true })
  assert.deepEqual(town.background, { kind: 'none' })
  assert.deepEqual([town.facts, town.plugins, town.tokens, town.connections], [{}, {}, [], []])
  assert.equal(town.areas.square!.fog, 'hidden')
  assert.equal(mapstate.activeMapId(state), 'keep')
})

test('add map keeps shape terrain features and ground', () => {
  const state = emptyState()
  const cave: mapstate.MapData = {
    name: 'Cave',
    ground: 'rock',
    grid: { type: 'none', size: 5, distance: 5, units: 'ft', snap: false },
    areas: {
      pool: {
        name: 'Pool', fog: 'known', terrain: 'water',
        shape: [{ poly: [[0, 0], [30, 0], [15, 20]] }, { rect: [30, 0, 10, 10] }],
        features: [{ label: 'idol', at: [10, 5], kind: 'statue' }],
      },
    },
  }

  mapstate.addMap(state, 'cave', cave)

  const stored = mapstate.maps(state).cave!
  assert.equal(stored.ground, 'rock')
  assert.equal(stored.grid.type, 'none')
  assert.deepEqual(stored.areas.pool, { ...cave.areas!.pool, fog: 'known' })
})

test('move party moves the token to the centre of the area and changes no fog', () => {
  const state = keepState()

  mapstate.moveParty(state, 'hall')

  assert.equal(mapstate.partyArea(state), 'hall')
  assert.deepEqual([mapstate.partyToken(state).x, mapstate.partyToken(state).y], [90, 55])
  assert.equal(mapstate.fog(state, 'hall'), 'hidden')
})

test('explore area sets an area explored once', () => {
  const state = keepState()

  assert.deepEqual(mapstate.exploreArea(state, 'hall'), [true, []])
  assert.equal(mapstate.fog(state, 'hall'), 'explored')
  assert.deepEqual(mapstate.exploreArea(state, 'hall'), [false, []])
})

test('place party on a second map takes the token off the first', () => {
  const state = keepState()
  mapstate.addMap(state, 'town', { name: 'Town', areas: { square: { name: 'Square', shape: [{ rect: [0, 0, 10, 10] }] } } })
  const { tokens: _tokens, ...keepBefore } = pyCopy(mapstate.maps(state).keep!)

  mapstate.placeParty(state, 'town', 'square')

  assert.equal(mapstate.activeMapId(state), 'town')
  assert.equal(mapstate.partyArea(state), 'square')
  assert.equal(mapstate.maps(state).town!.fog, 'known')
  const { tokens, ...keepAfter } = mapstate.maps(state).keep!
  assert.deepEqual(tokens, [])
  assert.deepEqual(keepAfter, keepBefore)
})

test('an added area and connection become a way out', () => {
  const state = keepState()

  mapstate.addArea(state, 'vault', { name: 'Vault', shape: [{ rect: [0, 0, 20, 20] }], fog: 'explored' })
  mapstate.connect(state, { id: 'gate-vault', a: 'gate', b: 'vault', label: 'trapdoor' })

  assert.equal(mapstate.area(state, 'vault')!.name, 'Vault')
  assert.deepEqual(mapstate.exits(state, 'gate').map(([, far]) => far), ['hall', 'vault'])
})

test('plugin data is kept per plugin on the active map', () => {
  const state = keepState()

  mapstate.pluginData(state, 'flextale').kinds = { g: 'hall' }

  assert.deepEqual(mapstate.pluginData(state, 'flextale'), { kinds: { g: 'hall' } })
  assert.deepEqual(mapstate.pluginData(state, 'other'), {})
  assert.deepEqual(mapstate.activeMap(state).plugins.flextale, { kinds: { g: 'hall' } })
})

test('area bounds covers every rectangle and polygon of the shape', () => {
  assert.deepEqual(mapstate.areaBounds({ shape: [{ rect: [10, 10, 20, 5] }, { poly: [[0, 12], [5, 40], [12, 30]] }] }), [0, 10, 30, 30])
  assert.equal(mapstate.areaBounds({}), null)
})

test('a map keeps its vault record and the player sees it', () => {
  const state = emptyState()
  mapstate.addMap(state, 'keep', { ...HAND_MADE_MAP, record: 'Locations/Old Keep' })
  mapstate.placeParty(state, 'keep', 'gate')
  const shown = pyCopy(state)

  mapstate.playerMaps(shown)

  assert.equal(shown.maps.keep!.record, 'Locations/Old Keep')
})

test('a link to a map named constructor shows with no target', () => {
  const state = emptyState()
  const links = [{ id: 'down', area: 'gate', label: 'down', target: { map: 'constructor', area: 'hall' } }]
  mapstate.addMap(state, 'keep', { ...HAND_MADE_MAP, links })
  mapstate.placeParty(state, 'keep', 'gate')
  const shown = pyCopy(state)

  mapstate.playerMaps(shown)

  assert.deepEqual(shown.maps.keep!.links, [{ id: 'down', area: 'gate', label: 'down' }])
})
