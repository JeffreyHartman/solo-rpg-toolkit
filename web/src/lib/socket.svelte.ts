import type {
  Action,
  BookProgress,
  BookRow,
  BookStep,
  FolderListing,
  CampaignScreen,
  CampaignSettings,
  CampaignSummary,
  ChatOffer,
  ClientMessage,
  Command,
  ConfirmLevel,
  ContextReading,
  CreationForm,
  EngineEvent,
  EngineState,
  FieldSpecs,
  HistoryEntry,
  MenuProcedure,
  OpenTableMessage,
  PluginsByKind,
  Page,
  PageRequest,
  Preferences,
  JudgmentOwner,
  MechanicsCard,
  ProposalAnswer,
  RefereeEvent,
  Route,
  RefereeSettings,
  ServerMessage,
  SessionCard,
  StatusLine,
  Citation,
  UnreadableCampaign,
} from '@solo-rpg/shared/protocol'
import { roll3d } from './dice3d'
import { look } from './preferences.svelte'

export type ChatEntry =
  | { kind: 'narration' | 'answer' | 'status' | 'ooc'; text: string }
  /** `ooc` is true for an out-of-character message of the player. */
  | { kind: 'player'; text: string; ooc?: boolean }
  | { kind: 'event' | 'error'; text: string; offer?: ChatOffer }
  /** `held` is true while a live card waits for its 3D dice. */
  | { kind: 'mechanics'; card: MechanicsCard; damage?: MechanicsCard; held?: boolean }
  | { kind: 'session'; text: string; card: SessionCard }
  | { kind: 'round'; round: number }
  | { kind: 'tool'; id: string; label: string; outcome: 'running' | 'ok' | 'failed' | 'denied'; error?: string }

export type SessionControl = 'compact' | 'new_session' | 'end_session' | 'close_without_writeup' | 'opening_turn'

export const game = $state({
  connected: false,
  state: null as EngineState | null,
  actions: [] as Action[],
  // What a drop of the party token on each area would run, by area id, for the map to show during a drag.
  routes: {} as Record<string, Route>,
  status: { clock: null, light_sources: [], light_unit: null, time: 0, time_units: [] } as StatusLine,
  chat: [] as ChatEntry[],
  // True from the server's `turn` message while a Referee turn runs or waits; direct actions are off.
  refereeBusy: false,
  // False when the server runs no Referee (`--referee none`).
  refereeRuns: true,
  settings: null as CampaignSettings | null,
  fields: { member: [], party: [], campaign: [], combat: [], item_kinds: [] } as FieldSpecs,
  // The token that a hover on a combat row lights up on the map.
  litToken: null as string | null,
  creation: null as CreationForm | null,
  procedures: [] as MenuProcedure[],
  // The latest error message from the server, and how many have come, so a form can tell a new one from an old one.
  lastError: '',
  errorCount: 0,
  context: null as ContextReading | null,
  // The session control sent last, until the server answers it.
  control: null as SessionControl | null,
  // The campaign screen from the latest snapshot; the table shows once the player picks one of its offers.
  campaign: null as CampaignScreen | null,
  atTable: false,
  // Set while the New and Open campaign screen is showing; null while a campaign is open.
  library: null as { campaigns: (CampaignSummary | UnreadableCampaign)[]; plugins: PluginsByKind } | null,
  // The table preferences from the latest snapshot. App.svelte adopts them when this changes.
  preferences: null as Preferences | null,
  /** The citation of each rule in the rule index, by key, from the latest snapshot. */
  rules: {} as Record<string, Citation>,
  /** What the markdown panel shows: the latest `page` reply, or null before the first. */
  page: null as Page | null,
  /** The pages that Back returns to, the latest last. */
  pageBack: [] as Page[],
  /** The vault path of each record the markdown panel may show, without `.md`. */
  records: [] as string[],
  /** True while the Books screen shows, over the Main menu or the table. */
  booksOpen: false,
  /** The latest `books` message: one row for each importer, and the step each busy one runs. */
  books: null as { importers: BookRow[]; busy: Record<string, BookStep> } | null,
  /** The latest progress of each busy importer. */
  bookProgress: {} as Record<string, BookProgress>,
  /** The latest folder of the browse dialog. */
  folder: null as FolderListing | null,
})

