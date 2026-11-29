// PROTOTYPE (#48). Fake maps in the ADR 0006 shape: map units in feet, a grid scale, area shapes, per-area fog.

export type Pt = [number, number]
export type Shape = { rect: [number, number, number, number] } | { poly: Pt[] }
export type Fog = 'hidden' | 'known' | 'explored'
export type Door = 'open' | 'closed' | 'locked' | 'secret'

export interface Area {
  id: string
  name: string
  shape: Shape[]
  fog: Fog
  mask?: { src: string; rect: [number, number, number, number] }
}
export interface Exit { id: string; a: string; b: string; at: Pt; dir: 'h' | 'v'; door?: Door }
export interface OpenExit { id: string; area: string; at: Pt; side: 'n' | 's' | 'e' | 'w' }
export interface Link { id: string; area: string; at: Pt; label: string; target: { map: string; area: string } | null }
export interface Token { id: string; kind: 'party' | 'monster' | 'npc'; ref: string; label: string; area: string; x: number; y: number }
export interface GameMap {
  id: string
  name: string
  known: boolean
  source: { kind: 'generator' | 'module' | 'referee'; plugin?: string }
  grid: { type: 'square' | 'none'; size: number; distance: number; units: string; snap: boolean }
  size: [number, number]
  background: { kind: 'none' } | { kind: 'image'; src: string; rect: [number, number, number, number] }
  areas: Record<string, Area>
  exits: Exit[]
  openExits: OpenExit[]
  links: Link[]
  tokens: Token[]
  facts: Record<string, unknown>
}

const rect = (x: number, y: number, w: number, h: number): Shape => ({ rect: [x, y, w, h] })
const area = (id: string, name: string, ...shape: Shape[]): Area => ({ id, name, shape, fog: 'hidden' })

export function level1(): GameMap {
  const areas = [
    area('e1', 'Broken stair', rect(120, 190, 30, 30)),
    area('c1', 'Passage', rect(130, 140, 10, 50)),
    area('r1', 'Guard room', rect(100, 100, 70, 40)),
    area('c2', 'Passage', rect(40, 115, 60, 10)),
    area('r2', 'Shrine of the eel', rect(0, 80, 40, 70)),
    area('c3', 'Passage', rect(170, 115, 50, 10)),
    area('r3', 'Barracks', rect(220, 90, 60, 60)),
    area('c4', 'Gap', rect(250, 80, 10, 10)),
    area('cave', 'Cistern cave', { poly: [[180, 10], [240, 0], [290, 20], [300, 60], [270, 80], [230, 80], [200, 65], [170, 40]] }),
    area('c5', 'Passage', rect(125, 80, 10, 20)),
    area('r5', 'Store room', rect(100, 30, 50, 50)),
    area('c6', 'Passage', rect(15, 60, 10, 20)),
    area('r6', 'Stair room', rect(0, 10, 40, 50)),
    area('c7', 'Crawl', rect(40, 145, 10, 10)),
    area('r7', 'Hidden cell', rect(50, 140, 40, 40)),
  ]
  const m: GameMap = {
    id: 'level-1',
    name: 'Level 1',
    known: true,
    source: { kind: 'generator', plugin: 'flextale' },
    grid: { type: 'square', size: 10, distance: 10, units: 'ft', snap: true },
    size: [300, 220],
    background: { kind: 'none' },
    areas: Object.fromEntries(areas.map((a) => [a.id, a])),
    exits: [
      { id: 'x1', a: 'e1', b: 'c1', at: [135, 190], dir: 'h' },
      { id: 'x2', a: 'c1', b: 'r1', at: [135, 140], dir: 'h' },
      { id: 'x3', a: 'r1', b: 'c2', at: [100, 120], dir: 'v' },
      { id: 'x4', a: 'c2', b: 'r2', at: [40, 120], dir: 'v', door: 'closed' },
      { id: 'x5', a: 'r1', b: 'c3', at: [170, 120], dir: 'v', door: 'open' },
      { id: 'x6', a: 'c3', b: 'r3', at: [220, 120], dir: 'v' },
      { id: 'x7', a: 'r3', b: 'c4', at: [255, 90], dir: 'h' },
      { id: 'x8', a: 'c4', b: 'cave', at: [255, 80], dir: 'h' },
      { id: 'x9', a: 'r1', b: 'c5', at: [130, 100], dir: 'h' },
      { id: 'x10', a: 'c5', b: 'r5', at: [130, 80], dir: 'h', door: 'locked' },
      { id: 'x11', a: 'r2', b: 'c6', at: [20, 80], dir: 'h' },
      { id: 'x12', a: 'c6', b: 'r6', at: [20, 60], dir: 'h', door: 'closed' },
      { id: 'x13', a: 'r2', b: 'c7', at: [40, 150], dir: 'v', door: 'secret' },
      { id: 'x14', a: 'c7', b: 'r7', at: [50, 150], dir: 'v' },
    ],
    openExits: [
      { id: 'o1', area: 'r3', at: [280, 120], side: 'e' },
      { id: 'o2', area: 'cave', at: [240, 0], side: 'n' },
    ],
    links: [
      { id: 'l1', area: 'r6', at: [20, 30], label: 'Stairs down', target: { map: 'level-2', area: 'a00' } },
      { id: 'l2', area: 'e1', at: [142, 212], label: 'Stairs up to the surface', target: null },
    ],
    tokens: [{ id: 'party', kind: 'party', ref: 'party', label: 'Party', area: 'e1', x: 128, y: 198 }],
    facts: { dungeon_level: 1 },
  }
  m.areas.e1.fog = 'explored'
  m.areas.c1.fog = 'known'
  return m
}

export interface Level2Json {
  size: [number, number]
  areas: Record<string, Omit<Area, 'fog'>>
  exits: Exit[]
}

// make_assets.py draws the stair hatch 8 to 28 ft in from the left of room a00, near its bottom.
function stairAt(json: Level2Json): Pt {
  const s = json.areas.a00.shape[0]
  const [x, y, , h] = 'rect' in s ? s.rect : [0, 0, 0, 0]
  return [x + 18, y + h - 18]
}

export function level2(json: Level2Json): GameMap {
  const areas = Object.fromEntries(Object.entries(json.areas).map(([id, a]) => [id, { ...a, fog: 'hidden' as Fog }]))
  return {
    id: 'level-2',
    name: 'Level 2',
    known: false,
    source: { kind: 'generator', plugin: 'image-test' },
    grid: { type: 'square', size: 10, distance: 10, units: 'ft', snap: true },
    size: json.size,
    background: { kind: 'image', src: '/prototype-map/level-2.png', rect: [0, 0, json.size[0], json.size[1]] },
    areas,
    exits: json.exits,
    openExits: [],
    links: [{ id: 'l3', area: 'a00', at: stairAt(json), label: 'Stairs up', target: { map: 'level-1', area: 'r6' } }],
    tokens: [],
    facts: { dungeon_level: 2 },
  }
}
