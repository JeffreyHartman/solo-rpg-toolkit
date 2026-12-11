/**
 * PROTOTYPE, never merge (#169). The client half of the plugin API: client slots (A1, A3), overrides by id that wrap
 * the original (A6 with G5), the engine event stream (A4), commands as the player (A5), a call that opens a widget
 * (G16), the dice roll hold (G3) and plugin assets (G6).
 *
 * Each plugin's client half is `web/src/plugins/<name>/client.ts`, which exports `register(api)`. The loader calls it
 * only for the plugins of the open campaign.
 */
import type { Component, Snippet } from 'svelte'
import type { Command, EngineEvent, EngineState, MechanicsCard, PluginApiEntry } from '@solo-rpg/shared/protocol'
import { act, game } from '../lib/socket.svelte'
import { layout, reveal } from '../lib/layout.svelte'
import { PANELS } from '../lib/panels'

export type SlotName = 'dock.panel' | 'sheet.section' | 'card.body' | 'dice.roll'

export interface DockPanelSlot { id: string; title: string; component: Component<any> }
export interface SheetSectionSlot { component: Component<{ member: Record<string, unknown> | null; state: EngineState }> }
export interface CardBodySlot { procedure: string; component: Component<{ card: MechanicsCard & Record<string, unknown> }> }
/** Shows the dice of a card. The chat holds the card, and every entry after it, until the promise settles. */
export type DiceRoll = (card: MechanicsCard & { dice_groups: DiceGroup[] }) => Promise<void>
export interface DiceGroup { faces: number; results: number[]; role: string | null }

/**
 * A wrapper of a widget: it gets the widget's props and `original`, which draws the widget under it. A wrapper can
 * pass changed props to `original`, for example fewer rows.
 */
export type Wrapper = Component<{ props: Record<string, unknown>; original: Snippet<[Record<string, unknown>?]> }>

interface Registered<T> { plugin: string; value: T }

export const client = $state({
  plugins: [] as string[],
  dockPanels: [] as Registered<DockPanelSlot>[],
  sheetSections: [] as Registered<SheetSectionSlot>[],
  cardBodies: [] as Registered<CardBodySlot>[],
  diceRolls: [] as Registered<DiceRoll>[],
  wrappers: {} as Record<string, Registered<Wrapper>[]>,
  log: [] as PluginApiEntry[],
})

type EventHandler = (event: EngineEvent) => void
const eventHandlers: Registered<{ type: string; handler: EventHandler }>[] = []

function note(plugin: string, call: string, tier: PluginApiEntry['tier'], tests: string, detail = '', outcome: PluginApiEntry['outcome'] = 'ok'): void {
  client.log.push({ plugin, call, tier, tests, detail, outcome, phase: 'client', at: Date.now() })
  if (client.log.length > 200) client.log.shift()
}

/** What one plugin's client half gets. */
export interface ClientApi {
  readonly plugin: string
  readonly version: number
  addDockPanel(slot: DockPanelSlot): void
  addSheetSection(slot: SheetSectionSlot): void
  addCardBody(slot: CardBodySlot): void
  addDiceRoll(roll: DiceRoll): void
  /** Wrap the widget `id`, for example `combat` (A6 with G5). Two wrappers of one id stack. */
  wrap(id: string, wrapper: Wrapper): void
  /** React to an engine event of `type`, or `*` for every one, as it arrives (A4). History does not replay. */
  on(type: string, handler: EventHandler): void
  /** Send an engine command as the player (A5). */
  act(command: Command): void
  /** Open a dock panel by its id, for example `party` (G16). */
  open(id: string): void
  /** The URL of this plugin's asset folder, or null (G6). */
  assets(): string | null
  /** The value of a campaign setting. */
  setting(section: string, key: string): string | null
  /** Log a use of the open tier, so the Plugin API panel shows it. */
  openTier(what: string, tests?: string): void
  state(): EngineState | null
}

