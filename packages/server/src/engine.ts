/**
 * The engine, ported from `engine.py`: the only owner of the state (ADR 0001), with `act` as the one entry point for
 * every change. Each built-in command is in a command family module under `commands/`, and the plugins of the
 * campaign add their commands through the registry.
 */
import type {
  Action, CampaignSettings as SettingsRows, PluginApiInfo, Citation, CreationForm, FieldSpecs, MenuProcedure, RecordList, RecordPage,
  RefereeSettings, Route, RulePage,
  SessionCard as SessionCardFields, StatusLine,
} from '@solo-rpg/shared/protocol'
import { existsSync } from 'node:fs'
import { CampaignPaths, loadJson, loadState, writeJson } from './campaign.ts'
import * as combatFrame from './combat.ts'
import type { CommandFamily } from './commands/command.ts'
import { DoorRules, doorCommands, type DoorProcedure as BoundDoorProcedure } from './commands/doors.ts'
import { dropCommands } from './commands/drop.ts'
import { EDIT_OUTCOMES, editCommands } from './commands/edits.ts'
import { fieldEditCommands, renames, SET_FIELD_OUTCOMES } from './commands/fieldedits.ts'
import { judgmentCommands } from './commands/judgments.ts'
import { lightCommands } from './commands/light.ts'
import { mapEditCommands } from './commands/mapedits.ts'
import { mapMakeCommands, PLACE_OUTCOMES } from './commands/mapmake.ts'
import { moveActions, moveCommands } from './commands/moves.ts'
import { confirmLevel, judgmentOwner, procedureCommands } from './commands/procedures.ts'
import { proposalCommands } from './commands/proposals.ts'
import { tokenCommands } from './commands/tokens.ts'
import { digests, type Digest } from './digest.ts'
import { ActorError, PluginError, RefereeTurnError, SessionError, SettingError, UnknownCommandError } from './errors.ts'
import type { FieldSpec } from './fields.ts'
import { makeProcedureRows } from './generators.ts'
import { applyGearFound, GEAR_FOUND, partyFieldSpecs, startPartyGear } from './gear.ts'
import { readHistory, recordHistory } from './history.ts'
import { JUDGMENT_OWNERS, OWNER_LABELS, emptyJudgments } from './judgment.ts'
import { ENGINE_TRIGGERS } from './light.ts'
import { activeMap, area, hasMap, partyArea, stocker } from './mapstate.ts'
import { checkCards } from './outcomes.ts'
import { emptyProposals } from './proposals.ts'
import { isWholeNumber, checkHashable, pyCopy, pyDict, pyEquals, pyRepr, pyStr, pyStrip, truthy, type PyDict, type PyValue } from './python.ts'
import { recordPage, recordPaths, recordSearch } from './records.ts'
import { rulePage } from './rulebook.ts'
import {
  buildRegistry, CommandContext, CONFIRM_LEVELS, type DoorProcedure, type PluginFactory, type Procedure, type Registry, type Trigger,
} from './registry.ts'
import type { DiceSource } from './rng.ts'
import { afterEngineCommand, beforeEngineCommand, runningPlugin } from './prototype-api.ts'
import { routes } from './routes.ts'
import { citeCards, TOOLKIT_RULES } from './rules.ts'
import { CampaignSettings, REFEREE_DEFAULTS, REFEREE_EFFORTS, REFEREE_MODELS } from './settings.ts'
import { ACTORS, PLAYER, REFEREE, type Actor, type Event, type State } from './state.ts'
import { appendRawLog, appendRawText, renameCharacterNote, writeCharacterNotes, writeStateNote } from './vault.ts'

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
  drop: PLAYER,
  answer_proposal: PLAYER,
  answer_judgment: PLAYER,
  light: PLAYER,
}

/** The built-in commands by type. A new command family adds its module's `CommandFamily` here. */
const ENGINE_COMMANDS: CommandFamily = {
  ...procedureCommands, ...proposalCommands, ...judgmentCommands, ...dropCommands,
  ...moveCommands, ...doorCommands, ...editCommands, ...fieldEditCommands, ...lightCommands, ...tokenCommands, ...mapMakeCommands, ...mapEditCommands,
}

