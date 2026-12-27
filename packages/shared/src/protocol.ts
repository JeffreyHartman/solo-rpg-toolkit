/**
 * The WebSocket messages between the harness server and the web app, one union type for each direction:
 * `ServerMessage` and `ClientMessage`. Both ends compile against this file. Each message is one JSON object with
 * a `type`.
 *
 * Messages from the server:
 *
 * - `snapshot` {state, actions, routes, status, settings, fields, creation, procedures, context, campaign,
 *   referee_runs, referee_turn, preferences, rules, records}: sent on connect when a campaign is open, and to every connection
 *   when a campaign is opened. `fields` is the field specs (`Engine.fieldSpecs`), `procedures` the menu of the
 *   player (`Engine.procedureMenu`), `context` the latest `context` message or null, and `campaign` the campaign
 *   screen (`campaignScreen` of `sessions.ts`), which the browser shows before the table. `referee_runs` is false when
 *   the server runs no Referee (`--referee none`). `referee_turn` is true while a
 *   Referee turn runs or waits to run. `preferences` is `TablePreferences.read()`, `rules` maps each key of the rule
 *   index to its citation, and `records` is the vault path of each record that the markdown panel may show
 *   (`Engine.recordPaths`).
 * - `history` {entries}: sent only to the connection that sent `resume_session` or `start_session`: the chat
 *   history of every session (`playerHistory` of `history.ts`). An out-of-character answer is an `events` entry with
 *   an `ooc_note` event whose `answer` is true. The same event with no `answer` is a note in a turn of play.
 * - `library` {campaigns, plugins}: sent on connect when no campaign is open, and in reply to `list_campaigns`.
 *   A campaign that cannot be read has `reason` in place of its plugins, members and session.
 *   `plugins` maps each kind to the installed names. It is `{}` when the server has no campaigns folder.
 * - `events` {events, state, actions, routes, status, creation}: sent to every connection after a command, also one that a
 *   Referee tool ran. `routes` is what a drop of the party token on each area would run (`Engine.routes`), for the
 *   map to show during a drag. `status` is the ruleset's part of the status line (`Engine.statusLine`).
 *   `creation` is the creation form (`Engine.creationForm`), or null when the ruleset has no creation procedure: the inputs of the
 *   procedure, and what the ruleset adds from the state, `roll` (the command that rolls the ability scores, its
 *   methods and the kept scores), `allowed` (the choices of an input that the kept scores allow) and `typed` (the
 *   numbers of a character that the player types in, which the `procedure` command then holds in `typed`, by name).
 * - `player` {text, ooc?}: sent to every connection: the player's free text. `ooc` is true for an out-of-character
 *   message.
 * - `turn` {running, records?}: sent to every connection when the first Referee turn is queued (true) and when the
 *   last queued one ends (false). While it runs, the engine refuses every direct action. The end carries `records`,
 *   as in the snapshot, since the Referee may have written records.
 * - `referee` {event}: sent to every connection: one Referee event. A `text` with `ooc` true is part of an answer to an
 *   out-of-character message, not narration. A `notice` event is a harness note, for example that the saved Referee
 *   conversation could not resume, or what a compact did. When a turn takes the context over the budget, a
 *   `notice` has `offer` {label, message}: "Compact now". A `tool_start` has no input and a `tool_result` has no output:
 *   the server strips both for the player. The notice that a session write-up is still owed goes only to the connection
 *   that sent `start_session`.
 * - `settings` {settings, state}: sent to every connection after a setting changes. A setting can change a derived field
 *   of the character sheet, such as the AC.
 * - `context` {tokens, budget, over, parts}: sent to every connection after each Referee turn, each compact and each
 *   change of the Referee budget: the context reading, the budget, whether the reading passed it (a warning only), and the player copy of what the
 *   Referee got that turn (`playerParts` of `referee/base.ts`).
 * - `session` {session, note, campaign, records}: sent to every connection when the next session starts. `records`
 *   is as in the snapshot. `note` is the clean note that End session wrote, or null. `campaign` is the campaign
 *   screen, which the browser shows next, since play starts there (ADR 0007).
 * - `page` {page}: sent only to the connection that sent `open_page`: what the markdown panel shows, a rule page, a
 *   record page, or a list of records with `source` "matches" or "search". A rule page with no local text has
 *   `folder`, where the plugin's rule text goes in the rules library.
 * - `books` {importers, busy}: the Books screen (`BookShelf.rows`), sent in reply to `books`, and to every
 *   connection when a check or an import starts or ends. `busy` maps an importer id to the step that runs, "check"
 *   or "import". A row of a check or import that failed has `error`.
 * - `book_progress` {importer, step, done, total}: sent to every connection while a check or an import runs, at
 *   most every quarter second, plus its first and last count.
 * - `folder` {path, parent, folders, pdfs, truncated} | {path, error}: sent only to the connection that sent
 *   `browse`: the names of the folders and PDFs in one folder of the server's disk (`listFolder` of `browse.ts`), never
 *   file content.
 * - `error` {message, offer?}: sent only to the connection that caused it. An error of the End session flow that
 *   the Referee's `end_session` tool started goes to every connection. A failed write-up has `offer` {label,
 *   message}: "Close without write-up". An opening turn that leaves the party on no map goes to every connection
 *   with the offer "Try again". A Referee model or effort that the running Referee could not take goes to every
 *   connection.
 *
 * Pending judgment calls reach the browser in `state.judgments.pending`. Pending proposals reach it in
 * `state.proposals.pending`, and the events of a proposal include a `proposal` event.
 *
 * Messages from the browser:
 *
 * - `act` {command}: run one engine command as the player. A Referee turn starts only when its events include a
 *   wake (ADR 0005).
 * - `say` {text}: free text for the Referee. The text and the Referee's narration go into the session's raw log.
 * - `say_ooc` {text}: an out-of-character message for the Referee, for example the player's interpretation of a
 *   meaning roll. The Referee takes a stated interpretation as a fact of the fiction. The raw log marks it "Player (out
 *   of character)".
 * - `ask` {cards?}: "Ask the Referee": start a Referee turn. With `cards`, the mechanics cards of one chat entry (an
 *   attack card and its damage card), the turn input names each card and its result, the raw log records the
 *   question as the player's, and every connection gets it as a `player` message. With no cards the turn has no text.
 * - `answer` {id, answer, inputs?}: answer a proposal: confirm, change (with the changed inputs) or reject. The
 *   answer wakes the Referee.
 * - `answer_judgment` {id, answer}: answer a judgment call card. An answer to a call that the Referee raised wakes
 *   it.
 * - `set_setting` {section, key, value}: change one campaign setting. A `referee` model or effort reaches the
 *   Referee before its next turn.
 * - `set_preferences` {layout?, map_options?, map_snap?, theme?, dice?}: save the table preferences of the open campaign
 *   in `preferences.json`. A key left out keeps its value. The server sends no reply, and the change is not engine
 *   state.
 * - `open_page` {source, key}: ask for a page of the markdown panel. `source` is "rule" (a rule key), "record" (a
 *   wiki link target), or "search" (a part of a record title).
 * - `compact` {}: compact the Referee conversation now. Every connection gets the new `context`, then a `referee` notice
 *   that says how far the context shrank, that it did not, or that no conversation is open. A compact that failed
 *   sends only an `error` with the reason.
 * - `resume_session` {}: open the table on the open session. The reply is `history`. The Referee continues the
 *   session's saved conversation.
 * - `start_session` {}: open the table when no session is open. First each owed write-up runs, oldest first, until
 *   one fails. The reply is `history`, which ends with the "Session N starts" card, then a `referee` notice for each
 *   write-up still owed. The Referee starts a new conversation, and from session 2 on its recap turn runs. While the
 *   party stands on no map in session 1, the opening turn runs in its place, in the conversation of an open
 *   session 1, and the start needs a character when the ruleset has a creation form.
 * - `start_without_recap` {}: the same as `start_session`, with no recap turn.
 * - `opening_turn` {}: "Try again": run the opening turn again, while the party stands on no map in session 1.
 * - `new_session` {}: start the next session and a new Referee conversation.
 * - `end_session` {}: the Referee writes the clean session note and updates records, then the next session starts.
 *   With no note written after a second try, the session stays open and the sender gets an error. The Referee's `end_session` tool
 *   runs the same flow after its turn.
 * - `close_without_writeup` {}: end the open session with no session note. The engine records that it owes a
 *   write-up, and the next session starts.
 * - `list_campaigns` {}: ask for the Main menu: the saved campaigns and the plugins.
 * - `new_campaign` {name, ruleset, modules, premise?}: create a campaign with one ruleset and any number of modules,
 *   and open it. `premise` goes into its campaign note.
 * - `open_campaign` {id}: open a saved campaign.
 * - `books` {}: ask for the Books screen. The reply is `books`.
 * - `browse` {path?}: list one folder for the browse dialog. With no path, the folder of the last pick, else the
 *   home folder. The reply is `folder`.
 * - `choose_books` {importer, paths}: save the pick of an importer (absolute paths of folders or PDFs) in the user
 *   config, then check it in the background. A check never imports.
 * - `check_books` {importer}: check the saved pick again.
 * - `import_books` {importer}: import the books that the latest check found, in the background.
 *
 * The server runs every browser command with the actor `player`, and no message can change it. Referee turns run
 * one at a time in the background. A `say`, `say_ooc` or `ask` during a turn waits for the turn before it, while `act` and the
 * answers are refused until the last turn ends. Referee setting changes, compact, and the session messages wait for
 * the turn too.
 *
 * Each Referee turn but a write-up starts with the digest (`Engine.unseenDigest`) of the events after the Referee
 * cursor. A turn that ends without an error moves the cursor past the digest and the events of its own tool calls.
 * After an error the cursor stays, so the next turn gets the digest again.
 */
