/**
 * The demo campaign of `solo-harness demo`, ported from `demo.py`: two small hand-made maps joined by a staircase.
 * The maps hold rectangles and a polygon, terrain tags, a ground, features (one of a kind that the render does not
 * know), an open gap, a door of each state, a secret door, a trapped door, and links.
 */
import type { MapData } from './mapstate.ts'

type AreaData = NonNullable<MapData['areas']>[string]

function room(name: string, x: number, y: number, w: number, h: number, extra: Partial<AreaData> = {}): AreaData {
  return { name, shape: [{ rect: [x, y, w, h] }], ...extra }
}

/** The map `level-1`. The area ids are not integer-like, so a plain object keeps their order. */
export const DEMO_MAP = {
  name: 'The Old Keep',
  ground: 'rock',
  areas: {
    gate: room('Gatehouse', 0, 60, 40, 30, { terrain: 'stone' }),
    hall: room('Long Hall', 60, 60, 80, 30, {
      terrain: 'stone',
      features: [
        { label: 'pillar', at: [80, 75], kind: 'pillar' },
        { label: 'pillar', at: [120, 75], kind: 'pillar' },
      ],
    }),
    well: room('Well Room', 160, 50, 40, 50, { features: [{ label: 'old well', at: [180, 75], kind: 'well' }] }),
    crypt: {
      name: 'Crypt',
      terrain: 'cavern',
      shape: [{ poly: [[80, 0], [120, 4], [128, 22], [114, 40], [84, 38], [72, 18]] }],
      features: [{ label: 'altar', at: [100, 14], kind: 'altar' }],
    },
    vault: room('Hidden Vault', 0, 100, 40, 30),
    cells: room('Cells', 80, 110, 50, 30, { terrain: 'water', features: [{ label: 'chains', at: [120, 125], kind: 'shackles' }] }),
  },
  connections: [
    { id: 'gate-hall', a: 'gate', b: 'hall', label: 'east arch' },
    { id: 'hall-crypt', a: 'hall', b: 'crypt', label: 'north door', door: { state: 'open' } },
    {
      id: 'hall-well', a: 'hall', b: 'well', label: 'east door', door: {
        state: 'closed', trap: { state: 'hidden', text: 'A blade swings from the lintel.', resets: true },
      },
    },
    { id: 'hall-cells', a: 'hall', b: 'cells', label: 'iron door', door: { state: 'locked' } },
    { id: 'gate-vault', a: 'gate', b: 'vault', label: 'loose stone', door: { state: 'closed', secret: 'hidden' } },
    { id: 'well-crypt', a: 'well', b: 'crypt', label: 'narrow crawl' },
  ],
  links: [{ id: 'crypt-down', area: 'crypt', label: 'stairs down', at: [110, 28], target: { map: 'level-2', area: 'landing' } }],
} as MapData

/** The maps of the demo beside `DEMO_MAP`, by map id. They start hidden. */
export const DEMO_MAPS: Record<string, MapData> = {
  'level-2': {
    name: 'The Undercroft',
    ground: 'rock',
    facts: { 'ose.dungeon_level': 2 },
    areas: {
      landing: room('Stair Landing', 0, 20, 40, 30, { terrain: 'stone' }),
      ossuary: room('Ossuary', 60, 0, 50, 40, { terrain: 'stone' }),
      cistern: room('Cistern', 60, 60, 50, 40, { terrain: 'water' }),
    },
    connections: [
      { id: 'landing-ossuary', a: 'landing', b: 'ossuary', label: 'bone arch' },
      { id: 'landing-cistern', a: 'landing', b: 'cistern', label: 'wet steps' },
    ],
    links: [{ id: 'landing-up', area: 'landing', label: 'stairs up', at: [9, 40], target: { map: 'level-1', area: 'crypt' } }],
  },
}

export const DEMO_START = 'gate'
export const DEMO_PARTY = [{ name: 'Brannoc' }]
