/**
 * The registry of dock panels. Add a panel by adding one entry here, or a plugin panel in `pluginPanels.ts`; a saved
 * layout that lacks it puts it at the end of its default side.
 */
import type { Component } from 'svelte'
import ChatPanel from './ChatPanel.svelte'
import CombatPanel from './CombatPanel.svelte'
import PartyPanel from './PartyPanel.svelte'
import ContextDrawer from './ContextDrawer.svelte'
import MapsPanel from './MapsPanel.svelte'
import ReaderPanel from './ReaderPanel.svelte'
import { openRecord, READER } from './reader'
import type { Side } from '@solo-rpg/shared/layout'
import { layout, type PanelPlace } from './layout.svelte'
import { pluginPanels } from './pluginPanels'
import { game } from './socket.svelte'

export interface PanelSpec extends PanelPlace {
  title: string
  component: Component<any>
  /** Read on each render, so the props follow the game state. */
  props?: () => Record<string, unknown>
  /** A panel that is not available has no tab and does not show. */
  available?: () => boolean
  /** The panel comes into view when it becomes available, and its dock shows what it showed before when it goes. */
  follows?: boolean
}

export const PANELS: PanelSpec[] = [
  { id: 'chat', title: 'Chat', side: 'left', open: true, component: ChatPanel },
  {
    id: 'party', title: 'Party', side: 'right', open: true, component: PartyPanel,
    props: () => ({
      party: game.state?.party ?? { members: [] }, items: game.state?.items ?? [], fields: game.fields.member, partyFields: game.fields.party,
    }),
  },
  {
    id: 'maps', title: 'Maps', side: 'right', component: MapsPanel,
    props: () => ({ state: game.state, onrecord: openRecord }),
    available: () => !!game.state?.active_map || Object.keys(game.state?.maps ?? {}).length > 0,
  },
  {
    id: 'combat', title: 'Combat', side: 'right', component: CombatPanel, follows: true,
    props: () => ({ combat: game.state?.combat, columns: game.fields.combat }),
    available: () => !!game.state?.combat,
  },
  { id: READER, title: 'Rules & notes', side: 'right', component: ReaderPanel, props: () => ({ page: game.page }) },
  { id: 'context', title: 'Context', side: 'right', component: ContextDrawer },
  ...Object.entries(pluginPanels).map(([id, { title, component, available }]): PanelSpec => ({
    id, title, side: 'right', component, available: () => game.state !== null && available(game.state),
  })),
]

export const panelById = (id: string): PanelSpec | undefined => PANELS.find((p) => p.id === id)

export const isAvailable = (id: string): boolean => {
  const spec = panelById(id)
  return !!spec && (spec.available?.() ?? true)
}

/**
 * The panel that the dock of `side` shows: its open panel, or its first available one while the open panel is not
 * available. The layout keeps the open panel, which shows again when it is back.
 */
export function shownPanel(side: Side): PanelSpec | undefined {
  const { open, tabs } = layout.docks[side]
  if (open === null) return undefined
  const id = isAvailable(open) ? open : tabs.find(isAvailable)
  return id === undefined ? undefined : panelById(id)
}