// Set when a page request goes out, so that its reply puts the page on show onto `game.pageBack`.
let pageAsked = false

// Index in game.chat of the narration this turn is streaming into, or -1.
let openText = -1
let socket: WebSocket | null = null

const SAVE_DELAY_MS = 400
// The latest preferences that wait for the delay to end. A drag changes them many times a second.
let unsaved: Preferences | null = null
let saveTimer: ReturnType<typeof setTimeout> | undefined

export function connect(): void {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
  socket = new WebSocket(`${scheme}://${location.host}/ws`)
  socket.onopen = () => {
    game.connected = true
    flushPreferences()
  }
  socket.onclose = () => {
    game.connected = false
    setTimeout(connect, 1000)
  }
  socket.onmessage = (message) => receive(JSON.parse(message.data) as ServerMessage)
}

addEventListener('pagehide', flushPreferences)

/** Sends the preferences after a short quiet time. A newer call replaces one that still waits. */
export function savePreferences(preferences: Preferences): void {
  unsaved = preferences
  clearTimeout(saveTimer)
  saveTimer = setTimeout(flushPreferences, SAVE_DELAY_MS)
}

/** Sends the preferences that wait, now. */
export function flushPreferences(): void {
  clearTimeout(saveTimer)
  if (!unsaved || socket?.readyState !== WebSocket.OPEN) return
  const { layout, map_options, map_snap, theme, dice } = unsaved
  unsaved = null
  send({ type: 'set_preferences', layout: layout ?? undefined, map_options, map_snap, theme: theme ?? undefined, dice: dice ?? undefined })
}

function receive(message: ServerMessage): void {
  switch (message.type) {
    case 'library':
      game.library = { campaigns: message.campaigns, plugins: message.plugins }
      return
    case 'snapshot':
      settle()
      game.chat = []
      openText = -1
      game.atTable = false
      game.campaign = message.campaign
      game.library = null
      game.settings = message.settings
      game.fields = message.fields
      game.procedures = message.procedures
      game.context = message.context
      game.refereeRuns = message.referee_runs
      game.refereeBusy = message.referee_turn
      game.rules = message.rules
      game.records = message.records
      game.page = null
      game.pageBack = []
      // Preferences that wait to be sent are newer than the saved ones.
      if (!unsaved) game.preferences = message.preferences
      break
    case 'history':
      settle()
      game.chat = []
      for (const entry of message.entries) {
        if (entry.type === 'events') pushEvents(entry.events)
        else if (entry.type === 'player') game.chat.push({ kind: 'player', text: entry.text, ooc: entry.ooc })
        else game.chat.push({ kind: entry.type, text: entry.text })
      }
      openText = -1
      game.atTable = true
      return
    case 'error':
      game.lastError = message.message
      game.errorCount += 1
      game.chat.push({ kind: 'error', text: message.message, offer: message.offer })
      game.control = null
      pageAsked = false
      return
    case 'context':
      game.context = message
      return
    case 'session':
      game.control = null
      game.campaign = message.campaign
      game.records = message.records
      game.atTable = false
      game.chat.push({
        kind: 'event',
        text: message.note
          ? `Session note written: ${message.note}. Session ${message.session} begins.`
          : `Session ${message.session} begins.`,
      })
      return
    case 'books':
      game.books = { importers: message.importers, busy: message.busy }
      for (const id of Object.keys(game.bookProgress)) if (!message.busy[id]) delete game.bookProgress[id]
      return
    case 'book_progress':
      if (game.books?.busy[message.importer]) {
        const { importer, step, done, total } = message
        game.bookProgress[importer] = { importer, step, done, total }
      }
      return
    case 'folder':
      game.folder = message
      return
    case 'player':
      settle()
      game.chat.push({ kind: 'player', text: message.text, ooc: message.ooc })
      return
    case 'page':
      if (pageAsked && game.page) game.pageBack.push(game.page)
      pageAsked = false
      game.page = message.page
      return
    case 'turn':
      game.refereeBusy = message.running
      if (!message.running && game.control === 'opening_turn') game.control = null
      if (message.records) game.records = message.records
      return
    case 'referee':
      onReferee(message.event)
      return
    case 'settings':
      game.settings = message.settings
      game.state = message.state
      return
    case 'events':
      settle()
      pushEvents(message.events, true)
      openText = -1
      break
  }
  game.state = message.state
  game.actions = message.actions
  game.routes = message.routes ?? {}
  game.status = message.status
  game.creation = message.creation
}