import type { Layout } from './layout.ts'

/** The fog of an area. The fog of a map is one of `MAP_FOGS`. */
export const FOGS = ['hidden', 'known', 'explored'] as const
export type Fog = (typeof FOGS)[number]
export const MAP_FOGS = ['hidden', 'known'] as const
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
  /**
   * Where the connection crosses the walls, set by the player view when both areas have shapes. `a` is on the side of
   * area a and `b` on the side of area b; touching areas share one wall.
   */
  gap?: { a: Point; b: Point; touching: boolean }
  /** A connection with a secret door that is not found is not sent. No door is an open gap. */
  door?: PlayerDoor
}

export const DOOR_STATES = ['open', 'closed', 'locked'] as const
export type DoorState = (typeof DOOR_STATES)[number]

/** The door as the player sees it: a locked door shows as closed until the party tries it, and only a found trap is sent. */
export interface PlayerDoor {
  state: DoorState
  trap?: { state: 'found'; text: string }
}

/**
 * A one-way way out of `area` to an area of another map. The player view drops `target` when its map is hidden, and
 * `target.area` when that area is hidden.
 */
export interface Link {
  id: string
  area: string
  label: string
  target?: { map: string; area?: string }
  at?: Point
  /** The seconds of engine time that taking the link passes. */
  time?: number
  /** A link with a secret door that is not found is not sent. */
  door?: PlayerDoor
}

