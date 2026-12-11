/**
 * The registry of dock panels. Add a panel by adding one entry here; a saved layout that
 * lacks it puts it at the end of its default side.
 */
import type { Component } from 'svelte'
// PROTOTYPE (#108): the chat panel shows the chat of main or one of the prototype designs.
import ChatHost from './prototype-chat/ChatHost.svelte'
import CombatPanel from './CombatPanel.svelte'
import PartyPanel from './PartyPanel.svelte'
import ContextDrawer from './ContextDrawer.svelte'
import MapsPanel from './MapsPanel.svelte'
import ReaderPanel from './ReaderPanel.svelte'
import { openRecord, READER } from './reader'
import type { PanelPlace } from './layout.svelte'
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
  { id: 'chat', title: 'Chat', side: 'left', open: true, component: ChatHost },
  {
    id: 'party', title: 'Party', side: 'right', open: true, component: PartyPanel,
    props: () => ({
      party: game.state?.party ?? { members: [] }, fields: game.fields.member, partyFields: game.fields.party,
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
]

export const panelById = (id: string): PanelSpec | undefined => PANELS.find((p) => p.id === id)

export const isAvailable = (id: string): boolean => {
  const spec = panelById(id)
  return !!spec && (spec.available?.() ?? true)
}
