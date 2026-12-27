/**
 * The engine, ported from `engine.py`: the only owner of the state (ADR 0001), with `act` as the one entry point for
 * every change. Each built-in command is in a command family module under `commands/`, and the plugins of the
 * campaign add their commands through the registry.
 */
import type {
  Action, CampaignSettings as SettingsRows, Citation, CreationForm, EngineState, FieldSpecs, MenuProcedure, RecordList, RecordPage,
  RefereeSettings, Route, RulePage,
  SessionCard as SessionCardFields, StatusLine,
} from '@solo-rpg/shared/protocol'
import { existsSync } from 'node:fs'
import { CampaignPaths, loadJson, loadState, writeJson } from './campaign.ts'
import * as combatFrame from './combat.ts'
import { bodyCommands, takeGearActions } from './commands/bodies.ts'
import { CHECK_REQUESTED, checkCommands, keepUnanswered, RESOLVE_CHECK } from './commands/checks.ts'
import type { CommandFamily } from './commands/command.ts'
import { checkPartyActs, deathTriggers, fallen, PARTY_COMMANDS } from './death.ts'
import { DoorRules, doorCommands, type DoorProcedure as BoundDoorProcedure } from './commands/doors.ts'
import { dropCommands } from './commands/drop.ts'
import { EDIT_OUTCOMES, editCommands } from './commands/edits.ts'
import { fieldEditCommands, renames, SET_FIELD_OUTCOMES } from './commands/fieldedits.ts'
import { giveCommands } from './commands/give.ts'
import { judgmentCommands } from './commands/judgments.ts'
import { lightCommands } from './commands/light.ts'
import { mapEditCommands } from './commands/mapedits.ts'
import { mapMakeCommands, PLACE_OUTCOMES } from './commands/mapmake.ts'
import { moveActions, moveCommands } from './commands/moves.ts'
import { confirmLevel, judgmentOwner, procedureCommands, raiseAnswerJudgment } from './commands/procedures.ts'
import { proposalCommands } from './commands/proposals.ts'
import { timeCommands } from './commands/time.ts'
import { tokenCommands } from './commands/tokens.ts'
import { digests, type Digest } from './digest.ts'
import { ActorError, PluginError, RefereeTurnError, SessionError, SettingError, UnknownCommandError } from './errors.ts'
import { CHECK_OUTCOME_CARDS, ONE_RESPONDER } from './events.ts'
import type { FieldSpec } from './fields.ts'
import { makeProcedureRows } from './generators.ts'
import { applyGearFound, GEAR_FOUND, memberFieldSpecs, partyFieldSpecs, startCoins } from './gear.ts'
import { readHistory, recordHistory } from './history.ts'
import { JUDGMENT_OWNERS, OWNER_LABELS, emptyJudgments } from './judgment.ts'
import { engineTriggers, startingLight } from './light.ts'
import { activeMap, area, hasMap, partyArea, stocker } from './mapstate.ts'
import { checkCards } from './outcomes.ts'
import { playerState as playerCopy, viewed } from './playerview.ts'
import { emptyProposals } from './proposals.ts'
import { isWholeNumber, checkHashable, pyCopy, pyDict, pyEquals, pyGet, pyRepr, pyStr, pyStrip, truthy, type PyDict, type PyValue } from './python.ts'
import { recordPage, recordPaths, recordSearch } from './records.ts'
import { rulePage } from './rulebook.ts'
import {
  buildRegistry, CommandContext, CONFIRM_LEVELS, type CommandTool, type DoorProcedure, type PluginFactory, type Procedure, type Registry, type Trigger,
} from './registry.ts'
import type { DiceSource } from './rng.ts'
import { routes } from './routes.ts'
import { TIME_PASSED, timeOf, type TimeUnit } from './time.ts'
import { citeCards, TOOLKIT_RULES } from './rules.ts'
import { CampaignSettings, REFEREE_DEFAULTS, REFEREE_EFFORTS, REFEREE_MODELS } from './settings.ts'
import { ACTORS, PLAYER, REFEREE, wake, type Actor, type Event, type State } from './state.ts'
import { appendRawText, logEvents, renameCharacterNote, writeCharacterNotes, writeStateNote } from './vault.ts'

export const SESSION_STARTED = 'session_started'

/** The state key of the Referee cursor: the number of chat history entries that the Referee has seen. */
export const REFEREE_CURSOR = 'referee_cursor'

