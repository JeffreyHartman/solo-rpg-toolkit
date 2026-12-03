// Mirrors the messages in src/solo_roll/harness/server.py.
import type { Layout } from './layout.svelte'

export type Fog = 'hidden' | 'known' | 'explored'
export type Point = [number, number]
export type ShapePart = { rect: [number, number, number, number] } | { poly: Point[] }

export interface Area {
  name: string
  fog: Fog
  shape?: ShapePart[]
  terrain?: string
  features?: { label: string; at: Point; kind?: string }[]
  description?: string
}

export interface Connection {
  id: string
  a: string
  b: string
  label?: string
  /** Where the connection crosses the walls, set by the player view when both areas have shapes.
   * `a` is on the side of area a and `b` on the side of area b; touching areas share one wall. */
  gap?: { a: Point; b: Point; touching: boolean }
  /** A connection with a secret door that is not found is not sent. No door is an open gap. */
  door?: PlayerDoor
}

export type DoorState = 'open' | 'closed' | 'locked'

/** The door as the player sees it: a locked door shows as closed until the party tries it, and only a found trap is sent. */
export interface PlayerDoor {
  state: DoorState
  trap?: { state: 'found'; text: string }
}

// A one-way way out of `area` to an area of another map. The player view drops `target` when its map is hidden,
// and `target.area` when that area is hidden.
export interface Link {
  id: string
  area: string
  label: string
  target?: { map: string; area?: string }
  at?: Point
  /** A link with a secret door that is not found is not sent. */
  door?: PlayerDoor
}


export interface Token {
  id: string
  kind: 'party' | 'monster' | 'npc'
  ref: string
  area: string
  x: number | null
  y: number | null
  label?: string
}

// One map of the save format (src/solo_roll/harness/mapstate.py), as the player view leaves it.
export interface GameMap {
  name: string
  source: { kind: 'generator' | 'module' | 'referee'; plugin?: string }
  fog: 'hidden' | 'known'
  /** The name of the vault record of this map, or null when it has none. */
  record?: string | null
  facts: Record<string, unknown>
  grid: { type: 'square' | 'none'; size: number; distance: number; units: string; snap: boolean }
  background: { kind: 'none' }
  ground?: string
  areas: Record<string, Area>
  connections: Connection[]
  links: Link[]
  tokens: Token[]
}

/** A party member: its `name`, and the values of the ruleset's member fields under their keys. */
export interface Member {
  name: string
  [key: string]: unknown
}

/** One row of the party gear. */
export interface GearRow {
  name: string
  quantity: number
}

/** `state.party`: the members, and the party gear and coins that the engine owns. */
export interface Party {
  members: Member[]
  gear?: GearRow[]
  /** Coin key to amount, with the coins that the ruleset names. */
  coins?: Record<string, number>
  [key: string]: unknown
}

export type FieldType = 'string' | 'text' | 'integer' | 'boolean' | 'choice' | 'group' | 'track' | 'list'
export type EditKind = 'free' | 'correction' | 'derived'

/** Mirrors src/solo_roll/harness/fields.py `FieldSpec.as_json`. */
export interface FieldSpec {
  key: string
  type: FieldType
  label: string
  edit: EditKind
  card: boolean
  /** The plugin that keeps a campaign field under its own name in the state. */
  plugin?: string
  choices?: string[]
  parts?: { key: string; label: string }[]
  min?: number
  max_derived?: boolean
  /** A list's sub-field that names a row; two rows cannot share it. */
  row_key?: string
  /** A list's sub-fields, in column order, each with the edit kind of the list. */
  fields?: FieldSpec[]
  roll?: FieldRoll
  /** The value of an integer sub-field in a new list row. */
  default?: number
}

/** A field's roll button: the procedure, the input that gets the member's name, and on a group the input that gets the part key. */
export interface FieldRoll {
  procedure: string
  member?: string
  part?: string
}

/** A track's value in the state. Its spec gives the minimum. */
export interface Track {
  value: number
  max: number
}

/** Mirrors `Engine.field_specs`. */
export interface FieldSpecs {
  member: FieldSpec[]
  party: FieldSpec[]
  campaign: FieldSpec[]
  /** The ruleset's columns of a combat row, as list sub-fields. */
  combat: FieldSpec[]
}

