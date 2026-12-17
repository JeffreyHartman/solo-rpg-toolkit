/**
 * The dock panel of each plugin that has a web part, by plugin id (ADR 0019). A new plugin panel is one entry here.
 * The panel is available when the state holds the plugin's data, `state.<id>`, so a plugin with a panel must seed it.
 */
import type { Component } from 'svelte'
import MythicPanel from '../../../plugins/mythic/web/MythicPanel.svelte'

export const pluginPanels: Record<string, { title: string; component: Component }> = {
  mythic: { title: 'Mythic', component: MythicPanel },
}