export const OWED_WRITEUPS = 'owed_writeups'

/** The engine commands that only one actor can send. */
export const ACTOR_COMMANDS: Record<string, Actor> = {
  propose: REFEREE,
  judgment: REFEREE,
  make_map: REFEREE,
  place_party: REFEREE,
  token: REFEREE,
  set_map: REFEREE,
  pass_time: REFEREE,
  [RESOLVE_CHECK]: REFEREE,
  drop: PLAYER,
  answer_proposal: PLAYER,
  answer_judgment: PLAYER,
  light: PLAYER,
  give: PLAYER,
  leave_behind: PLAYER,
  take_gear: PLAYER,
}

/** The built-in commands by type. A new command family adds its module's `CommandFamily` here. */
const ENGINE_COMMANDS: CommandFamily = {
  ...procedureCommands, ...proposalCommands, ...judgmentCommands, ...dropCommands,
  ...moveCommands, ...doorCommands, ...editCommands, ...fieldEditCommands, ...lightCommands, ...giveCommands, ...tokenCommands, ...mapMakeCommands, ...mapEditCommands,
  ...timeCommands, ...checkCommands, ...bodyCommands,
}

/**
 * The commands whose handler runs the triggers of its events itself. A drop runs them after each step of its route,
 * and an answer to a proposal runs them before it decides whether to wake the Referee.
 */
const OWN_TRIGGERS: readonly unknown[] = ['drop', 'answer_proposal']

/**
 * The most triggers that can fire one another in a chain before the engine refuses the command. The first answer on a
 * chain that starts a round of a fight counts from 0 again, so a party action can run the monsters of this round and
 * of the next one. A second round start on the same chain counts on, so rounds that start each other are refused. The
 * number leaves room for the two rounds in a row that the monsters act in after they surprise the party.
 */
const MAX_TRIGGER_DEPTH = 16

const TOOLKIT_OUTCOMES: [string, Record<string, PyValue>[]][] = [
  ['edit', EDIT_OUTCOMES],
  ['set_field', SET_FIELD_OUTCOMES],
  ['place_party', PLACE_OUTCOMES],
  [RESOLVE_CHECK, CHECK_OUTCOME_CARDS],
]

/** The engine's own answer to each event type, which runs before the plugin triggers of the event. */
type EngineTriggers = Readonly<Record<string, (state: State, event: Event) => Event[]>>

/** The triggers of `first` and `second`. Where both answer one event type, the answer of `first` runs first. */
function joinTriggers(first: EngineTriggers, second: EngineTriggers): EngineTriggers {
  const joined: Record<string, (state: State, event: Event) => Event[]> = { ...first, ...second }
  for (const type of Object.keys(first).filter((key) => Object.hasOwn(second, key))) {
    joined[type] = (state, event) => [...first[type]!(state, event), ...second[type]!(state, event)]
  }
  return joined
}

/** The "Session N starts" card, as `Engine.sessionCard` returns it. */
export type SessionCard = SessionCardFields & { type: typeof SESSION_STARTED; text: string }

export class Engine {
  readonly paths: CampaignPaths
  readonly dice: DiceSource
  private current: State
  private readonly settingsStore: CampaignSettings
  private readonly registry: Registry
  private readonly context: CommandContext
  private readonly engineTriggers: EngineTriggers
  private readonly lightUnit: TimeUnit | null
  private readonly doors: DoorRules
  private readonly memberFields: FieldSpec[]
  private readonly partyFields: FieldSpec[]
  private readonly rulesDir: string | null
  /** False when the campaign is served with no Referee (`CommandContext.refereeRuns`). */
  readonly refereeRuns: boolean
  /** The server sets this while a Referee turn runs or waits to run. The engine then refuses player commands. */
  refereeTurnRunning = false

