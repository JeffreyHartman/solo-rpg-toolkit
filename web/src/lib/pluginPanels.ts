/**
 * The dock panels of the plugins that have a web part, by panel id, which a saved layout holds (ADR 0019). A new
 * plugin panel is one entry here. Each entry says from the state when its panel is available.
 */
import type { EngineState } from '@solo-rpg/shared/protocol'
import type { Component } from 'svelte'
import MythicPanel from '../../../plugins/mythic/web/MythicPanel.svelte'
import type { ShopView } from '../../../plugins/ose/server/shop-view'
import ShopPanel from '../../../plugins/ose/web/ShopPanel.svelte'

interface PluginPanel {
  title: string
  component: Component
  available: (state: EngineState) => boolean
}

export const pluginPanels: Record<string, PluginPanel> = {
  mythic: { title: 'Mythic', component: MythicPanel, available: (state) => Object.hasOwn(state, 'mythic') },
  'ose.shop': {
    title: 'Shop', component: ShopPanel, available: (state) => (state as { ose?: ShopView }).ose?.shop !== undefined,
  },
}
