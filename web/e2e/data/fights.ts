import { litTorch } from '../fixtures.ts'
import { BRANNOC } from './brannoc.ts'

/**
 * A fight in the gatehouse by torchlight against two groups: goblins m1 and m2 (m2 dead) under token monster-1,
 * and an ogre m3 under token monster-2. Edits a demo campaign state in place.
 */
export const twoGroupFight = (state: Record<string, any>) => {
  const map = state.maps[state.active_map]
  map.tokens.push(
    { id: 'monster-1', kind: 'monster', ref: 'goblin', label: 'goblin', area: 'gate', x: 10, y: 70 },
    { id: 'monster-2', kind: 'monster', ref: 'ogre', label: 'ogre', area: 'gate', x: 30, y: 80 },
  )
  const row = (id: string, name: string, token: string, hp: number, max: number, status = 'alive') => ({
    id, name, token, out: status !== 'alive', hp: { value: hp, max }, status,
  })
  litTorch(state)
  state.combat = {
    map: state.active_map, round: 1, phase_label: 'party acts',
    rows: [row('m1', 'goblin', 'monster-1', 4, 4), row('m2', 'goblin', 'monster-1', 0, 3, 'dead'),
      row('m3', 'ogre', 'monster-2', 9, 12)],
    plugins: { ose: { phase: 'party', next: 'monsters', acted: [], waiting: [], stats: {
      m1: { ac: 6, thac0: 19, attacks: [{ count: 1, name: null, damage: '1d6' }], generic: false },
      m2: { ac: 6, thac0: 19, attacks: [{ count: 1, name: null, damage: '1d6' }], generic: false },
      m3: { ac: 5, thac0: 16, attacks: [{ count: 1, name: null, damage: '1d10' }], generic: false },
    } } },
  }
}

/** `twoGroupFight` with Brannoc, who has `hp` hit points, as the whole party. */
export const brannocFights = (state: Record<string, any>, hp = 6) => {
  twoGroupFight(state)
  state.party.members = [{ ...BRANNOC, hp: { value: hp, max: hp } }]
}

/** Two more open ways out of the gatehouse, beside its east arch. Edits a demo campaign state in place. */
export const threeWaysOut = (state: Record<string, any>) => {
  state.maps[state.active_map].connections.push(
    { id: 'gate-cells', a: 'gate', b: 'cells', label: 'narrow crawl' },
    { id: 'gate-crypt', a: 'gate', b: 'crypt', label: 'broken stair' },
  )
}
