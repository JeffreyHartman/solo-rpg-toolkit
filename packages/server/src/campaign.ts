/**
 * The campaign folder, ported from `campaign.py`: where the engine keeps its state and writes into the vault.
 *
 * Layout under the campaign folder:
 *
 * - `campaign.json`: the plugin list and the name.
 * - `settings.json`: campaign settings, changed by the player during play.
 * - `preferences.json`: table preferences (layout, map display options, theme), written by `TablePreferences`.
 * - `engine/state.json`: engine state, written only by the engine.
 * - `engine/chat.jsonl`: the chat history of every session, written only by the engine.
 * - `vault/`: the Obsidian vault. `vault/State.md` is the read-only state note, and `vault/Sessions/Raw/` holds one
 *   raw log per session.
 * - `referee/`: the Referee's secret notes, outside the vault. `referee/conversations/` holds the saved Referee
 *   conversations, one JSONL file each (ADR 0007). `referee/logs/` holds one Referee log per session (ADR 0021).
 */
import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname, sep } from 'node:path'
import { CampaignFileError, CampaignVersionError } from './errors.ts'
import { addMap, placeParty, type MapData } from './mapstate.ts'
import { addMember } from './party.ts'
import { loads, pad3, pyCopy, pyDict, pyDumps, pyReadTextStrict, pyResolve, pyStr, UnicodeDecodeError, type PyDict, type PyValue, pyPath } from './python.ts'
import type { State } from './state.ts'
import { createVault, writeCharacterNotes, writeStateNote } from './vault.ts'

/** The version of the `state.json` format, the many-maps format of ADR 0006. */
export const STATE_VERSION = 1

export class CampaignPaths {
  readonly root: string

  constructor(root: string) {
    this.root = root
  }

  get settings(): string {
    return pyPath(this.root, 'campaign.json')
  }

  get campaignSettings(): string {
    return pyPath(this.root, 'settings.json')
  }

  get preferences(): string {
    return pyPath(this.root, 'preferences.json')
  }

  get state(): string {
    return pyPath(this.root, 'engine', 'state.json')
  }

  get chatHistory(): string {
    return pyPath(this.root, 'engine', 'chat.jsonl')
  }

  get vault(): string {
    return pyPath(this.root, 'vault')
  }

  get stateNote(): string {
    return pyPath(this.vault, 'State.md')
  }

  get referee(): string {
    return pyPath(this.root, 'referee')
  }

  get conversations(): string {
    return pyPath(this.referee, 'conversations')
  }

  /** The folder name of the campaign, its name when `campaign.json` gives none. */
  get name(): string {
    return this.root === '.' ? '' : basename(this.root)
  }

  rawLog(session: number): string {
    return pyPath(this.vault, 'Sessions', 'Raw', `Session ${pad3(session)}.md`)
  }

  refereeLog(session: number): string {
    return pyPath(this.referee, 'logs', `Session ${pad3(session)}.md`)
  }

  /** True for a file of the vault or the referee folder that only the engine writes. `resolved` must be a resolved path. */
  isEngineWritten(resolved: string): boolean {
    const vault = pyResolve(this.vault)
    const logs = [pyPath(vault, 'Sessions', 'Raw'), pyPath(pyResolve(this.referee), 'logs')]
    return resolved === pyPath(vault, 'State.md') || logs.some((folder) => resolved === folder || resolved.startsWith(folder + sep))
  }
}

export function loadJson<T = Record<string, PyValue>>(path: string): T {
  if (!existsSync(path)) throw new CampaignFileError(`not found: ${path}`)
  const text = readUtf8(path)
  try {
    return loads(text) as T
  } catch (error) {
    throw new CampaignFileError(`invalid JSON in ${path}: ${(error as Error).message}`, { cause: error })
  }
}

function readUtf8(path: string): string {
  try {
    return pyReadTextStrict(path)
  } catch (error) {
    if (error instanceof UnicodeDecodeError) throw new CampaignFileError(`not UTF-8 text: ${path}`, { cause: error })
    throw error
  }
}

/**
 * The engine state of the campaign. Throws `CampaignVersionError` for a state in another format, and
 * `CampaignFileError` for one with no party.
 */
export function loadState(paths: CampaignPaths): State {
  const state = loadJson<State>(paths.state)
  const version = state.version as PyValue
  if (version === undefined || version === null) {
    throw new CampaignVersionError(
      `The campaign at ${paths.root} uses the old one-map save format, which this harness cannot open. Start a new campaign.`,
    )
  }
  // Python compares `True == 1`, so a version of true opens.
  if (version !== STATE_VERSION && version !== true) {
    throw new CampaignVersionError(
      `The campaign at ${paths.root} has save format version ${pyStr(version)}; this harness reads version ${STATE_VERSION}.`,
    )
  }
  if (!Array.isArray((state as Partial<State>).party?.members)) throw new CampaignFileError(`no party in ${paths.state}`)
  return state
}

/** Write `payload` as `json.dumps(payload, indent=2)` does, through a temp file, so a crash leaves the old file whole. */
export function writeJson(path: string, payload: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp`
  writeFileSync(tmp, pyDumps(payload as PyValue, 2) + '\n')
  renameSync(tmp, path)
}

export interface NewCampaign {
  /** One map in the save format of `mapstate`, the active map `mapId`. With null the campaign holds no map. */
  mapData?: MapData | null
  /** The area of `mapData` where the party token starts. It becomes explored. */
  start?: string | null
  party?: Record<string, PyValue>[]
  /** The campaign name. It defaults to the folder name. */
  name?: string | null
  /** The starting `settings.json`, `section -> key -> value`. With none the file is not written. */
  settings?: PyDict<PyDict> | null
  mapId?: string
  /** More maps by id, stored as they are, hidden unless they set their own `fog`. */
  extraMaps?: PyDict<MapData> | null
  /** The premise for the campaign note. An empty one leaves it for the Referee to write. */
  premise?: string
}

/**
 * Write a new campaign folder at `root` with the plugins `plugins`, then the vault and the referee folder. With no
 * `mapData` the campaign holds no map and no active map, so the Referee's opening turn makes them. Throws
 * `CampaignFileError` when `root` holds a campaign already, or when `start` is not an area of `mapData`.
 */
export function createCampaign(root: string, plugins: readonly string[], options: NewCampaign = {}): string {
  const { mapData = null, start = null, party = [], name = null, settings = null, mapId = 'level-1', extraMaps = null, premise = '' } = options
  const paths = new CampaignPaths(root)
  if (existsSync(paths.settings)) throw new CampaignFileError(`a campaign already exists at ${paths.root}`)
  if (mapData !== null && (start === null || !Object.hasOwn(mapData.areas ?? {}, start))) {
    throw new CampaignFileError(`start area '${pyStr(start)}' is not on the map`)
  }
  writeJson(paths.settings, pyDict<PyValue>([['plugins', [...plugins]], ['name', name || paths.name]]))
  if (settings !== null && Object.keys(settings).length) writeJson(paths.campaignSettings, settings)
  const state: State = { version: STATE_VERSION, session: 1, party: { members: [] }, maps: pyDict(), active_map: null }
  for (const data of pyCopy(party)) addMember(state, data)
  if (mapData !== null) addMap(state, mapId, mapData)
  for (const [extraId, extra] of Object.entries(extraMaps ?? {})) addMap(state, extraId, extra)
  if (mapData !== null) placeParty(state, mapId, start!)
  writeJson(paths.state, state)
  createVault(paths, name || paths.name, plugins, premise)
  writeStateNote(paths, state)
  writeCharacterNotes(paths, state)
  return paths.root
}