function apiFor(plugin: string): ClientApi {
  return {
    plugin,
    version: 1,
    addDockPanel(slot) {
      client.dockPanels.push({ plugin, value: slot })
      addPanel(plugin, slot)
      note(plugin, `addDockPanel('${slot.id}')`, 'stable', 'A3')
    },
    addSheetSection(slot) {
      client.sheetSections.push({ plugin, value: slot })
      note(plugin, 'addSheetSection()', 'stable', 'A3')
    },
    addCardBody(slot) {
      client.cardBodies.push({ plugin, value: slot })
      note(plugin, `addCardBody('${slot.procedure}')`, 'stable', 'A3')
    },
    addDiceRoll(roll) {
      client.diceRolls.push({ plugin, value: roll })
      note(plugin, 'addDiceRoll()', 'gap', 'G3', 'the chat holds each card with dice until the promise settles')
    },
    wrap(id, wrapper) {
      if (!client.wrappers[id]) client.wrappers[id] = []
      client.wrappers[id].push({ plugin, value: wrapper })
      note(plugin, `wrap('${id}')`, 'gap', 'G5', 'the wrapper gets the original and draws it')
    },
    on(type, handler) {
      eventHandlers.push({ plugin, value: { type, handler } })
      note(plugin, `on('${type}')`, 'stable', 'A4')
    },
    act(command) {
      note(plugin, `act({type: '${command.type}'})`, 'stable', 'A5', 'as the player')
      act(command)
    },
    open(id) {
      note(plugin, `open('${id}')`, 'gap', 'G16')
      openPanel(id)
    },
    assets() {
      return game.pluginApi?.plugins.find((p) => p.name === plugin)?.assets ?? null
    },
    setting(section, key) {
      const row = game.settings?.options?.find((o) => o.section === section && o.key === key)
      return row ? String(row.value) : null
    },
    openTier(what, tests = 'A1') {
      note(plugin, what, 'open', tests)
    },
    state: () => game.state,
  }
}

function openPanel(id: string): void {
  reveal(id)
}

/** Add a plugin's dock panel to the panel registry and to the right dock, unless the layout has it already. */
function addPanel(plugin: string, slot: DockPanelSlot): void {
  if (!PANELS.some((p) => p.id === slot.id)) {
    PANELS.push({ id: slot.id, title: slot.title, side: 'right', component: slot.component, available: () => client.plugins.includes(plugin) })
  }
  const placed = layout.docks.left.tabs.includes(slot.id) || layout.docks.right.tabs.includes(slot.id) || layout.floating.some((f) => f.id === slot.id)
  if (!placed) layout.docks.right.tabs.push(slot.id)
}

const modules = import.meta.glob<{ register(api: ClientApi): void }>('../plugins/*/client.ts', { eager: true })

let loadedFor = ''

/** Load the client half of each plugin of the open campaign, once for each plugin list. */
export function loadClients(plugins: string[]): void {
  const key = plugins.join(',')
  if (key === loadedFor) return
  loadedFor = key
  client.plugins = plugins
  client.dockPanels = []
  client.sheetSections = []
  client.cardBodies = []
  client.diceRolls = []
  client.wrappers = {}
  eventHandlers.length = 0
  for (const name of plugins) {
    const found = modules[`../plugins/${name}/client.ts`]
    if (!found) continue
    try {
      found.register(apiFor(name))
    } catch (error) {
      note(name, 'register', 'stable', 'A1', `the client half failed: ${(error as Error).message}`, 'refused')
    }
  }
}

/** Give each live engine event to the handlers that asked for its type. A throw turns off only that handler's call. */
export function dispatch(events: EngineEvent[]): void {
  for (const event of events) {
    for (const { plugin, value } of eventHandlers) {
      if (value.type !== '*' && value.type !== event.type) continue
      try {
        value.handler(event)
      } catch (error) {
        note(plugin, `on('${value.type}')`, 'stable', 'A4', (error as Error).message, 'refused')
      }
    }
  }
}

const HOLD_LIMIT_MS = 8000

/** Show the dice of `card` with the first `dice.roll` plugin. Settles after the roll or the time limit. */
export function rollDice(card: MechanicsCard & Record<string, unknown>): Promise<void> {
  const roll = client.diceRolls[0]
  if (!roll || !Array.isArray(card.dice_groups) || !card.dice_groups.length) return Promise.resolve()
  const limit = new Promise<void>((resolve) => setTimeout(resolve, HOLD_LIMIT_MS))
  const shown = roll.value(card as unknown as MechanicsCard & { dice_groups: DiceGroup[] }).catch((error: Error) => {
    note(roll.plugin, 'dice.roll', 'gap', 'G3', error.message, 'refused')
  })
  return Promise.race([shown, limit])
}

export const hasDiceRoll = (): boolean => client.diceRolls.length > 0
