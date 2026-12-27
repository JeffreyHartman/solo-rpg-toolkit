/**
 * The table preferences of one campaign, ported from `preferences.py`: the panel layout, the map display options, the
 * snap of each map, the theme, and the 3D dice.
 *
 * They live in `preferences.json` in the campaign folder. They are not engine state: a change writes no state file,
 * no raw log entry, and no chat history entry. The store checks the shape of each value, not its meaning: the web
 * app owns the panel ids, the option names, and the theme names.
 */
import type { Layout } from '@solo-rpg/shared/layout'
import type { Preferences } from '@solo-rpg/shared/protocol'
import { existsSync } from 'node:fs'
import { loadJson, writeJson } from './campaign.ts'
import { CampaignFileError, PreferenceError } from './errors.ts'
import { pyDict, type PyValue } from './python.ts'

const THEME_NAME = /^[a-z0-9-]{1,32}$/
const KEYS = ['layout', 'map_options', 'map_snap', 'theme', 'dice'] as const

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function allBooleans(value: unknown): boolean {
  return isObject(value) && Object.values(value).every((v) => typeof v === 'boolean')
}

export class TablePreferences {
  private readonly path: string

  constructor(path: string) {
    this.path = path
  }

  /**
   * The saved preferences. A value never saved is null, or `{}` for the map options and the snap of each map. A file
   * that is not valid JSON or not UTF-8 counts as nothing saved, because preferences must not stop a campaign from opening.
   */
  read(): Preferences {
    let saved: Record<string, unknown> = {}
    try {
      saved = existsSync(this.path) ? loadJson(this.path) : {}
    } catch (error) {
      if (!(error instanceof CampaignFileError)) throw error
    }
    const { layout, map_options: options, map_snap: snap, theme, dice } = isObject(saved) ? saved : {}
    return {
      layout: isObject(layout) ? (layout as unknown as Layout) : null,
      map_options: isObject(options) ? (options as Record<string, boolean>) : {},
      map_snap: isObject(snap) ? (snap as Record<string, boolean>) : {},
      theme: typeof theme === 'string' ? theme : null,
      dice: typeof dice === 'string' ? dice : null,
    }
  }

  /**
   * Save the keys of `changes` that are layout, map_options, map_snap, theme, or dice. Keys left out keep their value.
   * `map_snap` maps a map id to whether a drop of the party token on that map snaps to the grid. Throws
   * `PreferenceError`, and saves nothing, when a value has the wrong shape.
   */
  change(changes: Record<string, unknown>): void {
    const given = pyDict(KEYS.filter((k) => Object.hasOwn(changes, k)).map((k) => [k, changes[k] as PyValue]))
    if ('layout' in given && !isObject(given.layout)) throw new PreferenceError('The layout must be an object.')
    if (!allBooleans('map_options' in given ? given.map_options : {})) throw new PreferenceError('The map options must be an object of true and false values.')
    if (!allBooleans('map_snap' in given ? given.map_snap : {})) {
      throw new PreferenceError('The snap of each map must be an object of map ids to true and false values.')
    }
    const theme = 'theme' in given ? given.theme : 'lantern'
    if (typeof theme !== 'string' || !THEME_NAME.test(theme)) {
      throw new PreferenceError('The theme must be a name of lowercase letters, digits, and hyphens.')
    }
    const dice = 'dice' in given ? given.dice : 'off'
    if (typeof dice !== 'string' || !THEME_NAME.test(dice)) {
      throw new PreferenceError('The dice must be "off" or a color set name of lowercase letters, digits, and hyphens.')
    }
    const saved = pyDict(Object.entries(this.read()) as [string, PyValue][])
    for (const [key, value] of Object.entries(given)) saved[key] = value
    writeJson(this.path, saved)
  }
}
