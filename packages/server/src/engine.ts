/**
 * The engine, ported from `engine.py`: the only owner of the state (ADR 0001), with `act` as the one entry point for
 * every change. The command handlers live in one module for each command family under `commands/`, and the plugins
 * of the campaign add theirs through the registry.
 *
 * The engine triggers, the stockers, the combat frame, proposals, judgment calls and the vault notes are not ported
 * yet.
 */
import type {
  Action, CampaignSettings as SettingsRows, Citation, CreationForm, FieldSpecs, MenuProcedure, RefereeSettings, Route,
  SessionCard as SessionCardFields, StatusLine,
} from '@solo-rpg/shared/protocol'
import { CampaignPaths, loadJson, loadState, writeJson } from './campaign.ts'
import type { CommandFamily } from './commands/command.ts'
import { DoorRules, type DoorProcedure as BoundDoorProcedure } from './commands/doors.ts'
import { doorCommands } from './commands/doors.ts'
import { moveActions, moveCommands } from './commands/moves.ts'
import { ActorError, PluginError, RefereeTurnError, UnknownCommandError } from './errors.ts'
import { partyFieldSpecs, startPartyGear } from './gear.ts'
import { readHistory, recordHistory } from './history.ts'
import { activeMap, area, hasMap, partyArea } from './mapstate.ts'
import { checkCards } from './outcomes.ts'
import { prepare } from './proposals.ts'
import { pyCopy, pyDict, pyRepr, pyStr, truthy, type PyDict, type PyValue } from './python.ts'
import { recordPaths } from './records.ts'
import {
  buildRegistry, CommandContext, type DoorProcedure, type PluginFactory, type Procedure, type Registry, type Target,
} from './registry.ts'
import type { DiceSource } from './rng.ts'
import { routes } from './routes.ts'
import { citeCards, TOOLKIT_RULES } from './rules.ts'
import { CampaignSettings, REFEREE_DEFAULTS } from './settings.ts'
import { ACTORS, PLAYER, REFEREE, type Actor, type Event, type State } from './state.ts'
import { appendRawLog } from './vault.ts'

export const SESSION_STARTED = 'session_started'

/** The state key of the Referee cursor: the number of chat history entries that the Referee has seen. */
export const REFEREE_CURSOR = 'referee_cursor'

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
const ENGINE_COMMANDS: CommandFamily = { ...moveCommands, ...doorCommands }

/** The most triggers that can fire one another in a chain before the engine refuses the command. */
const MAX_TRIGGER_DEPTH = 8