export interface Token {
  id: string
  kind: 'party' | 'monster' | 'npc' | 'body'
  ref: string
  area: string
  x: number | null
  y: number | null
  label?: string
  /** The dead party member of a `body` token. */
  member?: Member
}

export const GRID_TYPES = ['square', 'none'] as const

export interface Grid {
  type: (typeof GRID_TYPES)[number]
  size: number
  distance: number
  units: string
  snap: boolean
}

/** One map of the save format, which `mapstate.ts` of the server describes, as the player view leaves it. */
export interface GameMap {
  name: string
  source: { kind: 'generator' | 'module' | 'referee'; plugin?: string }
  fog: (typeof MAP_FOGS)[number]
  /** The name of the vault record of this map, or null when it has none. */
  record?: string | null
  /** True on a map where the party is safe, and absent on any other. */
  settlement?: true
  facts: Record<string, unknown>
  grid: Grid
  background: { kind: 'none' }
  ground?: string
  areas: Record<string, Area>
  connections: Connection[]
  links: Link[]
  tokens: Token[]
}

/** A party member: its `id`, which no screen shows (ADR 0012), its `name`, and the values of the ruleset's member fields under their keys. */
export interface Member {
  id: string
  name: string
  hp?: { value: number; max: number }
  conditions?: string[]
  /** Coin key to amount, with the coins that the ruleset names. A ruleset with no coins leaves it out. */
  coins?: Record<string, number>
  [key: string]: unknown
}