/** The commands whose handler runs the triggers of its events itself. A drop runs them after each step of its route. */
const OWN_TRIGGERS: readonly unknown[] = ['drop']

/** The most triggers that can fire one another in a chain before the engine refuses the command. */
const MAX_TRIGGER_DEPTH = 8

const TOOLKIT_OUTCOMES: [string, Record<string, PyValue>[]][] = [
  ['edit', EDIT_OUTCOMES],
  ['set_field', SET_FIELD_OUTCOMES],
  ['place_party', PLACE_OUTCOMES],
]

/** The "Session N starts" card, as `Engine.sessionCard` returns it. */
export type SessionCard = SessionCardFields & { type: typeof SESSION_STARTED; text: string }

export class Engine {
  readonly paths: CampaignPaths
  readonly dice: DiceSource
  private current: State
  private readonly settingsStore: CampaignSettings
  private readonly registry: Registry
  private readonly context: CommandContext
  private readonly doors: DoorRules
  private readonly partyFields: FieldSpec[]
  private readonly rulesDir: string | null
  /** The server sets this while a Referee turn runs or waits to run. The engine then refuses player commands. */
  refereeTurnRunning = false
  /** PROTOTYPE (G1). Events that `ctx.run` returned, whose triggers already ran. */
  private readonly triggered = new WeakSet<Event>()

  constructor(paths: CampaignPaths, state: State, registry: Registry, dice: DiceSource, rulesDir: string | null = null) {
    this.paths = paths
    this.dice = dice
    this.rulesDir = rulesDir
    if (!Object.keys(TOOLKIT_RULES).some((key) => Object.hasOwn(registry.rules, key))) registry.addRules(TOOLKIT_RULES)
    for (const [name, outcomes] of TOOLKIT_OUTCOMES) {
      if (!Object.hasOwn(registry.outcomes, name)) registry.addOutcomes(name, outcomes, `toolkit.${name}`)
    }
    for (const [key, factory] of Object.entries(registry.stateDefaults)) {
      if (!Object.hasOwn(state, key)) state[key] = factory(state)
    }
    startPartyGear(state, registry.coins)
    this.partyFields = partyFieldSpecs(registry.coins, registry.partyFields)
    state.light ??= []
    state.proposals ??= emptyProposals()
    state.judgments ??= emptyJudgments()
    state[REFEREE_CURSOR] ??= 0
    this.current = state
    this.registry = registry
    this.settingsStore = new CampaignSettings(paths.campaignSettings)
    this.context = new CommandContext(dice, this.settingsStore, pyDict(Object.entries(registry.mapFacts)))
    this.doors = new DoorRules({
      closed: bindDoors(registry.doorProcedures.closed, this.context),
      locked: bindDoors(registry.doorProcedures.locked, this.context),
    })
  }

  /**
   * Run one command for `actor`, `"player"` or `"referee"`, and return its events in order. The caller sets the
   * actor; the engine never reads it from the command. The state, the raw log, the chat history, `State.md` and the
   * mechanical blocks of the character notes change only if the command succeeds.
   */
  act(command: Record<string, unknown>, actor: string = PLAYER): Event[] {
    if (!(ACTORS as readonly string[]).includes(actor)) {
      throw new ActorError(`actor must be one of ${ACTORS.join(', ')}, got ${pyRepr(actor)}`)
    }
    if (actor === PLAYER && this.refereeTurnRunning) throw new RefereeTurnError('the Referee is taking its turn; wait for it to finish')
    const working = pyCopy(this.current)
    this.context.run = (nested) => this.nested(working, nested, actor as Actor)
    this.context.runAs = (as, nested) => this.nested(working, nested, as)
    let events: Event[]
    try {
      events = this.run(working, command, actor as Actor)
    } finally {
      this.context.run = () => {
        throw new PluginError('ctx.run works only inside a command')
      }
    }
    events.push(...combatFrame.sweep(working))
    addDiceGroups(events)
    checkCards(this.registry.outcomes, events as Record<string, PyValue>[])
    citeCards(this.registry.rules, this.registry.cardRules, events as Record<string, PyValue>[])
    this.current = working
    writeJson(this.paths.state, this.current)
    appendRawLog(this.paths, this.current.session, events)
    if (events.length) recordHistory(this.paths, this.current.session, [{ type: 'events', events }])
    writeStateNote(this.paths, this.current)
    for (const [old, new_] of renames(events)) renameCharacterNote(this.paths, old, new_)
    writeCharacterNotes(this.paths, this.current, this.registry.memberFields)
    return events
  }