  constructor(
    paths: CampaignPaths, state: State, registry: Registry, dice: DiceSource, rulesDir: string | null = null, refereeRuns = true,
  ) {
    this.paths = paths
    this.dice = dice
    this.rulesDir = rulesDir
    this.refereeRuns = refereeRuns
    if (!Object.keys(TOOLKIT_RULES).some((key) => Object.hasOwn(registry.rules, key))) registry.addRules(TOOLKIT_RULES)
    for (const [name, outcomes] of TOOLKIT_OUTCOMES) {
      if (!Object.hasOwn(registry.outcomes, name)) registry.addOutcomes(name, outcomes, `toolkit.${name}`)
    }
    for (const [key, factory] of Object.entries(registry.stateDefaults)) {
      if (!Object.hasOwn(state, key)) state[key] = factory(state)
    }
    startCoins(state, registry.coins)
    state.items ??= []
    this.memberFields = memberFieldSpecs(registry.coins, registry.memberFields)
    this.partyFields = partyFieldSpecs(registry.coins, registry.partyFields)
    state.light ??= startingLight(state, registry)
    state.combat ??= null
    state.time ??= 0
    state.proposals ??= emptyProposals()
    state.judgments ??= emptyJudgments()
    state.check_requests ??= []
    state[REFEREE_CURSOR] ??= 0
    this.current = state
    this.registry = registry
    this.settingsStore = new CampaignSettings(paths.campaignSettings)
    this.context = new CommandContext(dice, this.settingsStore, pyDict(Object.entries(registry.mapFacts)), registry.timeUnits, refereeRuns)
    this.calculateFields(state)
    this.engineTriggers = joinTriggers(engineTriggers(registry.timeUnits), deathTriggers)
    this.lightUnit = registry.lightUnit
    this.doors = new DoorRules({
      closed: bindDoors(registry.doorProcedures.closed, this.context),
      locked: bindDoors(registry.doorProcedures.locked, this.context),
    })
  }

  /**
   * Run one command for `actor`, `"player"` or `"referee"`, and return its events in order. The caller sets the
   * actor; the engine never reads it from the command. The state, the logs, the chat history, `State.md` and the
   * mechanical blocks of the character notes change only if the command succeeds.
   */
  act(command: Record<string, unknown>, actor: string = PLAYER): Event[] {
    if (!(ACTORS as readonly string[]).includes(actor)) {
      throw new ActorError(`actor must be one of ${ACTORS.join(', ')}, got ${pyRepr(actor)}`)
    }
    if (actor === PLAYER && this.refereeTurnRunning) throw new RefereeTurnError('the Referee is taking its turn; wait for it to finish')
    return this.commit((working) => this.run(working, command, actor as Actor))
  }

  /** Run `change` on a copy of the state, then check, log and save its events and the state, and return the events. */
  private commit(change: (working: State) => Event[]): Event[] {
    const working = pyCopy(this.current)
    const events = change(working)
    startCoins(working, this.registry.coins)
    events.push(...combatFrame.sweep(working))
    this.calculateFields(working)
    this.registry.checkEmitted(events)
    checkCards(this.registry.outcomes, events as Record<string, PyValue>[])
    citeCards(this.registry.rules, this.registry.cardRules, events as Record<string, PyValue>[])
    this.current = working
    writeJson(this.paths.state, this.current)
    logEvents(this.paths, this.current.session, events)
    if (events.length) recordHistory(this.paths, this.current.session, [{ type: 'events', events }])
    this.writeStateNote()
    for (const [old, new_] of renames(events)) renameCharacterNote(this.paths, old, new_)
    writeCharacterNotes(this.paths, this.current, this.registry.memberFields)
    return events
  }

  /** Put the value of each calculated field of the ruleset on each member of `state`. */
  private calculateFields(state: State): void {
    for (const member of state.party.members) {
      for (const [key, calculate] of Object.entries(this.registry.calculatedFields)) member[key] = calculate(state, member, this.context)
    }
  }

  /** The events of `command` with the events of their triggers. A drop runs the triggers of each step itself. */
  private run(working: State, command: Record<string, unknown>, actor: Actor): Event[] {
    const kind = command.type
    checkHashable(kind)
    if (typeof kind === 'string' && Object.hasOwn(ACTOR_COMMANDS, kind) && ACTOR_COMMANDS[kind] !== actor) {
      throw new ActorError(`only the ${ACTOR_COMMANDS[kind]} can send '${kind}'`)
    }
    if (PARTY_COMMANDS.includes(kind)) checkPartyActs(working)
    const events = this.command(working, command, actor)
    return OWN_TRIGGERS.includes(kind) ? events : this.withTriggers(events, working, actor)
  }

