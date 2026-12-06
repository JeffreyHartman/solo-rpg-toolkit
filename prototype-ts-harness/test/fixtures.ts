/** Test campaigns in temp folders: a TypeScript stand-in for `create_campaign` and the maps of `tests/harness_fixtures.py`. */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CampaignPaths, writeJson } from '../src/campaign.ts'
import { openCampaign, type Engine } from '../src/engine.ts'
import { addMap, placeParty } from '../src/mapstate.ts'
import type { State } from '../src/state.ts'

const MAPS = JSON.parse(readFileSync(new URL('./data/maps.json', import.meta.url), 'utf8')) as Record<string, Record<string, unknown>>

export const HAND_MADE_MAP = MAPS.hand_made!
export const LEVEL_2 = MAPS.level_2!
export const PYTHON_GEOMETRY = JSON.parse(readFileSync(new URL('./data/python-geometry.json', import.meta.url), 'utf8')) as Record<string, unknown>

/** A temp folder that `cleanup` removes. */
export function tempFolder(): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'ts-harness-'))
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

/** A campaign in `root` with `mapData` as map `level-1`, the party token in `start`, and `changes` saved into its state. */
export function makeCampaign(root: string, mapData: Record<string, unknown> = HAND_MADE_MAP, start = 'gate', changes: Partial<State> = {}): CampaignPaths {
  const paths = new CampaignPaths(root)
  writeJson(paths.settings, { plugins: ['bare'], name: 'test' })
  const state: State = { version: 1, session: 1, party: { members: [{ name: 'Brannoc' }] }, maps: {}, active_map: null }
  addMap(state, 'level-1', mapData)
  placeParty(state, 'level-1', start)
  writeJson(paths.state, { ...state, ...changes })
  return paths
}

export function bareEngine(root: string, changes: Partial<State> = {}, mapData: Record<string, unknown> = HAND_MADE_MAP): Engine {
  return openCampaign(makeCampaign(root, mapData, 'gate', changes).root)
}