/** One input of a procedure form. Mirrors `_input_rows` in engine.py. */
export interface CreationInput {
  name: string
  type: 'string' | 'text' | 'integer'
  label: string
  required: boolean
  choices?: (string | number)[]
  default?: string | number
}

/** A procedure that the player can start, with its inputs in order. Mirrors `Engine.procedure_menu`. */
export interface MenuProcedure {
  name: string
  label: string
  /** True when it rolls against a target number; plugin data may give it, or the player types it. */
  target: boolean
  inputs: CreationInput[]
}

/** The ruleset's creation procedure and its inputs in order. Mirrors `Engine.creation_form`. */
export interface CreationForm {
  procedure: string
  label: string
  inputs: CreationInput[]
}

export interface CampaignSummary {
  id: string
  name: string
  plugins: string[]
  members: string[]
  session: number
}

export type OpenTableMessage = 'resume_session' | 'start_session' | 'start_without_recap'

// Mirrors `Engine.session_card` in src/solo_roll/harness/engine.py.
export interface SessionCard {
  session: number
  map: string | null
  area: string | null
  members: { name: string; hp: { value: number; max: number } | null; conditions: string[] }[]
}

// Mirrors src/solo_roll/harness/sessions.py `campaign_screen`.
export interface CampaignScreen {
  name: string
  session: number
  open: boolean
  offers: { label: string; message: OpenTableMessage }[]
  sessions: { number: number; note: string | null; open: boolean }[]
}

// Mirrors src/solo_roll/harness/history.py.
export type HistoryEntry = { session: number } & (
  | { type: 'player' | 'narration'; text: string }
  | { type: 'events'; events: EngineEvent[] }
)

export type PluginsByKind = Record<'ruleset' | 'generator' | 'module', string[]>

// One entry of the engine light list; mirrors src/solo_roll/harness/light.py.
export interface LightSource {
  id: string
  source: string
  bearer: string | null
  remaining: Track
}

/** The ruleset's part of the status line. Mirrors `Engine.status_line`. */
export interface StatusLine {
  clock: string | null
  /** The light sources the ruleset gives a burn time for, in the order the light editor offers them. */
  light_sources: string[]
}

export interface Target {
  value: number
  source: string
  editable?: boolean
}

export type Tone = 'good' | 'mixed' | 'bad'

// One outcome's totals on this roll; a missing end is open.
export interface OutcomeRange {
  outcome: string
  label: string
  min?: number
  max?: number
}

// The rule a card cites (src/solo_roll/harness/rules.py). `pages` is null for a procedure that the toolkit builds.
export interface Citation {
  rule: string
  book: string
  section: string
  pages: string | null
}

// A page of the markdown panel for one rule (`rulebook.rule_page`). With no local text, `text` is null and `message` says so.
export interface RulePage {
  source: 'rule'
  key: string
  book: string
  section: string
  pages: string | null
  text: string | null
  message?: string
  /** Where the plugin's rule text goes in the rules library; set with `message` for a book rule. */
  folder?: string
  /** The book rules that a toolkit procedure uses. */
  uses: Citation[]
}

/** A vault record in the markdown panel (`records.record_page`): `path` is its vault path without `.md`, and `text` has no front matter. */
export interface RecordPage {
  source: 'record'
  /** The wiki link target that was asked for. */
  key: string
  name: string
  path: string
  text: string
}

export interface RecordMatch {
  name: string
  path: string
}

/** The records a bare name matches (`matches`), or the records whose title holds the query `key` (`search`). */
export interface RecordList {
  source: 'matches' | 'search'
  key: string
  matches: RecordMatch[]
}

/** What the markdown panel can show, by `source`. Mirrors `PAGE_SOURCES` in server.py. */
export type Page = RulePage | RecordPage | RecordList

export type PageRequest = { source: 'rule' | 'record' | 'search'; key: string }