  private command(working: State, command: Record<string, unknown>, actor: Actor): Event[] {
    const kind = command.type
    const builtin = typeof kind === 'string' && Object.hasOwn(ENGINE_COMMANDS, kind) ? ENGINE_COMMANDS[kind] : undefined
    if (builtin !== undefined) {
      return builtin({
        state: working, command, actor, registry: this.registry, doors: this.doors, context: this.context,
        memberFields: this.memberFields, partyFields: this.partyFields,
        settings: this.settingsStore, withTriggers: (events, raisedBy = actor) => this.withTriggers(events, working, raisedBy),
      })
    }
    const type = Object.hasOwn(command, 'type') ? command.type : ''
    const handler = typeof type === 'string' && Object.hasOwn(this.registry.commands, type) ? this.registry.commands[type] : undefined
    if (handler === undefined) throw new UnknownCommandError(`no plugin handles command '${pyStr(command.type)}'`)
    const starters = this.registry.commandStarters[type as string]!
    if (!starters.includes(actor)) throw new ActorError(`only the ${starters.join(' or ')} can send '${pyStr(kind)}'`)
    return handler(working, command, this.context)
  }

  /**
   * Insert the events that answer each event right after it: for a one-responder event its responder's, or a wake when
   * no plugin answers it; for a broadcast event the engine trigger's, then each plugin trigger's in run order. An answer
   * that ends with a judgment request raises a judgment call for `actor`.
   */
  private withTriggers(events: Event[], working: State, actor: Actor, depth = 0, roundStarted = false): Event[] {
    if (depth > MAX_TRIGGER_DEPTH) throw new PluginError('triggers keep firing each other')
    const out: Event[] = []
    const run = { state: working, registry: this.registry, settings: this.settingsStore, context: this.context }
    for (const event of events) {
      out.push(event)
      if (event.type === GEAR_FOUND) applyGearFound(working, event, this.registry.itemKinds)
      if (event.type === combatFrame.TOKEN_LABEL) combatFrame.applyTokenLabel(working, event)
      for (const answer of this.answers(working, event)) {
        const answered = raiseAnswerJudgment(run, answer(working, event, this.context), actor)
        const fresh = !roundStarted && answered.some((e) => e.type === combatFrame.ROUND_STARTED)
        out.push(...this.withTriggers(answered, working, actor, fresh ? 0 : depth + 1, roundStarted || fresh))
      }
    }
    return out
  }

  /** What runs after `event`, in order. The stocking trigger is that of the stocker of the event's map, or of the active map (ADR 0006), and none for travel, which is on no map. */
  private answers(working: State, event: Event): Trigger[] {
    if (pyGet(this.registry.events, event.type)?.kind === ONE_RESPONDER) {
      return [this.registry.responder(event.type) ?? ((state) => unanswered(state, event))]
    }
    const engine = Object.hasOwn(this.engineTriggers, event.type) ? [this.engineTriggers[event.type]!] : []
    const mapId = event.map
    const travels = event.type === TIME_PASSED && event.travel === true
    const named = travels ? null : stocker(working, typeof mapId === 'string' ? mapId : null) || null
    return [...engine, ...this.registry.triggersOf(event.type, named)]
  }

  /** The confirm level from the campaign settings, or the procedure's default. A hand-edited file can hold any value. */
  confirmLevel(procedure: string): PyValue {
    return confirmLevel(this.registry, this.settingsStore, procedure)
  }

  /** A copy of the state, which the caller may change. */
  state(): State {
    return pyCopy(this.current)
  }

  /** The action buttons of the table. Before the party is placed on a map, there are none. In a fight, the plugins' actions come before the engine's door and gear actions. */
  availableActions(): Action[] {
    const snapshot = this.state()
    if (!hasMap(snapshot) || fallen(snapshot)) return []
    const provided = this.registry.actionProviders.flatMap((provider) => provider(snapshot))
    const own = [...moveActions(snapshot, this.doors), ...takeGearActions(snapshot)]
    return truthy(snapshot.combat as PyValue) ? [...provided, ...own] : [...own, ...provided]
  }

  /** What a drop of the party token on each known or explored area of the active map would run (`routes.routes`). */
  routes(): Record<string, Route> {
    if (!hasMap(this.current) || this.current.combat || fallen(this.current)) return {}
    return routes(this.current)
  }

  /** The browser copy of `state`, the engine state by default, with the player view of each plugin (`playerview.ts`). */
  playerState(state: State = this.current): EngineState {
    return playerCopy(state, this.registry.playerViews)
  }

  /** The Referee's copy of the engine state, with the Referee view of each plugin (`playerview.ts`). */
  refereeState(): State {
    return viewed(this.current, this.registry.refereeViews)
  }