  /** The events of `command` with the events of their triggers. A drop runs the triggers of each step itself. */
  private run(working: State, command: Record<string, unknown>, actor: Actor): Event[] {
    const kind = command.type
    checkHashable(kind)
    if (typeof kind === 'string' && Object.hasOwn(ACTOR_COMMANDS, kind) && ACTOR_COMMANDS[kind] !== actor) {
      throw new ActorError(`only the ${ACTOR_COMMANDS[kind]} can send '${kind}'`)
    }
    const events = this.command(working, command, actor)
    return OWN_TRIGGERS.includes(kind) ? events : this.withTriggers(events, working)
  }

  private command(working: State, command: Record<string, unknown>, actor: Actor): Event[] {
    const kind = command.type
    const builtin = typeof kind === 'string' && Object.hasOwn(ENGINE_COMMANDS, kind) ? ENGINE_COMMANDS[kind] : undefined
    if (builtin !== undefined) {
      return builtin({
        state: working, command, actor, registry: this.registry, doors: this.doors, context: this.context, partyFields: this.partyFields,
        settings: this.settingsStore, withTriggers: (events) => this.withTriggers(events, working),
      })
    }
    const type = Object.hasOwn(command, 'type') ? command.type : ''
    const handler = typeof type === 'string' && Object.hasOwn(this.registry.commands, type) ? this.registry.commands[type] : undefined
    if (handler === undefined) throw new UnknownCommandError(`no plugin handles command '${pyStr(command.type)}'`)
    const starters = this.registry.commandStarters[type as string]!
    if (!starters.includes(actor)) throw new ActorError(`only the ${starters.join(' or ')} can send '${pyStr(kind)}'`)
    return handler(working, command, this.context)
  }

  /** PROTOTYPE (G1). Run an engine command for the plugin handler that runs now, inside the same atomic command. */
  private nested(working: State, command: Record<string, unknown>, actor: Actor): Event[] {
    const by = runningPlugin() ?? 'engine'
    const what = `ctx.run({type: '${pyStr(command.type)}'${command.change ? `, change: '${pyStr(command.change)}'` : ''}})`
    beforeEngineCommand(working)
    let events: Event[]
    try {
      events = this.run(working, command, actor)
    } catch (error) {
      this.registry.log.add({ plugin: by, call: what, tier: 'gap', tests: 'G1', detail: `as the ${actor}: ${(error as Error).message}`, outcome: 'refused', phase: 'play' })
      throw error
    }
    afterEngineCommand(working)
    this.registry.log.add({ plugin: by, call: what, tier: 'gap', tests: 'G1', detail: `as the ${actor}: ${events.length} events`, outcome: 'ok', phase: 'play' })
    for (const event of events) this.triggered.add(event)
    return events
  }

  /** PROTOTYPE. What the browser shows of the plugin API: the plugins, the API log, the overrides and the asset URLs. */
  pluginApi(): PluginApiInfo {
    const r = this.registry
    return {
      version: 1,
      plugins: r.plugins.map((name) => ({ name, kind: r.pluginKinds[name] ?? 'module', assets: Object.hasOwn(r.assets, name) ? `/plugins/${name}/assets/` : null })),
      log: r.log.entries as PluginApiInfo['log'],
      overrides: r.overrides,
      entries: r.entries,
    }
  }