// The cards of the latest live events, which wait in the chat for the throw of their 3D dice.
let held: Extract<ChatEntry, { kind: 'mechanics' }>[] = []
let thrown = new AbortController()

/** Shows the cards that wait and takes their dice off the table. */
function settle(): void {
  thrown.abort()
  for (const entry of held) entry.held = false
  held = []
}

async function rollHeld(): Promise<void> {
  const waiting = held
  thrown = new AbortController()
  // A hidden tab draws no frames, so its dice would never land.
  if (look.dice !== 'off' && !document.hidden) {
    await roll3d(waiting.flatMap((e) => (e.damage ? [e.card, e.damage] : [e.card])), look.dice, thrown.signal)
  }
  if (held === waiting) settle()
}

/** Adds the cards of `events` to the chat. The 3D dice roll only for `live` events, not for a history. */
function pushEvents(events: EngineEvent[], live = false): void {
  for (const event of events) {
    // A free edit of the character sheet is logged with no card.
    if (event.type === 'field_edited') continue
    // A rename shows in the card or the edit before it, which carries the same text.
    if (event.type === 'member_renamed') continue
    // The ruleset's death card before it says the same.
    if (event.type === 'member_died') continue
    // "Close the door" is logged with no card.
    if (event.type === 'door_closed') continue
    // The route card names every area, so the steps of a route show no card of their own.
    if (event.type === 'moved' && event.route) continue
    if (event.type === 'mechanics' && event.procedure === 'set_field') continue
    // A plugin marks a minor card with `fold`, so it shows among the harness notes.
    if (event.type === 'mechanics' && event.fold === true) {
      game.chat.push({ kind: 'tool', id: '', label: event.text ?? 'Roll', outcome: 'ok' })
      continue
    }
    if (event.type === 'round_started') {
      game.chat.push({ kind: 'round', round: Number(event.round) })
      continue
    }
    if (event.type === 'mechanics') {
      const card = event as unknown as MechanicsCard
      const last = game.chat.at(-1)
      if (card.joins && last?.kind === 'mechanics' && !last.damage) {
        last.damage = card
        continue
      }
      game.chat.push({ kind: 'mechanics', card, held: live })
      if (live) held.push(game.chat.at(-1) as Extract<ChatEntry, { kind: 'mechanics' }>)
    } else if (event.type === 'session_started') {
      const { session, map, area, members } = event as unknown as SessionCard
      game.chat.push({ kind: 'session', text: event.text ?? event.type, card: { session, map, area, members } })
    } else if (event.type === 'ooc_note') {
      game.chat.push({ kind: event.answer ? 'answer' : 'ooc', text: event.text ?? '' })
    } else if (event.text) {
      game.chat.push({ kind: 'event', text: event.text })
    }
  }
  if (live) void rollHeld()
}

function onReferee(event: RefereeEvent): void {
  if (event.type === 'text') {
    settle()
    if (openText < 0) {
      game.chat.push({ kind: event.ooc ? 'answer' : 'narration', text: '' })
      openText = game.chat.length - 1
    }
    const entry = game.chat[openText]
    if (entry.kind === 'narration' || entry.kind === 'answer') entry.text += event.text
  } else if (event.type === 'tool_start') {
    const open = openText >= 0 ? game.chat[openText] : null
    if (open && open.kind === 'narration') {
      open.kind = 'status'
      open.text = open.text.trim()
    }
    openText = -1
    game.chat.push({ kind: 'tool', id: event.id, label: event.label, outcome: 'running' })
  } else if (event.type === 'tool_result') {
    const entry = game.chat.findLast((e) => e.kind === 'tool' && e.id === event.id)
    if (entry && entry.kind === 'tool') {
      entry.outcome = event.denied ? 'denied' : event.ok ? 'ok' : 'failed'
      entry.error = event.error
    }
  } else if (event.type === 'notice') {
    openText = -1
    // The report of a compact is the one notice with no offer. A context reading can also come from a turn before it.
    if (!event.offer && game.control === 'compact') game.control = null
    game.chat.push({ kind: 'event', text: event.text, offer: event.offer })
  } else {
    openText = -1
    if (event.error) game.chat.push({ kind: 'error', text: `Referee: ${event.error}` })
  }
}