// A mechanics event as src/solo_roll/harness/outcomes.py and rules.py describe it, after the engine's checks.
export interface MechanicsCard {
  procedure: string
  outcome: string
  outcome_label: string
  tone: Tone
  dice: string
  rolls: number[]
  total: number | null
  cite: Citation
  detail?: string
  text: string
  target?: { value?: number; compare?: string; source?: string }
  flags?: string[]
  ranges?: OutcomeRange[]
  reason?: string
  /** On an attack card: who attacks and who is attacked. */
  attacker?: string
  defender?: string
}

export interface InputSpec {
  type: 'string' | 'integer'
  label: string
  choices?: string[]
  default?: string | number
}

export interface Proposal {
  id: string
  procedure: string
  label: string
  inputs: Record<string, string | number>
  target: Target | null
  reason: string
}

export interface JudgmentCall {
  id: string
  category: string
  question: string
  suggestion: string
  reason: string
  options: string[]
}

/** One foe of a fight: the engine's frame columns, and the ruleset's columns under their keys. */
export interface CombatRow {
  id: string
  name: string
  /** The id of the group token on the map. */
  token: string | null
  out: boolean
  [column: string]: unknown
}

/** Mirrors the combat frame in src/solo_roll/harness/combat.py. */
export interface Combat {
  map: string
  round: number
  phase_label: string
  rows: CombatRow[]
}

export interface EngineState {
  session: number
  version: number
  party: Party
  maps: Record<string, GameMap>
  active_map: string | null
  light?: LightSource[]
  combat?: Combat | null
  proposals?: { pending: Proposal[] }
  judgments?: { pending: JudgmentCall[] }
}

export type ConfirmLevel = 'auto' | 'confirm'

export interface ConfirmRow {
  procedure: string
  label: string
  default: ConfirmLevel
  level: ConfirmLevel
}

export const MODELS = ['sonnet', 'opus', 'haiku'] as const
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

export interface RefereeSettings {
  model: (typeof MODELS)[number]
  effort: (typeof EFFORTS)[number]
  budget: number
}

export interface OptionRow {
  section: string
  key: string
  label: string
  choices: string[]
  default: string
  value: string
}

export type JudgmentOwner = 'ask' | 'referee'

export interface JudgmentRow {
  category: string
  label: string
  owner: JudgmentOwner
}

export interface CampaignSettings {
  confirm: ConfirmRow[]
  options?: OptionRow[]
  judgment: JudgmentRow[]
  referee: RefereeSettings
}

// One thing the Referee got in its latest turn, from Referee.turn_context.
export interface ContextPart {
  label: string
  chars: number
  text: string
}

export interface ContextReading {
  type: 'context'
  tokens: number | null
  budget: number
  over: boolean
  parts: ContextPart[]
}

export interface Command {
  type: string
  [field: string]: unknown
}

/** What a drop of the party token on one area would run: its areas from the party area and its connections, or the engine's refusal. */
export type Route = { areas: string[]; connections: string[] } | { refused: string }

export interface Action {
  id: string
  label: string
  command: Command
  /** The id of the connection whose door this action uses: a step through it, or a door action. */
  door?: string
}

export interface EngineEvent {
  type: string
  text?: string
  [field: string]: unknown
}

// Mirrors src/solo_roll/harness/referee/events.py. Text before a tool_start in a
// turn is a status line, not narration.
export type RefereeEvent =
  | { type: 'text'; text: string }
  | { type: 'tool_start'; id: string; tool: string; label: string }
  | {
      type: 'tool_result'
      id: string
      tool: string
      ok: boolean
      denied: boolean
      output?: unknown
      error?: string
      events: EngineEvent[]
    }
  | { type: 'notice'; text: string }
  | { type: 'done'; error?: string }

/** The table preferences of a campaign, as the server saves them. A value never saved is null, or `{}` for the options. */
export interface Preferences {
  layout: Layout | null
  map_options: Record<string, boolean>
  map_snap: Record<string, boolean>
  theme: string | null
}