/** One item record of `state.items` (ADR 0011), which `items.ts` of the server describes. No screen shows its `id`. */
export interface Item {
  id: string
  name: string
  quantity: number
  /** A member id, or `party`. */
  carrier: string
  kind: string
  data: Record<string, unknown>
}

/** `state.party`: the members, and the party coins that the engine owns. */
export interface Party {
  members: Member[]
  /** Coin key to amount, with the coins that the ruleset names. */
  coins?: Record<string, number>
  [key: string]: unknown
}

export const FIELD_TYPES = ['string', 'text', 'integer', 'boolean', 'choice', 'group', 'track', 'list'] as const
export type FieldType = (typeof FIELD_TYPES)[number]
/** Who may edit a field: `free` is logged with no card, `correction` gives a "Player edit" card, and nobody edits a `derived` field. */
export const EDIT_KINDS = ['free', 'correction', 'derived'] as const
export type EditKind = (typeof EDIT_KINDS)[number]

/** One field of a sheet, with only the keys of its type. `fields.ts` of the server describes the types. */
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
  /** Set on a group whose sheet draws each part on its own row. */
  stacked?: boolean
  min?: number
  max_derived?: boolean
  /** A list's sub-field that names a row; two rows cannot share it. The engine's `items` list keys a row by its item id, which is no sub-field. */
  row_key?: string
  /** A list's sub-fields, in column order, each with the edit kind of the list. */
  fields?: FieldSpec[]
  roll?: FieldRoll
  /** The value of an integer sub-field in a new list row. */
  default?: number
  /** Set on an integer field of an item kind that the sheet shows another way while a campaign option is on. */
  mirrored?: MirroredField
}

/** While the campaign option `section.key` is on, the sheet shows `sum` less the value of the field, under `label`. */
export interface MirroredField {
  section: string
  key: string
  label: string
  sum: number
}

/** A field's roll button: the procedure, the input that gets the member's id, and on a group the input that gets the part key. */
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

/** The field specs of the campaign's plugins. */
export interface FieldSpecs {
  member: FieldSpec[]
  party: FieldSpec[]
  campaign: FieldSpec[]
  /** The ruleset's columns of a combat row, as list sub-fields. */
  combat: FieldSpec[]
  /** The ruleset's item kinds, in the order the sheet offers them, or the one engine kind `item`. */
  item_kinds: ItemKind[]
}

/** One item kind of the ruleset. */
export interface ItemKind {
  key: string
  label: string
  /** The fields of the `data` of an item of this kind, as list sub-fields with the edit kind of the items section. */
  fields: FieldSpec[]
}

/** The spec of one input of a procedure, as the plugin writes it. An input with no `default` is required. */
export interface InputSpec {
  /** A `member` input takes a member id. */
  type: 'string' | 'text' | 'integer' | 'member'
  label: string
  choices?: (string | number)[]
  /** The label of each choice, by choice, where it differs from the choice itself. */
  labels?: Record<string, string>
  default?: string | number
}

/** One input of a procedure form. */
export interface FormInput extends InputSpec {
  name: string
  required: boolean
}

/** A procedure that the player can start, with its inputs in order. */
export interface MenuProcedure {
  name: string
  label: string
  /** True when it rolls against a target number; plugin data may give it, or the player types it. */
  target: boolean
  inputs: FormInput[]
}

/** The roll of the ability scores that comes before the inputs of a creation form. The player sends `{type: command, method}`. */
export interface ScoreRoll {
  command: string
  methods: { id: string; label: string }[]
  /** The scores of the last roll, which the creation procedure uses, or null before one. A score with no modifier has none. */
  kept: { method: string; scores: { label: string; score: number; modifier?: number }[] } | null
}

