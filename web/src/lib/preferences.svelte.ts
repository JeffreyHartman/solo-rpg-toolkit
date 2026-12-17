/**
 * The table preferences: the panel layout, the map display options, the snap of each map, the theme, and the 3D dice.
 * `adoptPreferences` applies what the server saved for the open campaign, and `watchPreferences`
 * sends each later change to the server.
 */
import { loadLayout, saveLayout } from './layout.svelte'
import { mapOptions } from './mapOptions.svelte'
import { mapSnap } from './mapSnap.svelte'
import { PANELS } from './panels'
import type { Preferences } from '@solo-rpg/shared/protocol'
import { savePreferences } from './socket.svelte'
import { DICE_SETS } from './dice3d'

export const THEMES = [
  { id: 'lantern', name: 'Lantern' },
  { id: 'survey', name: 'Survey ink' },
  { id: 'cyanotype', name: 'Cyanotype' },
]
export const DEFAULT_THEME = 'lantern'

// Playwright sets `navigator.webdriver`, so a browser test sees each card at once, with no 3D roll first.
export const DEFAULT_DICE = navigator.webdriver ? 'off' : 'bronze'

/** `dice` is a color set id of `DICE_SETS`, or "off". */
export const look = $state({ theme: DEFAULT_THEME, dice: DEFAULT_DICE })

const DEFAULT_OPTIONS = { ...mapOptions }

// The saved form of the preferences that the server has, so that adopting them sends nothing back.
let known = ''
// False until the server has sent the first preferences, so the defaults of a page that just opened never overwrite them.
let adopted = false

function current(): Preferences {
  return { layout: saveLayout(), map_options: $state.snapshot(mapOptions), map_snap: $state.snapshot(mapSnap), theme: look.theme, dice: look.dice }
}

/** Replaces the layout, the display options, the snap of each map, the theme, and the dice with the saved ones; a value never saved gets its default. */
export function adoptPreferences(saved: Preferences): void {
  const options = mapOptions as Record<string, boolean>
  for (const [key, fallback] of Object.entries(DEFAULT_OPTIONS)) {
    const value = saved.map_options[key]
    options[key] = typeof value === 'boolean' ? value : fallback
  }
  for (const id of Object.keys(mapSnap)) delete mapSnap[id]
  for (const [id, value] of Object.entries(saved.map_snap ?? {})) if (typeof value === 'boolean') mapSnap[id] = value
  look.theme = THEMES.some((t) => t.id === saved.theme) ? saved.theme! : DEFAULT_THEME
  look.dice = saved.dice === 'off' || DICE_SETS.some((d) => d.id === saved.dice) ? saved.dice! : DEFAULT_DICE
  loadLayout(saved.layout ? $state.snapshot(saved.layout) : null, PANELS)
  known = JSON.stringify(current())
  adopted = true
}

/** Puts the theme on the page, and sends each change of the preferences to the server. Call it once, while a component starts. */
export function watchPreferences(): void {
  $effect(() => {
    document.documentElement.dataset.theme = look.theme
  })
  $effect(() => {
    const now = current()
    const text = JSON.stringify(now)
    if (!adopted || text === known) return
    known = text
    savePreferences(now)
  })
}