  /** PROTOTYPE (G2). The paths under `state` that the player view removes. */
  hiddenPaths(): string[] {
    return [...this.registry.hiddenPaths]
  }

  /** PROTOTYPE (G6). The asset folder of plugin `name`, or null. */
  assetFolder(name: string): string | null {
    return Object.hasOwn(this.registry.assets, name) ? this.registry.assets[name]! : null
  }

  /** Insert the events of each engine trigger and plugin trigger right after the event that fired it. */
  private withTriggers(events: Event[], working: State, depth = 0): Event[] {
    if (depth > MAX_TRIGGER_DEPTH) throw new PluginError('triggers keep firing each other')
    const out: Event[] = []
    for (const event of events) {
      out.push(event)
      if (this.triggered.has(event)) continue
      if (event.type === GEAR_FOUND) applyGearFound(working, event)
      if (event.type === combatFrame.TOKEN_LABEL) combatFrame.applyTokenLabel(working, event)
      const answer = Object.hasOwn(ENGINE_TRIGGERS, event.type) ? ENGINE_TRIGGERS[event.type]! : undefined
      if (answer !== undefined) out.push(...this.withTriggers(answer(working, event), working, depth + 1))
      const triggers = Object.hasOwn(this.registry.triggers, event.type) ? this.registry.triggers[event.type]! : []
      for (const trigger of [...triggers, ...this.stocking(working, event)]) out.push(...this.withTriggers(trigger(working, event, this.context), working, depth + 1))
    }
    return out
  }

  /** The stocking trigger for `event` of the stocker of the event's map, or of the active map (ADR 0006). */
  private stocking(working: State, event: Event): Trigger[] {
    const mapId = event.map
    const named = stocker(working, typeof mapId === 'string' ? mapId : null)
    if (!named || !Object.hasOwn(this.registry.stockers, named)) return []
    const triggers = this.registry.stockers[named]!
    const trigger = Object.hasOwn(triggers, event.type) ? triggers[event.type] : undefined
    return trigger ? [trigger] : []
  }

  /** The confirm level from the campaign settings, or the procedure's default. A hand-edited file can hold any value. */
  confirmLevel(procedure: string): PyValue {
    return confirmLevel(this.registry, this.settingsStore, procedure)
  }

  /** A copy of the state, which the caller may change. */
  state(): State {
    return pyCopy(this.current)
  }

  /** The action buttons of the table. Before the party is placed on a map, there are none. In a fight, the plugins' actions come before the moves. */
  availableActions(): Action[] {
    const snapshot = this.state()
    if (!hasMap(snapshot)) return []
    const provided = this.registry.actionProviders.flatMap((provider) => provider(snapshot))
    const moves = moveActions(snapshot, this.doors)
    return truthy(snapshot.combat as PyValue) ? [...provided, ...moves] : [...moves, ...provided]
  }

  /** What a drop of the party token on each known or explored area of the active map would run (`routes.routes`). */
  routes(): Record<string, Route> {
    if (!hasMap(this.current) || this.current.combat) return {}
    return routes(this.current)
  }

  /** The ruleset's part of the status line: its clock text or null, and the light sources it gives a burn time for. */
  statusLine(): StatusLine {
    const clock = this.registry.clock
    return { clock: clock === null ? null : clock(this.current), light_sources: [...this.registry.lightSources] }
  }

  /** The field specs of the campaign's plugins as JSON, under `member`, `party`, `campaign` and `combat`. */
  fieldSpecs(): FieldSpecs {
    const registry = this.registry
    return {
      member: registry.memberFields.map((f) => f.asJson()),
      party: this.partyFields.map((f) => f.asJson()),
      campaign: registry.campaignFields.map((f) => f.asJson()),
      combat: registry.combatFields.map((f) => f.asJson()),
    } as unknown as FieldSpecs
  }

