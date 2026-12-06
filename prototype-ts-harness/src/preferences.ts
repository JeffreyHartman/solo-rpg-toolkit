/** The table preferences of one campaign, ported from `preferences.py`. They are not engine state. */
import { existsSync } from 'node:fs'
import { loadJson, writeJson } from './campaign.ts'
import { CampaignFileError, PreferenceError } from './errors.ts'
import type { Preferences } from '../../web/src/lib/protocol.ts'

const THEME_NAME = /^[a-z0-9-]{1,32}$/
const KEYS = ['layout', 'map_options', 'map_snap', 'theme'] as const

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const allBooleans = (v: unknown) => isObject(v) && Object.values(v).every((x) => typeof x === 'boolean')

export class TablePreferences {
  readonly path: string
  constructor(path: string) {
    this.path = path
  }

  /** The saved preferences. A file that is not valid JSON counts as nothing saved. */
  read(): Preferences {
    let saved: Record<string, unknown> = {}
    try {
      saved = existsSync(this.path) ? loadJson(this.path) : {}
    } catch (error) {
      if (!(error instanceof CampaignFileError)) throw error
    }
    const { layout, map_options: options, map_snap: snap, theme } = saved
    return {
      layout: isObject(layout) ? (layout as unknown as Preferences['layout']) : null,
      map_options: isObject(options) ? (options as Record<string, boolean>) : {},
      map_snap: isObject(snap) ? (snap as Record<string, boolean>) : {},
      theme: typeof theme === 'string' ? theme : null,
    }
  }

  /** Save the keys of `changes` that are preference keys. Throws `PreferenceError`, and saves nothing, for a wrong shape. */
  change(changes: Record<string, unknown>): void {
    const given = Object.fromEntries(KEYS.filter((k) => k in changes).map((k) => [k, changes[k]]))
    if ('layout' in given && !isObject(given.layout)) throw new PreferenceError('The layout must be an object.')
    if (!allBooleans(given.map_options ?? {})) throw new PreferenceError('The map options must be an object of true and false values.')
    if (!allBooleans(given.map_snap ?? {})) {
      throw new PreferenceError('The snap of each map must be an object of map ids to true and false values.')
    }
    const theme = given.theme ?? 'lantern'
    if (typeof theme !== 'string' || !THEME_NAME.test(theme)) {
      throw new PreferenceError('The theme must be a name of lowercase letters, digits, and hyphens.')
    }
    writeJson(this.path, { ...this.read(), ...given })
  }
}