/** The ruleset's creation procedure and its inputs in order. */
export interface CreationForm {
  procedure: string
  label: string
  inputs: FormInput[]
  /** Set when the ruleset rolls the scores first. The inputs then wait for `kept`. */
  roll?: ScoreRoll
  /** The choices that are allowed now, by input name. An input that is not here allows all its choices. */
  allowed?: Record<string, string[]>
  /** Set when the player can type a character in, in place of the roll. Every input then allows all its choices. */
  typed?: { name: string; label: string }[]
}

export interface CampaignSummary {
  id: string
  name: string
  plugins: string[]
  members: string[]
  session: number
}

/** A saved campaign that does not open. `reason` is the error that names the damaged file. */
export interface UnreadableCampaign {
  id: string
  name: string
  reason: string
}

export type OpenTableMessage = 'resume_session' | 'start_session' | 'start_without_recap'

/** The card that starts a session (`Engine.sessionCard`): where the party stands, and the state of each member. */
export interface SessionCard {
  session: number
  map: string | null
  area: string | null
  members: { name: string; hp: { value: number; max: number } | null; conditions: string[] }[]
}

/** The campaign screen, which `campaignScreen` of `sessions.ts` builds. */
export interface CampaignScreen {
  name: string
  session: number
  open: boolean
  offers: { label: string; message: OpenTableMessage }[]
  sessions: { number: number; note: string | null; open: boolean }[]
}

/** An entry of the chat, which `history.ts` of the server describes. */
export type ChatRecord =
  | { type: 'player'; text: string; ooc?: true }
  | { type: 'narration'; text: string }
  | { type: 'events'; events: EngineEvent[] }

export type HistoryEntry = ChatRecord & { session: number }

export type PluginsByKind = Record<'ruleset' | 'module', string[]>

/** One entry of `state.light`, which `light.ts` of the server describes. */
export interface LightSource {
  id: string
  source: string
  /** The member id of the bearer. */
  bearer: string
  /** The time left and the burn time, in seconds. */
  remaining: Track
}

/** A time unit of the ruleset: its key (`turn`), its label (`dungeon turn`) and plural, and its length in seconds. */
export interface TimeUnit {
  key: string
  label: string
  plural: string
  seconds: number
}

/** The ruleset's part of the status line, from `Engine.statusLine`. */
export interface StatusLine {
  clock: string | null
  /** The light sources the ruleset gives a burn time for, in the order the light editor offers them. */
  light_sources: string[]
  /** The time unit the light editor shows the time left in, or null with no light sources. */
  light_unit: { label: string; plural: string; seconds: number } | null
  /** The engine time in seconds since the campaign started. */
  time: number
  /** The ruleset's time units, which the time editor offers. Empty when the ruleset declares none. */
  time_units: TimeUnit[]
}

/** The target number of a roll. `source` names where it came from, and `editable` says whether the player may change it. */
export interface Target {
  value: number
  source: string
  editable?: boolean
}

/** What an outcome means for the party. */
export const TONES = ['good', 'mixed', 'bad'] as const
export type Tone = (typeof TONES)[number]

// One outcome's totals on this roll; a missing end is open.
export interface OutcomeRange {
  outcome: string
  label: string
  min?: number
  max?: number
}

/** The rule that a card cites. `pages` is null for a procedure that the toolkit builds. */
export interface Citation {
  rule: string
  book: string
  section: string
  pages: string | null
}

/** A page of the markdown panel for one rule (`rulePage` of `rulebook.ts`). With no local text, `text` is null and `message` says so. */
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

/** A vault record in the markdown panel (`recordPage` of `records.ts`): `path` is its vault path without `.md`, and `text` has no front matter. */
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

/** What the markdown panel can show, by `source`. */
export type Page = RulePage | RecordPage | RecordList

export type PageRequest = { source: 'rule' | 'record' | 'search'; key: string }