  /** The creation procedure's name, label and inputs, in order, or null when the ruleset marks none. */
  creationForm(): CreationForm | null {
    const name = this.registry.creationProcedure
    if (name === null) return null
    const procedure = this.registry.procedures[name]!
    return { procedure: name, label: procedure.label, inputs: inputRows(procedure) } as unknown as CreationForm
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
    return digests(skipLatest ? unseen.slice(0, -1) : unseen)
  }

  /** Mark every event so far as seen by the Referee, for example its own tool calls after its turn. */
  moveCursor(): void {
    this.current[REFEREE_CURSOR] = readHistory(this.paths).length
    writeJson(this.paths.state, this.current)
  }

  /** Add a chat message, the player's text or the Referee's narration, to the raw log and to the chat history. */
  logChat(speaker: string, text: string): void {
    appendRawText(this.paths, this.current.session, speaker, text)
    const stripped = pyStrip(text)
    if (stripped) {
      recordHistory(this.paths, this.current.session, [{ type: speaker === 'Player' ? 'player' : 'narration', text: stripped }])
    }
  }

  /** Log an out-of-character Referee note to the raw log and return its `ooc_note` event. */
  logNote(text: string): Event {
    appendRawText(this.paths, this.current.session, 'Referee (out of character)', text)
    const event: Event = { type: 'ooc_note', text }
    recordHistory(this.paths, this.current.session, [{ type: 'events', events: [event] }])
    return event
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
   * End the current session and start the next one, if the current session has a raw log. A session with no raw log
   * has had no play, so it keeps its number and this returns no events.
   */
  newSession(): Event[] {
    const session = this.current.session
    if (!existsSync(this.paths.rawLog(session))) return []
    const events: Event[] = [{ type: 'session_ended', session, text: `Session ${session} ends.` }]
    appendRawLog(this.paths, session, events)
    recordHistory(this.paths, session, [{ type: 'events', events }])
    this.current.session = session + 1
    writeJson(this.paths.state, this.current)
    writeStateNote(this.paths, this.current)
    return events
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
 * PROTOTYPE (G3). Give each mechanics card a typed list of dice groups, `{faces, results, role}`, from its free-text
 * `dice` and its flat `rolls`. The real change makes `rollDice` fill it.
 */
function addDiceGroups(events: Event[]): void {
  for (const event of events) {
    if (event.type !== 'mechanics' || Object.hasOwn(event, 'dice_groups')) continue
    const rolls = (Array.isArray(event.rolls) ? event.rolls : []) as number[]
    const text = typeof event.dice === 'string' ? event.dice : ''
    const parts = [...text.matchAll(/(\d*)d(\d+)/g)].map((m) => ({ count: m[1] ? Number(m[1]) : 1, faces: Number(m[2]) }))
    const times = /x(\d+)/.exec(text)
    const repeat = times ? Number(times[1]) : 1
    const want = parts.reduce((n, p) => n + p.count, 0) * repeat
    if (!parts.length || want !== rolls.length) continue
    const role = event.procedure === 'damage' ? 'damage' : String(event.procedure).includes('attack') ? 'attack' : null
    const groups: Record<string, unknown>[] = []
    let i = 0
    for (let r = 0; r < repeat; r++) {
      for (const p of parts) {
        groups.push({ faces: p.faces, results: rolls.slice(i, i + p.count), role })
        i += p.count
      }
    }
    event.dice_groups = groups
  }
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
 * with null, no book rule has local text. Throws `CampaignVersionError` for a state with no `version` or another
 * version, and `PluginError` for an unknown plugin.
 */
export function openCampaign(
  root: string, dice: DiceSource, factories: Record<string, PluginFactory>, rulesDir: string | null = null,
): Engine {
  const paths = new CampaignPaths(root)
  const settings = loadJson<{ plugins?: string[] }>(paths.settings)
  const registry = buildRegistry([...(settings.plugins ?? [])], factories)
  return new Engine(paths, loadState(paths), registry, dice, rulesDir)
}
