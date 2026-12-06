/** The campaign folder, ported from `campaign.py`: where the engine keeps its state and writes into the vault. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { CampaignFileError, CampaignVersionError } from './errors.ts'
import type { State } from './state.ts'

export const STATE_VERSION = 1

export class CampaignPaths {
  readonly root: string
  constructor(root: string) {
    this.root = root
  }
  get settings() { return join(this.root, 'campaign.json') }
  get campaignSettings() { return join(this.root, 'settings.json') }
  get preferences() { return join(this.root, 'preferences.json') }
  get state() { return join(this.root, 'engine', 'state.json') }
  get chatHistory() { return join(this.root, 'engine', 'chat.jsonl') }
  get vault() { return join(this.root, 'vault') }
  get referee() { return join(this.root, 'referee') }
  get name() { return basename(this.root) }
  rawLog(session: number) { return join(this.vault, 'Sessions', 'Raw', `Session ${pad3(session)}.md`) }
}

export function pad3(n: number): string {
  return String(n).padStart(3, '0')
}

export function loadJson<T = Record<string, unknown>>(path: string): T {
  if (!existsSync(path)) throw new CampaignFileError(`not found: ${path}`)
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T
  } catch (error) {
    throw new CampaignFileError(`invalid JSON in ${path}: ${(error as Error).message}`)
  }
}

/** The engine state of the campaign. Throws `CampaignVersionError` for a state in another format. */
export function loadState(paths: CampaignPaths): State {
  const state = loadJson<State>(paths.state)
  if (state.version === undefined) {
    throw new CampaignVersionError(
      `The campaign at ${paths.root} uses the old one-map save format, which this harness cannot open. Start a new campaign.`,
    )
  }
  if (state.version !== STATE_VERSION) {
    throw new CampaignVersionError(
      `The campaign at ${paths.root} has save format version ${state.version}; this harness reads version ${STATE_VERSION}.`,
    )
  }
  return state
}

/**
 * Write `payload` with 2-space indent through a temp file, so a crash leaves the old file whole.
 * Python's `json.dumps` escapes every non-ASCII character, and so does this, to keep the files byte-equal.
 */
export function writeJson(path: string, payload: unknown): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp`
  writeFileSync(tmp, asciiJson(payload, 2) + '\n')
  renameSync(tmp, path)
}

/**
 * JSON as Python's `json.dumps` writes it: `", "` and `": "` between items with no indent, each non-ASCII UTF-16 unit
 * as `\uXXXX`. One gap stays: Python writes a float with no fraction as `1.0`, and JavaScript has no float type.
 */
export function asciiJson(payload: unknown, indent?: number): string {
  const text = indent === undefined ? compact(payload) : JSON.stringify(payload, null, indent)
  return text.replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

function compact(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => compact(v ?? null)).join(', ')}]`
  if (value !== null && typeof value === 'object') {
    const items = Object.entries(value).filter(([, v]) => v !== undefined)
    return `{${items.map(([k, v]) => `${JSON.stringify(k)}: ${compact(v)}`).join(', ')}}`
  }
  return JSON.stringify(value)
}
