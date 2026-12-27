/** Builds small fake FlexTale tables in a temp data folder, and a campaign on a small FlexTale map. Ported from `tests/flextale_fakes.py`. */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { partyArea, type MapData } from '../src/mapstate.ts'
import { encounterOf, type AreaRoll, type Encounter } from '../../../plugins/flextale/server/encounters.ts'
import { FlextalePlugin } from '../../../plugins/flextale/server/index.ts'
import { OsePlugin } from '../../../plugins/ose/server/index.ts'
import { pyDict, type PyValue } from '../src/python.ts'
import type { Plugin } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { Event } from '../src/state.ts'
import { BUILTIN_PLUGINS, makeCampaign, NO_RULES, OSE_DATA_DIR, reopen, tempFolder, type NewMember } from './fixtures.ts'

/** A FlexTale map as `make` leaves it: the party in `start`, and a hall, a chamber and a dead end around it. */
export const MAP = {
  name: 'Fake dungeon',
  areas: pyDict([
    ['start', { name: 'Start', shape: [{ rect: [0, 0, 40, 30] }] }],
    ['area-2', { name: 'Area 2', shape: [{ rect: [60, 0, 40, 30] }] }],
    ['chamber', { name: 'Chamber', shape: [{ rect: [0, 50, 40, 30] }] }],
    ['dead-end', { name: 'Dead end', shape: [{ rect: [60, 50, 40, 30] }] }],
  ]),
  connections: [
    { id: 'start-area-2', a: 'start', b: 'area-2', label: 'east passage' },
    { id: 'start-chamber', a: 'start', b: 'chamber', label: 'south passage' },
    { id: 'start-dead-end', a: 'start', b: 'dead-end', label: 'crawl' },
  ],
  plugins: { flextale: { kinds: pyDict([['start', 'hall'], ['area-2', 'hall'], ['chamber', 'chamber'], ['dead-end', 'dead-end']]) } },
  stocker: 'flextale',
} as unknown as MapData

type Ranges = [number, number, string][]

// Each table maps a d20 range to a result. The map table names a piece by its kind and its ways out, which the
// generator reads from plain words: straight, left, right, 4-way, dead end, obstacle, roll again.
const MAP_TABLE: Ranges = [
  [1, 2, 'Straight hall'], [3, 4, 'Straight chamber'], [5, 5, 'Left turn hall'], [6, 6, 'Right turn hall'],
  [7, 7, 'Fork left/right hall'], [8, 8, 'Right turn chamber'], [9, 10, 'Fork straight/left chamber'],
  [11, 12, 'Dead end'], [13, 14, '4-way hall'], [15, 16, 'Straight hall with obstacle'], [17, 18, 'Roll again'],
  [19, 20, 'Dead end chamber'],
]
const ENCOUNTER: Ranges = [
  [1, 8, 'No Encounter'], [9, 10, 'Trap'], [11, 12, 'Obstacle'], [13, 14, 'Secret'],
  [15, 17, 'Combat Encounter'], [18, 18, 'Roll Twice'], [19, 20, 'Combat and Treasure'],
]
export const DEFAULT_TABLES: Record<string, Ranges> = {
  'map-generator-a': MAP_TABLE,
  'hallway-encounter-a': ENCOUNTER,
  'chamber-encounter-a': ENCOUNTER,
  'dead-end-encounter-a': ENCOUNTER,
  'trap-a-osr': [[1, 5, 'Dart: Save vs breath'], [6, 20, 'Pit: Save vs death']],
  'obstacle-a': [
    [1, 5, 'Rubble: Strength check'], [6, 10, 'Locked door: Strength check'],
    [11, 15, 'Trapped and locked door: as a locked door, with a trap'], [16, 20, 'Firm: reroll, disadvantage'],
  ],
  'secret-door-a': [[1, 20, 'A hidden latch']],
  'combat-encounter-a': [[1, 10, 'Two fake goblins'], [11, 20, 'One fake ogre']],
  'difficulty-class-a-osr': [
    [1, 1, 'Susceptible'], [2, 10, '+2 on roll'],
    [11, 15, 'Normal'], [16, 19, '-2 on roll'], [20, 20, 'Resistant'],
  ],
  'treasure-a': [
    [1, 1, 'Contact Poison'], [2, 2, 'No treasure'], [3, 4, 'Low Coin'],
    [5, 6, 'Low Gems'], [7, 8, 'Potion'], [9, 10, 'Scroll'],
    [11, 12, 'Additional Treasure'], [13, 20, 'Favorable Treasure'],
  ],
  'treasure-low-coin-a-osr': [[1, 20, '1d4 gp / 2d4 gp / 3d4 gp / 4d4 gp']],
  'treasure-low-gem-a-osr': [[1, 20, 'Agate: 1d4x; 2 gp']],
  'potion-a': [[1, 20, 'Fake Healing: heals']],
}