  private writeStateNote(): void {
    const sections = Object.values(this.registry.stateNoteSections).flatMap((section) => section(this.current) ?? [])
    writeStateNote(this.paths, this.current, this.statusLine().clock, this.lightUnit, sections)
  }

  /** The ruleset's part of the status line: its clock text or null, its light sources, the time and its time units. */
  statusLine(): StatusLine {
    const clock = this.registry.clock
    const time = timeOf(this.current)
    const unit = this.lightUnit
    return {
      clock: clock === null ? null : clock(time),
      light_sources: [...this.registry.lightSources],
      light_unit: unit === null ? null : { label: unit.label, plural: unit.plural, seconds: unit.seconds },
      time,
      time_units: this.registry.timeUnits.map((u) => ({ ...u })),
    }
  }

  /** The field specs of the campaign's plugins as JSON, under `member`, `party`, `campaign` and `combat`, and the item kinds. */
  fieldSpecs(): FieldSpecs {
    const registry = this.registry
    return {
      member: this.memberFields.map((f) => f.asJson()),
      party: this.partyFields.map((f) => f.asJson()),
      campaign: registry.campaignFields.map((f) => f.asJson()),
      combat: registry.combatFields.map((f) => f.asJson()),
      item_kinds: registry.itemKinds.asJson(),
    } as unknown as FieldSpecs
  }

  /** The creation procedure's name, label and inputs, in order, with what the ruleset adds from the state, or null when it marks none. */
  creationForm(): CreationForm | null {
    const name = this.registry.creationProcedure
    if (name === null) return null
    const procedure = this.registry.procedures[name]!
    const form = { procedure: name, label: procedure.label, inputs: inputRows(procedure) } as unknown as CreationForm
    return { ...form, ...this.registry.creationFormState(this.state()) }
  }

  /** Each procedure that the player can start, as `{name, label, target, inputs}` in registration order. */
  procedureMenu(): MenuProcedure[] {
    return Object.values(this.registry.procedures)
      .filter((p) => p.starters.includes(PLAYER))
      .map((p) => ({ name: p.name, label: p.label, target: p.target, inputs: inputRows(p) }) as unknown as MenuProcedure)
  }

  /** Each procedure with its label, inputs, whether it needs a target, its current confirm level, and its starters. */
  procedures(): Record<string, unknown>[] {
    return Object.values(this.registry.procedures).map((p) => ({
      name: p.name,
      label: p.label,
      inputs: p.inputs,
      target: p.target,
      judgment_categories: [...p.judgmentCategories],
      confirm: this.confirmLevel(p.name),
      starters: [...p.starters],
    }))
  }

  /** Each declared map fact: its key, its default, the plugin that declared it, and its description. */
  mapFacts(): Record<string, unknown>[] {
    return Object.values(this.registry.mapFacts).map((f) => ({
      key: f.key, default: pyCopy(f.default), plugin: f.plugin, description: f.description,
    }))
  }

  /** Each `make` procedure of the generators, for `make_map` with source `generator` (`generators.makeProcedureRows`). */
  makeProcedures(): Record<string, unknown>[] {
    return makeProcedureRows(this.registry.makeProcedures)
  }

  /** Whether a plugin of the campaign answers the one-responder event `eventType`. */
  hasResponder(eventType: string): boolean {
    return this.registry.responder(eventType) !== null
  }

  /** The ruleset's time units, in the order it declared them. Empty when it declares none. */
  timeUnits(): readonly TimeUnit[] {
    return this.registry.timeUnits
  }

  /** The Referee tool of each plugin command that the Referee can start, as `[command type, tool]` pairs. */
  commandTools(): [string, CommandTool][] {
    return Object.entries(this.registry.commandTools)
  }

  /** The plugin name of each registered stocker, which `make_map` and `set_map` accept as a map's stocker. */
  stockers(): string[] {
    return Object.keys(this.registry.stockers)
  }

