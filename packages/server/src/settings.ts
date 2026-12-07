/**
 * The campaign settings store, ported from `settings.py`: `section -> key -> value`, saved to `settings.json` on every
 * change. The store does not check values; the owner of each section does that before it calls `set`.
 */
import { existsSync } from 'node:fs'
import { loadJson, writeJson } from './campaign.ts'
import { pyCopy, pyDict, pyGet, type PyValue } from './python.ts'

export const REFEREE_MODELS = ['sonnet', 'opus', 'haiku'] as const
export const REFEREE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export const REFEREE_DEFAULTS = { model: 'sonnet', effort: 'low', budget: 60_000 } as const

type Sections = Record<string, Record<string, PyValue>>

export class CampaignSettings {
  private readonly path: string
  private readonly data: Sections

  constructor(path: string) {
    this.path = path
    this.data = existsSync(path) ? loadJson<Sections>(path) : pyDict()
  }

  get(section: string, key: string, fallback: PyValue = null): PyValue {
    const values = pyGet(this.data, section) ?? {}
    return Object.hasOwn(values, key) ? values[key] : fallback
  }

  section(section: string): Record<string, PyValue> {
    return pyCopy(pyGet(this.data, section) ?? pyDict())
  }

  set(section: string, key: string, value: PyValue): void {
    if (!Object.hasOwn(this.data, section)) this.data[section] = pyDict()
    this.data[section]![key] = value
    writeJson(this.path, this.data)
  }
}