/** The rolls of an OSE encounter: distance 2d6 (40 feet), surprise of the party and of the monsters (none), reaction 2d6 (hostile). */
export const HOSTILE = [2, 2, 5, 5, 1, 1]

export function writeTables(dataDir: string, tables: Record<string, Ranges> = DEFAULT_TABLES, drop: string[] = []): void {
  for (const [name, ranges] of Object.entries(tables)) {
    if (drop.includes(name)) continue
    const folder = join(dataDir, 'tables', 'quickstart')
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, `${name}.json`), JSON.stringify({
      name: `quickstart/${name}`, dice: 'd20', ranges: ranges.map(([min, max, result]) => ({ min, max, result })),
    }))
  }
}

export interface FlextaleOptions {
  drop?: string[]
  tables?: Record<string, Ranges>
  party?: NewMember[]
  facts?: Record<string, PyValue>
  links?: Record<string, PyValue>[]
  extraMaps?: Record<string, MapData>
  stocker?: string | null
  /** The ruleset in place of OSE. */
  ruleset?: Plugin
}

/** An engine on `MAP` with `links` added to it and `stocker` as its stocker, and `extraMaps` by id beside it. */
export function makeEngine(t: TestContext, rolls: number[], options: FlextaleOptions = {}): { engine: Engine; root: string } {
  const root = tempFolder(t)
  const data = join(root, 'data')
  writeTables(data, options.tables, options.drop)
  const mapData = {
    ...(MAP as Record<string, unknown>), facts: options.facts ?? {}, links: [...(options.links ?? [])],
    stocker: options.stocker === undefined ? 'flextale' : options.stocker,
  } as unknown as MapData
  const campaign = makeCampaign(join(root, 'campaign'), {
    plugins: [options.ruleset?.name ?? 'ose', 'flextale'], mapData, start: 'start',
    party: options.party ?? [{ name: 'Brannoc', abilities: { STR: 14, DEX: 12 }, saves: { breath: 15, death: 12 } }],
    extraMaps: options.extraMaps ?? {},
  })
  const ruleset = options.ruleset ?? new OsePlugin(OSE_DATA_DIR, NO_RULES, null)
  const factories = { ...BUILTIN_PLUGINS, [ruleset.name]: () => ruleset, flextale: () => new FlextalePlugin(data) }
  return { engine: reopen(campaign, new ScriptedDice(rolls), factories), root }
}

/** Move the party from `start` into an area it has not explored, which rolls the encounter of the area. */
export function enter(engine: Engine, to = 'area-2'): Event[] {
  return engine.act({ type: 'move', to })
}

/** The FlexTale encounter state, `state.flextale.encounter`. */
export function encounterState(engine: Engine): Encounter {
  return encounterOf(engine.state())!
}

/** The FlexTale roll of `areaId` on the active map, by default of the area of the party. */
export function areaRoll(engine: Engine, areaId = partyArea(engine.state())): AreaRoll | undefined {
  return encounterState(engine).rolls!.find((roll) => roll.map === engine.state().active_map && roll.area === areaId)
}