  /** Check and save one campaign setting. Raises `SettingError` and saves nothing for a bad one. */
  changeSetting(section: string, key: string, value: unknown): void {
    const spec = this.registry.findSetting(section, key)
    if (spec !== undefined) {
      if (!spec.choices.some((choice) => pyEquals(choice, value as PyValue))) {
        throw new SettingError(`${section}.${key} must be one of ${spec.choices.join(', ')}, got ${pyRepr(value)}`)
      }
      this.settingsStore.set(section, key, value as PyValue)
      this.calculateFields(this.current)
      return
    }
    if (section === 'judgment') {
      this.changeJudgmentOwner(key, value)
      return
    }
    if (section === 'referee') {
      checkRefereeSetting(key, value)
      this.settingsStore.set(section, key, value as PyValue)
      return
    }
    if (section !== 'confirm') throw new SettingError(`no campaign setting section '${section}'`)
    if (!Object.hasOwn(this.registry.procedures, key)) throw new SettingError(`no procedure '${key}'`)
    if (!(CONFIRM_LEVELS as readonly unknown[]).includes(value)) {
      throw new SettingError(`confirm level must be one of ${CONFIRM_LEVELS.join(', ')}, got ${pyRepr(value)}`)
    }
    this.settingsStore.set(section, key, value as string)
  }

  private changeJudgmentOwner(category: string, owner: unknown): void {
    if (!Object.hasOwn(this.registry.judgmentCategories, category)) {
      throw new SettingError(`no judgment call category '${category}'`)
    }
    if (!(JUDGMENT_OWNERS as readonly unknown[]).includes(owner)) {
      const options = JUDGMENT_OWNERS.map((o) => `${o} (${OWNER_LABELS[o]})`).join(', ')
      throw new SettingError(`a judgment call owner must be one of ${options}, got ${pyRepr(owner)}`)
    }
    this.settingsStore.set('judgment', category, owner as string)
  }

  /**
   * The digest of the chat history after the Referee cursor, and its player copy. The cursor stays. With
   * `skipLatest`, the latest entry is left out, for the command whose events the turn input already lists.
   */
  unseenDigest(skipLatest = false): Digest {
    const unseen = readHistory(this.paths).slice(this.current[REFEREE_CURSOR])
    return digests(skipLatest ? unseen.slice(0, -1) : unseen, this.current)
  }

  /** Mark every event so far as seen by the Referee, for example its own tool calls after its turn. */
  moveCursor(): void {
    this.current[REFEREE_CURSOR] = readHistory(this.paths).length
    writeJson(this.paths.state, this.current)
  }

  /** Add a chat message, the player's text or the Referee's narration, to the raw log and to the chat history. */
  logChat(speaker: 'Player' | 'Referee', text: string): void {
    appendRawText(this.paths, this.current.session, speaker, text)
    const stripped = pyStrip(text)
    if (stripped) {
      recordHistory(this.paths, this.current.session, [{ type: speaker === 'Player' ? 'player' : 'narration', text: stripped }])
    }
  }

  /** Add an out-of-character message of the player to the raw log and to the chat history. */
  logPlayerOoc(text: string): void {
    appendRawText(this.paths, this.current.session, 'Player (out of character)', text)
    const stripped = pyStrip(text)
    if (stripped) recordHistory(this.paths, this.current.session, [{ type: 'player', text: stripped, ooc: true }])
  }

  /** Log an out-of-character Referee note, or with `answer` an answer to the player, to the raw log and return its `ooc_note` event. */
  logNote(text: string, answer = false): Event {
    appendRawText(this.paths, this.current.session, 'Referee (out of character)', text)
    const event: Event = answer ? { type: 'ooc_note', text, answer: true } : { type: 'ooc_note', text }
    recordHistory(this.paths, this.current.session, [{ type: 'events', events: [event] }])
    return event
  }

  /** Log the text of an out-of-character answer as a note, or nothing when it is blank. */
  logAnswer(text: string): void {
    const stripped = pyStrip(text)
    if (stripped) this.logNote(stripped, true)
  }

  /** The markdown that each plugin adds to the Referee's system prompt, in plugin order. */
  refereeGuides(): string[] {
    return [...this.registry.refereeGuides]
  }

  /** The citation of every rule in the rule index, by key. */
  ruleCitations(): Record<string, Citation> {
    return pyDict(Object.entries(this.registry.rules).map(([key, rule]) => [key, rule.cite()])) as unknown as Record<string, Citation>
  }

  /** The page of rule `key` that the markdown panel shows and `read_rule` returns (`rulebook.rulePage`). */
  rulePage(key: string): RulePage {
    return rulePage(this.registry.rules, key, this.rulesDir)
  }

  /** The page of the record that the wiki link `target` names (`records.recordPage`). */
  recordPage(target: string): RecordPage | RecordList {
    return recordPage(this.paths.vault, this.paths.referee, target)
  }

  /** The records whose title holds `query` (`records.recordSearch`). */
  recordSearch(query: string): RecordList {
    return recordSearch(this.paths.vault, this.paths.referee, query)
  }