function send(message: ClientMessage): void {
  socket?.send(JSON.stringify(message))
}

export function act(command: Command): void {
  send({ type: 'act', command })
}

// True while the last click of the player sent a move.
let clickMoved = false

/**
 * Runs `action` for a click or a key. The second click of a double click sends no move, and nothing at all after a
 * move, because another button can stand under the pointer by then.
 */
export function press(event: MouseEvent | KeyboardEvent, action: Action): void {
  const moves = action.command.type === 'move'
  if (event.detail > 1 && (moves || clickMoved)) return
  clickMoved = moves
  act(action.command)
}

export function openTable(message: OpenTableMessage): void {
  send({ type: message })
}

export function listCampaigns(): void {
  send({ type: 'list_campaigns' })
}

export function newCampaign(name: string, ruleset: string, modules: string[], premise?: string): void {
  flushPreferences()
  send({ type: 'new_campaign', name, ruleset, modules, premise })
}

export function openCampaign(id: string): void {
  flushPreferences()
  send({ type: 'open_campaign', id })
}

/** Shows the Books screen and asks the server for its rows. */
export function openBooks(): void {
  game.booksOpen = true
  send({ type: 'books' })
}

export function closeBooks(): void {
  game.booksOpen = false
}

/** Asks for one folder of the server's disk; with no path, the folder of the last pick or the home folder. */
export function browse(path?: string): void {
  send({ type: 'browse', path })
}

export function chooseBooks(importer: string, paths: string[]): void {
  send({ type: 'choose_books', importer, paths })
}

export function checkBooks(importer: string): void {
  send({ type: 'check_books', importer })
}

export function importBooks(importer: string): void {
  send({ type: 'import_books', importer })
}

/** Asks the server for a page of the markdown panel; the `page` reply replaces `game.page`, which Back then returns to. */
export function openPage(request: PageRequest): void {
  pageAsked = true
  send({ type: 'open_page', ...request })
}

/** Shows the page before the one on show again, from memory. */
export function pageBack(): void {
  const previous = game.pageBack.pop()
  if (previous) game.page = previous
}

/** Sends free text for the Referee, or with `ooc` an out-of-character message. */
export function say(text: string, ooc = false): void {
  if (text.trim()) send({ type: ooc ? 'say_ooc' : 'say', text: text.trim() })
}

/** Starts a Referee turn, about `cards` (the cards of one chat entry) when given. */
export function askReferee(cards?: MechanicsCard[]): void {
  send(cards ? { type: 'ask', cards } : { type: 'ask' })
}

export function answer(id: string, reply: ProposalAnswer, inputs?: Record<string, string | number>): void {
  send({ type: 'answer', id, answer: reply, inputs })
}

export function answerJudgment(id: string, reply: string): void {
  send({ type: 'answer_judgment', id, answer: reply })
}

export function setJudgmentOwner(category: string, owner: JudgmentOwner): void {
  send({ type: 'set_setting', section: 'judgment', key: category, value: owner })
}

export function setConfirmLevel(procedure: string, level: ConfirmLevel): void {
  send({ type: 'set_setting', section: 'confirm', key: procedure, value: level })
}

export function setRefereeSetting<K extends keyof RefereeSettings>(key: K, value: RefereeSettings[K]): void {
  send({ type: 'set_setting', section: 'referee', key, value })
}

export function control(kind: SessionControl): void {
  game.control = kind
  send({ type: kind })
}

export function setOption(section: string, key: string, value: string): void {
  send({ type: 'set_setting', section, key, value })
}

// The map helpers find no action during a Referee turn, so the map offers no move then.
export function linkActionFor(link: string): Action | undefined {
  if (game.refereeBusy) return undefined
  return game.actions.find((a) => a.command.type === 'move' && a.command.link === link)
}

export function moveActionTo(area: string): Action | undefined {
  if (game.refereeBusy) return undefined
  return game.actions.find((a) => a.command.type === 'move' && a.command.to === area)
}

// The actions of the door on connection `connection`: the step through it and the door actions, none during a Referee turn.
export function doorActions(connection: string): Action[] {
  if (game.refereeBusy) return []
  return game.actions.filter((a) => a.door === connection)
}