// TODO(#154): move these outcome lists to the ports of `edits.py`, `fieldedits.py` and `mapmake.py`.
const TOOLKIT_OUTCOMES: [string, Record<string, PyValue>[]][] = [
  ['edit', [{ id: 'edit', label: 'Referee edit', tone: 'mixed' }]],
  ['set_field', [{ id: 'edit', label: 'Player edit', tone: 'mixed' }]],
  ['place_party', [{ id: 'placed', label: 'Party placed', tone: 'mixed' }]],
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
  private readonly partyFields
  /** The server sets this while a Referee turn runs or waits to run. The engine then refuses player commands. */
  refereeTurnRunning = false

  constructor(paths: CampaignPaths, state: State, registry: Registry, dice: DiceSource) {
    this.paths = paths
    this.dice = dice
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
    state.proposals ??= { pending: [], next_id: 1 }
    state.judgments ??= { pending: [], next_id: 1 }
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
   * actor; the engine never reads it from the command. The state, the raw log and the chat history change only if
   * the command succeeds.
   */
  act(command: Record<string, unknown>, actor: string = PLAYER): Event[] {
    if (!(ACTORS as readonly string[]).includes(actor)) {
      throw new ActorError(`actor must be one of ${ACTORS.join(', ')}, got ${pyRepr(actor)}`)
    }
    if (actor === PLAYER && this.refereeTurnRunning) throw new RefereeTurnError('the Referee is taking its turn; wait for it to finish')
    const working = pyCopy(this.current)
    const events = this.withTriggers(this.command(working, command, actor as Actor), working)
    // TODO(#156): add the events of the combat frame sweep here.
    checkCards(this.registry.outcomes, events as Record<string, PyValue>[])
    citeCards(this.registry.rules, this.registry.cardRules, events as Record<string, PyValue>[])
    this.current = working
    writeJson(this.paths.state, this.current)
    appendRawLog(this.paths, this.current.session, events)
    if (events.length) recordHistory(this.paths, this.current.session, [{ type: 'events', events }])
    return events
  }

  private command(working: State, command: Record<string, unknown>, actor: Actor): Event[] {
    const kind = command.type
    if (typeof kind === 'string' && Object.hasOwn(ACTOR_COMMANDS, kind) && ACTOR_COMMANDS[kind] !== actor) {
      throw new ActorError(`only the ${ACTOR_COMMANDS[kind]} can send '${kind}'`)
    }
    if (kind === 'procedure') {
      const procedure = this.procedure(command.name, actor)
      const raw = truthy(command.inputs as PyValue) ? (command.inputs as Record<string, PyValue>) : {}
      const [inputs, target] = prepare(this.registry, procedure, working, raw, PLAYER, this.context)
      return this.runProcedure(working, procedure, inputs, target)
    }
    const builtin = typeof kind === 'string' && Object.hasOwn(ENGINE_COMMANDS, kind) ? ENGINE_COMMANDS[kind] : undefined
    if (builtin !== undefined) return builtin({ state: working, command, actor, registry: this.registry, doors: this.doors })
    const type = Object.hasOwn(command, 'type') ? command.type : ''
    const handler = typeof type === 'string' && Object.hasOwn(this.registry.commands, type) ? this.registry.commands[type] : undefined
    if (handler === undefined) throw new UnknownCommandError(`no plugin handles command '${pyStr(command.type)}'`)
    const starters = this.registry.commandStarters[type as string]!
    if (!starters.includes(actor)) throw new ActorError(`only the ${starters.join(' or ')} can send '${pyStr(kind)}'`)
    return handler(working, command, this.context)
  }

  /** Insert the events of each plugin trigger right after the event that fired it. */
  private withTriggers(events: Event[], working: State, depth = 0): Event[] {
    if (depth > MAX_TRIGGER_DEPTH) throw new PluginError('triggers keep firing each other')
    const out: Event[] = []
    for (const event of events) {
      out.push(event)
      // TODO(#154, #155, #156, #157): run the engine triggers, the gear and token label events, and the stockers here.
      const triggers = Object.hasOwn(this.registry.triggers, event.type) ? this.registry.triggers[event.type]! : []
      for (const trigger of triggers) out.push(...this.withTriggers(trigger(working, event, this.context), working, depth + 1))
    }
    return out
  }

  /** The registered procedure `name`. With `actor`, refuse it unless the actor is one of its starters. */
  private procedure(name: unknown, actor: Actor | null = null): Procedure {
    const key = truthy(name as PyValue) ? name : ''
    const procedure = typeof key === 'string' && Object.hasOwn(this.registry.procedures, key) ? this.registry.procedures[key] : undefined
    if (procedure === undefined) throw new UnknownCommandError(`no plugin registers procedure '${pyStr(name)}'`)
    if (actor !== null && !procedure.starters.includes(actor)) {
      throw new ActorError(`only the ${procedure.starters.join(' or ')} can start '${procedure.label}'`)
    }
    return procedure
  }

  /**
   * Run a procedure. Only a mechanics card whose `procedure` is the name of this procedure gets the target; a card
   * that sets its own target keeps the keys it sets.
   */
  private runProcedure(working: State, procedure: Procedure, inputs: PyDict<PyValue>, target: Target | null): Event[] {
    const command: Record<string, unknown> = { type: 'procedure', name: procedure.name, inputs }
    const given = target === null ? null : pyDict<PyValue>([['value', target.value], ['source', target.source]])
    if (given !== null) command.target = given
    const events = procedure.handler(working, command, this.context)
    if (given !== null) {
      for (const event of events) {
        if (event.type !== 'mechanics' || event.procedure !== procedure.name) continue
        const own = (event.target ?? pyDict()) as PyDict<PyValue>
        event.target = pyDict([...Object.entries(given), ...Object.entries(own)])
      }
    }
    // TODO(#153): raise the judgment call of a handler whose last event is a `judgment_request`.
    return events
  }

  /** The confirm level from the campaign settings, or the procedure's default. A hand-edited file can hold any value. */
  confirmLevel(procedure: string): PyValue {
    return this.settingsStore.get('confirm', procedure, this.procedure(procedure).confirm)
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

  /** The markdown that each plugin adds to the Referee's system prompt, in plugin order. */
  refereeGuides(): string[] {
    return [...this.registry.refereeGuides]
  }

  /** The citation of every rule in the rule index, by key. */
  ruleCitations(): Record<string, Citation> {
    return pyDict(Object.entries(this.registry.rules).map(([key, rule]) => [key, rule.cite()])) as unknown as Record<string, Citation>
  }

  /** Who decides a judgment call category, from the campaign settings: "ask" (the player, the default) or "referee". */
  judgmentOwner(category: string): PyValue {
    return this.settingsStore.get('judgment', category, 'ask')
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

/**
 * Load the campaign folder `root` and register the plugins its `campaign.json` names. Throws `CampaignVersionError`
 * for a state with no `version` or another version, and `PluginError` for an unknown plugin.
 */
export function openCampaign(root: string, dice: DiceSource, factories: Record<string, PluginFactory>): Engine {
  const paths = new CampaignPaths(root)
  const settings = loadJson<{ plugins?: string[] }>(paths.settings)
  const registry = buildRegistry([...(settings.plugins ?? [])], factories)
  return new Engine(paths, loadState(paths), registry, dice)
}