/** A mechanics event after the checks of the engine, as `outcomes.ts` and `rules.ts` of the server describe it. */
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
  /** The whole row of the table that the card rolled on, when `text` only names the row. */
  table_text?: string
  target?: { value?: number; compare?: string; source?: string }
  flags?: string[]
  ranges?: OutcomeRange[]
  reason?: string
  /** On an attack card: who attacks and who is attacked. */
  attacker?: string
  defender?: string
  /** On a damage card: the chat shows it inside the attack card just before it. */
  joins?: boolean
}

/** A pending proposal card in `state.proposals.pending`. `target` is null for a procedure with no target number. */
export interface Proposal {
  id: string
  procedure: string
  label: string
  inputs: Record<string, string | number>
  /** The type of each input, by input name. */
  input_types: Record<string, InputSpec['type']>
  target: Target | null
  reason: string
}

export interface JudgmentCall {
  id: string
  category: string
  question: string
  /** Null when no Referee runs to suggest an answer. */
  suggestion: string | null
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

/** The fight in `state.combat`, which `combat.ts` of the server describes. */
export interface Combat {
  map: string | null
  round: number
  phase_label: string
  rows: CombatRow[]
  /** The data of each plugin, by plugin name. */
  plugins: Record<string, Record<string, unknown>>
}

/** The difficulty steps of a check request, easiest first (ADR 0018). A ruleset changes each step to its own terms. */
export const CHECK_STEPS = ['easy', 'normal', 'hard', 'very_hard', 'extreme'] as const
export type CheckStep = (typeof CHECK_STEPS)[number]

/** A check that a module asks the ruleset for: the member who rolls, how hard it is, why, and the procedure that asks. */
export interface CheckRequest {
  member: string
  step: CheckStep
  reason: string
  source: string
}

/** The outcome of a check request, which `check_resolved` carries. */
export const CHECK_OUTCOMES = ['success', 'failure'] as const
export type CheckOutcome = (typeof CHECK_OUTCOMES)[number]

/** A check request that no plugin answers. The engine keeps it, with its id, until the Referee resolves it. */
export interface KeptCheck extends CheckRequest {
  id: string
}

export interface EngineState {
  session: number
  version: number
  party: Party
  /** Every item, each on its carrier. A campaign that never had one leaves it out. */
  items?: Item[]
  maps: Record<string, GameMap>
  active_map: string | null
  light?: LightSource[]
  combat?: Combat | null
  proposals?: { pending: Proposal[] }
  judgments?: { pending: JudgmentCall[] }
  check_requests?: KeptCheck[]
}

/** Whether a procedure that the Referee starts runs at once, or waits for the player as a proposal. */
export const CONFIRM_LEVELS = ['auto', 'confirm'] as const
export type ConfirmLevel = (typeof CONFIRM_LEVELS)[number]

export interface ConfirmRow {
  procedure: string
  label: string
  default: ConfirmLevel
  level: ConfirmLevel
}

export const REFEREE_MODELS = ['sonnet', 'opus', 'haiku'] as const
export const REFEREE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

export interface RefereeSettings {
  model: (typeof REFEREE_MODELS)[number]
  effort: (typeof REFEREE_EFFORTS)[number]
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

/** Who answers the judgment calls of a category: the player, or the Referee, whose reason goes into the log. */
export const JUDGMENT_OWNERS = ['ask', 'referee'] as const
export type JudgmentOwner = (typeof JUDGMENT_OWNERS)[number]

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

/** One thing the Referee got in its latest turn. */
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
  /** The id of the link whose door this action uses: a step through it, or a door action. */
  link?: string
  /** The menu of the action bar that holds this action beside the others with the same `label`, and its `entry` there. */
  group?: { label: string; entry: string }
}

export interface EngineEvent {
  type: string
  text?: string
  [field: string]: unknown
}

/** An event of a Referee turn as the browser gets it. Text before a `tool_start` in a turn is a status line, not narration. */
export type RefereeEvent =
  | { type: 'text'; text: string; ooc?: true }
  | { type: 'tool_start'; id: string; tool: string; label: string }
  | {
      type: 'tool_result'
      id: string
      tool: string
      ok: boolean
      denied: boolean
      error?: string
      events: EngineEvent[]
    }
  | { type: 'notice'; text: string; offer?: ChatOffer }
  | { type: 'done'; error?: string }

/** The table preferences of a campaign, as the server saves them. A value never saved is null, or `{}` for the options. */
export interface Preferences {
  layout: Layout | null
  map_options: Record<string, boolean>
  map_snap: Record<string, boolean>
  theme: string | null
  /** The color set of the 3D dice, or "off". */
  dice: string | null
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
      referee_runs: boolean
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
      creation: CreationForm | null
    }
  | { type: 'library'; campaigns: (CampaignSummary | UnreadableCampaign)[]; plugins: PluginsByKind }
  | { type: 'player'; text: string; ooc?: true }
  // While a Referee turn runs or waits to run, the server refuses every direct action.
  // The end of the last turn carries `records`, since the Referee may have written some.
  | { type: 'turn'; running: boolean; records?: string[] }
  | { type: 'referee'; event: RefereeEvent }
  | { type: 'settings'; settings: CampaignSettings; state: EngineState }
  | ContextReading
  // The browser shows `campaign`, the campaign screen, next: the next session starts there.
  | { type: 'session'; session: number; note: string | null; campaign: CampaignScreen; records: string[] }
  // A failed End session write-up offers "Close without write-up"; an opening turn that places no party offers "Try again".
  | { type: 'error'; message: string; offer?: ChatOffer }
  | { type: 'books'; importers: BookRow[]; busy: Record<string, BookStep> }
  | ({ type: 'book_progress' } & BookProgress)
  // The reply to browse, sent only to the connection that asked: names only, never file content.
  | ({ type: 'folder' } & FolderListing)

/**
 * How many of the books of an importer are imported, and the local date `YYYY-MM-DD` of the newest import, or null.
 * `books` names the imported books, for an importer that can tell them apart.
 */
export interface BookStatus {
  have: number
  total: number
  date: string | null
  books?: string[]
}

/** One PDF that an importer recognised, with the name of the book it is. */
export interface FoundBook {
  book: string
  pdf: string
}

/**
 * A check of a pick: the books it found, the PDFs that are none of them, the books the importer refuses, and the books
 * it skips because no release supports them yet.
 */
export interface BookCheck {
  found: FoundBook[]
  unrecognised: string[]
  refused: string[]
  skipped: string[]
}

/** The report of an import: its local date `YYYY-MM-DD`, its lines, and whether every book went in. */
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

/** The one button of a chat line, and the message that it sends. */
export interface ChatOffer {
  label: string
  message: 'close_without_writeup' | 'opening_turn' | 'compact'
}

export const PROPOSAL_ANSWERS = ['confirm', 'change', 'reject'] as const
export type ProposalAnswer = (typeof PROPOSAL_ANSWERS)[number]

export type ClientMessage =
  | { type: 'act'; command: Command }
  | { type: 'say'; text: string }
  | { type: 'say_ooc'; text: string }
  | { type: 'ask'; cards?: MechanicsCard[] }
  | { type: 'answer'; id: string; answer: ProposalAnswer; inputs?: Record<string, string | number> }
  | { type: 'answer_judgment'; id: string; answer: string }
  | { type: 'set_setting'; section: string; key: string; value: unknown }
  | { type: 'set_preferences'; layout?: Layout; map_options?: Record<string, boolean>; map_snap?: Record<string, boolean>; theme?: string; dice?: string }
  | { type: 'resume_session' }
  | { type: 'start_session' }
  | { type: 'start_without_recap' }
  | { type: 'compact' }
  | { type: 'new_session' }
  | { type: 'end_session' }
  | { type: 'close_without_writeup' }
  | { type: 'opening_turn' }
  | { type: 'list_campaigns' }
  | { type: 'new_campaign'; name: string; ruleset: string; modules: string[]; premise?: string }
  | { type: 'open_campaign'; id: string }
  | ({ type: 'open_page' } & PageRequest)
  | { type: 'books' }
  | { type: 'browse'; path?: string }
  | { type: 'choose_books'; importer: string; paths: string[] }
  | { type: 'check_books'; importer: string }
  | { type: 'import_books'; importer: string }