export type ServerMessage =
  | {
      type: 'snapshot'
      state: EngineState
      actions: Action[]
      routes: Record<string, Route>
      status: StatusLine
      settings: CampaignSettings
      fields: FieldSpecs
      creation: CreationForm | null
      procedures: MenuProcedure[]
      context: ContextReading | null
      campaign: CampaignScreen
      referee_turn: boolean
      preferences: Preferences
      /** The citation of each rule in the rule index, by key. */
      rules: Record<string, Citation>
      /** The vault path, without `.md`, of each record the markdown panel may show. */
      records: string[]
    }
  | { type: 'history'; entries: HistoryEntry[] }
  // The reply to open_page, sent only to the connection that asked.
  | { type: 'page'; page: Page }
  | {
      type: 'events'
      events: EngineEvent[]
      state: EngineState
      actions: Action[]
      routes: Record<string, Route>
      status: StatusLine
    }
  | { type: 'library'; campaigns: CampaignSummary[]; plugins: PluginsByKind }
  | { type: 'player'; text: string }
  // While a Referee turn runs or waits to run, the server refuses every direct action.
  // The end of the last turn carries `records`, since the Referee may have written some.
  | { type: 'turn'; running: boolean; records?: string[] }
  | { type: 'referee'; event: RefereeEvent }
  | { type: 'settings'; settings: CampaignSettings }
  | ContextReading
  // The browser shows `campaign`, the campaign screen, next: the next session starts there.
  | { type: 'session'; session: number; note: string | null; campaign: CampaignScreen; records: string[] }
  // A failed End session write-up offers "Close without write-up"; an opening turn that places no party offers "Try again".
  | { type: 'error'; message: string; offer?: ErrorOffer }
  | { type: 'books'; importers: BookRow[]; busy: Record<string, BookStep> }
  | ({ type: 'book_progress' } & BookProgress)
  // The reply to browse, sent only to the connection that asked: names only, never file content.
  | ({ type: 'folder' } & FolderListing)

/** What is imported of one importer's books, and the date of the newest import. */
export interface BookStatus {
  have: number
  total: number
  date: string | null
}

/** A check of a pick: the books it found, the PDFs that are none of them, and the books the importer refuses. */
export interface BookCheck {
  found: { book: string; pdf: string }[]
  unrecognised: string[]
  refused: string[]
}

export interface BookReport {
  date: string
  lines: string[]
  ok: boolean
}

/** One row of the Books screen (`BookShelf.rows`). `missing` lists the paths of the pick that are not there. */
export interface BookRow {
  id: string
  title: string
  status: BookStatus
  pick: string[] | null
  missing: string[]
  check: BookCheck | null
  report: BookReport | null
  error?: string
}

export type BookStep = 'check' | 'import'

export interface BookProgress {
  importer: string
  step: BookStep
  done: number
  total: number
}

/** One folder of the server's disk for the browse dialog, or the reason it cannot be listed. */
export type FolderListing =
  | { path: string; parent: string | null; folders: string[]; pdfs: string[]; truncated: boolean; error?: undefined }
  | { path: string; error: string }

export interface ErrorOffer {
  label: string
  message: 'close_without_writeup' | 'opening_turn'
}

export type ProposalAnswer = 'confirm' | 'change' | 'reject'

export type ClientMessage =
  | { type: 'act'; command: Command }
  | { type: 'say'; text: string }
  | { type: 'ask' }
  | { type: 'answer'; id: string; answer: ProposalAnswer; inputs?: Record<string, string | number> }
  | { type: 'answer_judgment'; id: string; answer: string }
  | { type: 'set_setting'; section: string; key: string; value: unknown }
  | { type: 'set_preferences'; layout?: Layout; map_options?: Record<string, boolean>; map_snap?: Record<string, boolean>; theme?: string }
  | { type: 'resume_session' }
  | { type: 'start_session' }
  | { type: 'start_without_recap' }
  | { type: 'compact' }
  | { type: 'new_session' }
  | { type: 'end_session' }
  | { type: 'close_without_writeup' }
  | { type: 'opening_turn' }
  | { type: 'list_campaigns' }
  | { type: 'new_campaign'; name: string; ruleset: string; generators: string[]; module?: string; premise?: string }
  | { type: 'open_campaign'; id: string }
  | ({ type: 'open_page' } & PageRequest)
  | { type: 'books' }
  | { type: 'browse'; path?: string }
  | { type: 'choose_books'; importer: string; paths: string[] }
  | { type: 'check_books'; importer: string }
  | { type: 'import_books'; importer: string }