  /** Who decides a judgment call category, from the campaign settings: "ask" (the player, the default) or "referee". */
  judgmentOwner(category: string): PyValue {
    return judgmentOwner(this.settingsStore, category)
  }

  /** The campaign settings the engine owns, one list of rows per section, for the settings menu. */
  settings(): SettingsRows {
    const registry = this.registry
    const referee = pyDict(
      Object.entries(REFEREE_DEFAULTS).map(([key, fallback]) => [key, this.settingsStore.get('referee', key, fallback)]),
    )
    return {
      confirm: Object.values(registry.procedures).map((p) => ({
        procedure: p.name, label: p.label, default: p.confirm, level: this.confirmLevel(p.name),
      })),
      options: registry.settings.map((spec) => ({
        section: spec.section, key: spec.key, label: spec.label, choices: spec.choices, default: spec.default,
        value: this.settingsStore.get(spec.section, spec.key, spec.default),
      })),
      judgment: Object.entries(registry.judgmentCategories).map(([category, label]) => ({
        category, label, owner: this.judgmentOwner(category),
      })),
      referee: referee as unknown as RefereeSettings,
    } as unknown as SettingsRows
  }

  /** The vault path of each record the markdown panel may show (`records.recordPaths`). */
  recordPaths(): string[] {
    return recordPaths(this.paths.vault, this.paths.referee)
  }

  /**
   * Run the triggers of `session_ending`, and return the events that they answer with. End session runs it before the
   * write-up, which reads those events in the raw log.
   */
  endPlay(): Event[] {
    return this.commit((working) => this.withTriggers([{ type: 'session_ending', session: working.session }], working, PLAYER).slice(1))
  }

  /**
   * End the current session and start the next one, if the current session has a raw log. A session with no raw log
   * has had no play, so it keeps its number and this returns no events.
   */
  newSession(): Event[] {
    const session = this.current.session
    if (!existsSync(this.paths.rawLog(session))) return []
    const answers = this.endPlay()
    const events: Event[] = [{ type: 'session_ended', session, text: `Session ${session} ends.` }]
    logEvents(this.paths, session, events)
    recordHistory(this.paths, session, [{ type: 'events', events }])
    this.current.session = session + 1
    writeJson(this.paths.state, this.current)
    this.writeStateNote()
    return [...answers, ...events]
  }

  /** End the current session as `newSession` does, and record that it owes a write-up. Throws `SessionError` if it has no play. */
  closeWithoutWriteup(): Event[] {
    const session = this.current.session
    if (!existsSync(this.paths.rawLog(session))) throw new SessionError(`Session ${session} has no play to close.`)
    this.current[OWED_WRITEUPS] = [...new Set([...this.owedWriteups(), session])].sort((a, b) => a - b)
    return this.newSession()
  }

  /** The sessions that owe a write-up, oldest first. */
  owedWriteups(): number[] {
    return [...((Object.hasOwn(this.current, OWED_WRITEUPS) ? this.current[OWED_WRITEUPS] : []) as number[])]
  }

  /** Record that `session` has its session note, so it owes no write-up. */
  settleWriteup(session: number): void {
    this.current[OWED_WRITEUPS] = this.owedWriteups().filter((s) => s !== session)
    writeJson(this.paths.state, this.current)
  }

  /**
   * The "Session N starts" card: the map, the party's area, and each member's HP and conditions. The card goes into
   * the chat history but not into the raw log, so it leaves the session closed. A session records one card, so a
   * second start of the same session records none.
   */
  sessionCard(): SessionCard {
    const state = this.current
    const placed = hasMap(state)
    const fields = {
      type: SESSION_STARTED,
      session: state.session,
      map: placed ? activeMap(state).name : null,
      area: placed ? area(state, partyArea(state))!.name : null,
      members: state.party.members.map((m) => ({ name: m.name, hp: m.hp ?? null, conditions: [...(m.conditions ?? [])] })),
    } as const
    const card: SessionCard = { ...fields, members: [...fields.members], text: sessionCardText(fields) }
    const carded = readHistory(this.paths).some(
      (e) => e.session === state.session && e.type === 'events' && e.events.some((ev) => ev.type === SESSION_STARTED),
    )
    if (!carded) recordHistory(this.paths, state.session, [{ type: 'events', events: [{ ...card }] }])
    return card
  }
}


/**
 * The one-responder events that the engine keeps when no plugin answers them, by type. Each keeper returns what the
 * wake asks of the Referee.
 */
