/**
 * The campaign settings store: `section -> key -> value`, saved to `settings.json` on every change. The store does not
 * check values; the owner of each section does that before it calls `set`, and again after `get`, because a person can
 * edit the file.
 */
import type { RefereeSettings } from '@solo-rpg/shared/protocol'
import { existsSync } from 'node:fs'
import { loadJson, writeJson } from './campaign.ts'
import { isDict } from './narrow.ts'
import { pyDict, pyGet, type PyValue } from './python.ts'

export const REFEREE_DEFAULTS: RefereeSettings = { model: 'sonnet', effort: 'low', budget: 60_000 }

export class CampaignSettings {
  private readonly path: string
  private readonly data: Record<string, PyValue>

  constructor(path: string) {
    this.path = path
    const saved: unknown = existsSync(path) ? loadJson(path) : null
    this.data = isDict(saved) ? saved : pyDict()
  }

  /** The stored value, which can be any JSON value, or undefined with none stored. */
  get(section: string, key: string): PyValue {
    return pyGet(this.section(section), key)
  }

  set(section: string, key: string, value: PyValue): void {
    const values = this.section(section)
    values[key] = value
    this.data[section] = values
    writeJson(this.path, this.data)
  }

  /** The stored values of `section`, empty when the file holds no object for it. */
  private section(section: string): Record<string, PyValue> {
    const values = pyGet(this.data, section)
    return isDict(values) ? values : pyDict()
  }
}
