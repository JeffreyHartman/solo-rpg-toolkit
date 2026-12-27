/**
 * The campaign settings store, ported from `settings.py`: `section -> key -> value`, saved to `settings.json` on every
 * change. The store does not check values; the owner of each section does that before it calls `set`.
 */
import type { RefereeSettings } from '@solo-rpg/shared/protocol'
import { existsSync } from 'node:fs'
import { loadJson, writeJson } from './campaign.ts'
import { pyCopy, pyDict, pyGet, type PyValue } from './python.ts'

export const REFEREE_DEFAULTS: RefereeSettings = { model: 'sonnet', effort: 'low', budget: 60_000 }

type Sections = Record<string, Record<string, PyValue>>

export class CampaignSettings {
  private readonly path: string
  private readonly data: Sections

  constructor(path: string) {
    this.path = path
    this.data = existsSync(path) ? loadJson<Sections>(path) : pyDict()
  }

  /** The stored value, or `fallback` with none stored. `T` is the type that the owner of the section checks. */
  get<T extends PyValue = PyValue>(section: string, key: string, fallback: NoInfer<T>): T {
    return pyGet(pyGet(this.data, section, {}), key, fallback) as T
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