const KEEPERS: Record<string, Keeper<never>> = { [CHECK_REQUESTED]: keepUnanswered }

type Keeper<E = Event> = (state: State, event: E) => string

/** The wake after a one-responder event that no plugin answers: its reason names the event, so the Referee answers it. */
function unanswered(state: State, event: Event): Event[] {
  const reason = event.text ? `no plugin answers ${event.type}: ${event.text}` : `no plugin answers ${event.type}`
  const keep = Object.hasOwn(KEEPERS, event.type) ? (KEEPERS[event.type] as Keeper) : null
  return [wake(keep === null ? reason : `${reason.replace(/\.$/, '')}. ${keep(state, event)}`)]
}

function sessionCardText(card: Omit<SessionCard, 'text'>): string {
  const parts = [`Session ${card.session} starts.`]
  if (card.map !== null) parts.push(`${card.map}, ${pyStr(card.area)}.`)
  for (const member of card.members) {
    const hp = member.hp
    const details = [...(hp !== null && typeof hp === 'object' && !Array.isArray(hp) ? [`HP ${pyStr(hp.value)}/${pyStr(hp.max)}`] : []), ...member.conditions]
    parts.push(details.length ? `${member.name}: ${details.join(', ')}.` : `${member.name}.`)
  }
  return parts.join(' ')
}

/** The door procedures of one door state, each with the command context bound into its handler. */
function bindDoors(procedures: PyDict<DoorProcedure> | undefined, ctx: CommandContext): Record<string, BoundDoorProcedure> {
  return pyDict(Object.entries(procedures ?? {}).map(([name, p]) => [name, {
    label: p.label,
    handler: (state: State, attempt: Record<string, unknown>) => p.handler(state, attempt, ctx),
  }]))
}

/** Each input of `procedure` in order as `{name, type, label, required}`, plus `choices` and `default` when it has them. */
function inputRows(procedure: Procedure): PyDict<PyValue>[] {
  return Object.entries(procedure.inputs).map(([key, spec]) => {
    const row = pyDict<PyValue>([
      ['name', key],
      ['type', Object.hasOwn(spec, 'type') ? spec.type! : 'string'],
      ['label', Object.hasOwn(spec, 'label') ? spec.label! : key],
    ])
    if (Object.hasOwn(spec, 'choices')) row.choices = [...(spec.choices as PyValue[])]
    if (Object.hasOwn(spec, 'labels')) row.labels = pyCopy(spec.labels!)
    if (Object.hasOwn(spec, 'default')) row.default = spec.default!
    row.required = !Object.hasOwn(spec, 'default')
    return row
  })
}

/** `_check_referee_setting` of `engine.py`. A float with no fraction is a whole number here, as `loads` reads it. */
function checkRefereeSetting(key: string, value: unknown): void {
  if (key === 'model' && !(REFEREE_MODELS as readonly unknown[]).includes(value)) {
    throw new SettingError(`model must be one of ${REFEREE_MODELS.join(', ')}, got ${pyRepr(value)}`)
  }
  if (key === 'effort' && !(REFEREE_EFFORTS as readonly unknown[]).includes(value)) {
    throw new SettingError(`effort must be one of ${REFEREE_EFFORTS.join(', ')}, got ${pyRepr(value)}`)
  }
  if (key === 'budget' && !(isWholeNumber(value) && value > 0)) {
    throw new SettingError(`budget must be a positive whole number of tokens, got ${pyRepr(value)}`)
  }
  if (!Object.hasOwn(REFEREE_DEFAULTS, key)) throw new SettingError(`no Referee setting '${key}'`)
}

/**
 * Load the campaign folder `root` and register the plugins its `campaign.json` names. `rulesDir` is the rules library;
 * with null, no book rule has local text. `refereeRuns` is false when the campaign is served with no Referee. Throws
 * `CampaignVersionError` for a state with no `version` or another version, and `PluginError` for an unknown plugin.
 */
export function openCampaign(
  root: string, dice: DiceSource, factories: Record<string, PluginFactory>, rulesDir: string | null = null, refereeRuns = true,
): Engine {
  const paths = new CampaignPaths(root)
  const settings = loadJson<{ plugins?: string[] }>(paths.settings)
  const registry = buildRegistry([...(settings.plugins ?? [])], factories)
  return new Engine(paths, loadState(paths), registry, dice, rulesDir, refereeRuns)
}
