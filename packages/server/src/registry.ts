/**
 * The plugin registry, ported from `registry.py`: what each plugin of a campaign adds to the engine (ADR 0009).
 * `buildRegistry` registers the named plugins in order; discovery is explicit, and an unknown name fails. Each name
 * that a plugin registers carries its plugin prefix, and no name is registered twice (ADR 0016).
 */
import type { Action, CreationForm } from '@solo-rpg/shared/protocol'
import { FieldSpec, parseFields, type FieldSpecData } from './fields.ts'
import { PluginError } from './errors.ts'
import {
  BROADCAST, ENGINE_EVENTS, ONE_RESPONDER, type BroadcastEventName, type EngineEvent, type EventKind, type OneResponderEventName,
  type PluginEventName,
} from './events.ts'
import { ENGINE_ITEM_KINDS, ItemKinds, type ItemCatalogue, type ItemKindData } from './item-kinds.ts'
import { parseOutcomes, type Outcome, type OutcomeSpec } from './outcomes.ts'
import { byCodePoint, isWholeNumber, pyCopy, pyDict, pyGet, pyStr, pyTupleRepr, truthy, type PyDict, type PyValue } from './python.ts'
import { Rule, parseRules, type RuleSpecData } from './rules.ts'
import { ACTORS, PLAYER, REFEREE, type Actor, type Event, type Member, type State } from './state.ts'
import type { DiceSource } from './rng.ts'
import type { CampaignSettings } from './settings.ts'
import { parseTimeUnits, passTime, setTime, TIME_SET, type PassOptions, type TimeUnit, type TimeUnitData } from './time.ts'

export { ACTORS, PLAYER, REFEREE }
export type { Actor }

/** The keys the engine owns on every combat row (`combat.ts`). */
export const COMBAT_FRAME_COLUMNS = ['id', 'name', 'token', 'out'] as const

/** A map fact that a plugin reads, with the value it has on a map that does not set it. */
export class MapFact {
  /** The value of the fact on a map that does not set it. */
  readonly default: PyValue
  readonly key: string
  readonly plugin: string
  readonly description: string
  /** The least value of a fact that holds a whole number, or null for a fact that takes any value. */
  readonly min: number | null

  constructor(key: string, default_: PyValue, plugin: string, description = '', min: number | null = null) {
    this.key = key
    this.default = default_
    this.plugin = plugin
    this.description = description
    this.min = min
  }

  /** Whether the fact can hold `value`. */
  allows(value: unknown): boolean {
    return this.min === null || (isWholeNumber(value) && value >= this.min)
  }
}

/** What a plugin command handler runs with: the dice, the campaign settings store, the declared map facts and the time units. */
export class CommandContext {
  readonly dice: DiceSource
  /** The campaign settings store, for plugin code that reads a setting it registered. */
  readonly settings: CampaignSettings
  /** The declared map facts by key. */
  readonly mapFacts: Record<string, MapFact>
  /** The ruleset's time units, or none. */
  readonly timeUnits: readonly TimeUnit[]
  /**
   * False when the server runs no Referee for the campaign (`solo-harness serve --referee none`). A plugin then asks
   * the player, with a judgment call that has no suggestion, what it would ask the Referee.
   */
  readonly refereeRuns: boolean

  constructor(
    dice: DiceSource, settings: CampaignSettings, mapFacts: Record<string, MapFact> = {}, timeUnits: readonly TimeUnit[] = [],
    refereeRuns = true,
  ) {
    this.dice = dice
    this.settings = settings
    this.mapFacts = mapFacts
    this.timeUnits = timeUnits
    this.refereeRuns = refereeRuns
  }

  /** Move engine time forward by `seconds` and return the `time_passed` event, which the caller emits (`time.ts`). */
  passTime(state: State, seconds: number, options: PassOptions = {}): Event {
    return passTime(state, seconds, this.timeUnits, options)
  }

  /** Put engine time at `time` seconds and return the `time_set` event, which the caller emits (`time.ts`). */
  setTime(state: State, time: number): Event {
    return setTime(state, time, this.timeUnits)
  }

  /**
   * The value of map fact `key` on the active map, or its declared default when the map does not set it. A map with
   * a fact set to null keeps null. Throws `PluginError` for a key that no plugin declared.
   */
  fact(state: State, key: string): PyValue {
    const declared = pyGet(this.mapFacts, key)
    if (declared === undefined) throw new PluginError(`no plugin declares the map fact '${key}'`)
    const active = state.active_map
    const facts = active === null || active === undefined ? {} : ((pyGet(state.maps, active) ?? {}) as { facts?: Record<string, PyValue> }).facts ?? {}
    return pyCopy(Object.hasOwn(facts, key) ? facts[key]! : declared.default)
  }
}

/** Takes a working copy of the state, the command and the context, and returns the events. */
export type CommandHandler = (state: State, command: Record<string, unknown>, ctx: CommandContext) => Event[]

export type ActionProvider = (state: State) => Action[]

/** Gives the parts of the creation form beside the inputs of the procedure. */
export type CreationFormState = (state: State) => Pick<CreationForm, 'roll' | 'allowed' | 'typed'>

/** Confirm level of a procedure that runs without asking the player. */
export const AUTO = 'auto'
/** Confirm level of a procedure that the Referee must propose for the player to answer. */
export const CONFIRM = 'confirm'
export const CONFIRM_LEVELS = [AUTO, CONFIRM] as const

/** A target number: `{value, source}`, where `source` names where it came from. */
export interface Target {
  value: number
  source: string
  editable?: boolean
}

/** Takes the state, the checked inputs of a procedure and the context, and returns a target from plugin data or null. */
export type TargetSource = (state: State, inputs: PyDict<PyValue>, ctx: CommandContext) => Target | null

/** Runs after a broadcast event of the type it was registered for, inside the same transaction as its command. */
export type Trigger<E = Event> = (state: State, event: E, ctx: CommandContext) => Event[]

/** Answers a one-responder event of the type it was registered for, inside the same transaction as its command. */
export type Responder<E = Event> = (state: State, event: E, ctx: CommandContext) => Event[]

/** A declared event: its kind, one line of documentation, and the plugin that declared it, or null for the engine. */
export interface EventDeclaration {
  kind: EventKind
  doc: string
  plugin: string | null
}

/** A trigger or a responder with its event and the plugin that registered it, or null outside a plugin. */
interface Registered<H> {
  event: string
  owner: string | null
  handler: H
}

/** Takes the state and the `moved` event that a step of the party token would emit, before the step, and returns
 *  the reason that the step cannot happen, or null to let it pass. */
export type MoveBlock = (state: State, moved: Event) => string | null

/** Takes the working state, the door try and the context, and returns whether the door gives way, and the events. */
export type DoorHandler = (state: State, attempt: Record<string, unknown>, ctx: CommandContext) => [boolean, Event[]]

export const DOOR_PROCEDURE_STATES = ['closed', 'locked'] as const

/** A rule of the ruleset for a closed or a locked door (ADR 0006). */
export interface DoorProcedure {
  name: string
  handler: DoorHandler
  label: string
}

/** What the engine gives a `make` procedure of a generator (ADR 0006). */
export interface MakeRequest {
  /** The checked parameters, with the defaults of the schema filled in. */
  params: PyDict<PyValue>
  /** The map facts of the new map: each declared default, then the facts that `make_map` names. */
  facts: PyDict<PyValue>
  /** The campaign settings store, or null for a maker that runs with no campaign. */
  settings: CampaignSettings | null
  dice: DiceSource
}

/** Returns `{"map": a whole map in the save format of `mapstate`, "entrance": area id}`, which the engine stores hidden. */
export type MakeHandler = (request: MakeRequest) => Record<string, unknown>

export const MAKE_PARAM_TYPES = ['integer', 'boolean', 'string'] as const

/** A `make` procedure of a generator: it makes a whole map from the generator's tables (ADR 0006). */
export interface MakeProcedure {
  plugin: string
  name: string
  handler: MakeHandler
  label: string
  /** Parameter name to spec: `type` (one of `MAKE_PARAM_TYPES`), `label`, and optional `choices` and `default`. */
  params: PyDict<PyDict<PyValue>>
}

/** Gives the value of a derived member field. The engine puts it on each member when the campaign opens, after every command and after a change of a plugin setting. */
export type DerivedField = (state: State, member: Member, ctx: CommandContext) => PyValue

/** Builds the value of a state key that is missing, from the state loaded so far. */
export type StateDefault = (state: State) => unknown

/**
 * Changes the browser copy of a plugin's data in place, to take out what the Referee keeps secret or to add what a
 * plugin panel shows. `state` is the whole copy.
 */
export type PlayerView = (data: unknown, state: State) => void

/** Changes the Referee's copy of a plugin's data in place, to take out what it must not know now. `state` is the whole copy. */
export type RefereeView = (data: unknown, state: State) => void

/** A section of `State.md`: the text of its `##` heading, and its Markdown body. */
export interface StateNote {
  heading: string
  body: string
}

/** Builds a plugin's section of `State.md` from the engine state, or null for none. */
export type StateNoteSection = (state: State) => StateNote | null

/**
 * The spec of one input of a procedure: `type`, `label`, and optional `choices` and `default`. `type` is `string`,
 * `text`, `integer` or `member`. A `member` input takes a member id, and the engine refuses any other value.
 */
export type InputSpec = Record<string, PyValue>

/** The `type` of a procedure input that takes a member id. */
export const MEMBER_INPUT = 'member'

/** A named sequence of rule steps. Run it with `{type: "procedure", name}`. */
export class Procedure {
  readonly name: string
  readonly handler: CommandHandler
  /** The default confirm level. The campaign settings can change it. */
  readonly confirm: string
  readonly label: string
  /** Input name to spec, in order. An input with no `default` is required. */
  readonly inputs: PyDict<InputSpec>
  /** True when the procedure rolls against a target number. The handler gets it as `command.target`. */
  readonly target: boolean
  /** The judgment call categories the procedure can raise. */
  readonly judgmentCategories: readonly string[]
  /** The actors that can start the procedure: `player`, `referee`, or both. */
  readonly starters: readonly Actor[]
  /** The outcomes its own mechanics card can name, in order. */
  readonly outcomes: readonly Outcome[]
  /** Gives the target number from plugin data. With none, or when it gives null, the target is a proposal input. */
  readonly targetSource: TargetSource | null

  constructor(
    name: string,
    handler: CommandHandler,
    confirm: string,
    label: string,
    inputs: PyDict<InputSpec>,
    target = false,
    judgmentCategories: readonly string[] = [],
    starters: readonly Actor[] = ACTORS,
    outcomes: readonly Outcome[] = [],
    targetSource: TargetSource | null = null,
  ) {
    this.name = name
    this.handler = handler
    this.confirm = confirm
    this.label = label
    this.inputs = inputs
    this.target = target
    this.judgmentCategories = judgmentCategories
    this.starters = starters
    this.outcomes = outcomes
    this.targetSource = targetSource
  }
}

/** A plugin of a campaign. A plugin may also have `campaignSettings`, `section -> key -> value`, which a new
 *  campaign starts with, and `hidden: true`, which leaves it out of the plugin lists of the Main menu. */
export interface Plugin {
  name: string
  kind: 'ruleset' | 'module'
  hidden?: boolean
  /** The settings a new campaign starts with, `section -> key -> value`. */
  campaignSettings?: Record<string, Record<string, unknown>>
  register(registry: Registry): void
}

/** Gives the ruleset's clock text for the status line, for example "turn 3", from the engine time in seconds. */
export type Clock = (time: number) => string

/** Builds a plugin. Bind any paths the plugin needs (a data folder) when you make the factory. */
export type PluginFactory = () => Plugin

/** One campaign setting of the settings menu, as `addSetting` registered it. */
export interface SettingSpec {
  section: string
  key: string
  label: string
  choices: string[]
  default: string
}

export interface ProcedureOptions {
  label?: string
  inputs?: PyDict<InputSpec>
  target?: boolean
  judgmentCategories?: readonly string[]
  starters?: readonly Actor[]
  outcomes?: OutcomeSpec[]
  rule?: string
  targetSource?: TargetSource
}

/**
 * What the Referee sees of a plugin command that it can start, as a Referee tool: the tool description, the JSON
 * Schema of the command fields (an object schema with `properties`, and no property `type`), and the label that the
 * chat shows while the tool runs.
 */
export interface CommandTool {
  description: string
  inputs: Record<string, unknown>
  label?: string
}

export interface DoorProcedureOptions {
  label?: string
  outcomes?: OutcomeSpec[]
  rule?: string
}

export interface MakeProcedureOptions {
  label?: string
  params?: PyDict<PyDict<PyValue>>
}

/** What each plugin of a campaign adds to the engine. */
/** The key of a `make` procedure in `Registry.makeProcedures`: one for each pair, as Python's tuple key is. */
function makeProcedureKey(plugin: string, name: string): string {
  return JSON.stringify([plugin, name])
}

/** A plugin name: lower-case letters, digits and `_`, so it can prefix a name and a Referee tool name. */
const PLUGIN_NAME = /^[a-z0-9_]+$/

export class Registry {
  plugins: string[] = []
  /** The plugin whose `register` runs now. Outside one (the engine, a test), names stay bare and are not checked. */
  private owner: string | null = null
  /** The kind of each plugin, by name. */
  private readonly kinds = new Map<string, Plugin['kind']>()
  /** The triggers in registration order. */
  private readonly triggerList: Registered<Trigger>[] = []
  /** The responder of each one-responder event that has one. */
  private readonly responders = new Map<string, Registered<Responder>>()
  /** The engine events and the events that the plugins declare, by name. */
  events: PyDict<EventDeclaration> = pyDict(
    Object.entries(ENGINE_EVENTS).map(([name, { kind, doc }]) => [name, { kind, doc, plugin: null }]),
  )
  commands: PyDict<CommandHandler> = pyDict()
  commandStarters: PyDict<readonly Actor[]> = pyDict()
  /** The Referee tool of each plugin command that the Referee can start, by command type. */
  commandTools: PyDict<CommandTool> = pyDict()
  actionProviders: ActionProvider[] = []
  refereeGuides: string[] = []
  procedures: PyDict<Procedure> = pyDict()
  stateDefaults: PyDict<StateDefault> = pyDict()
  playerViews: PyDict<PlayerView> = pyDict()
  refereeViews: PyDict<RefereeView> = pyDict()
  stateNoteSections: PyDict<StateNoteSection> = pyDict()
  moveBlocks: MoveBlock[] = []
  settings: SettingSpec[] = []
  judgmentCategories: PyDict<string> = pyDict()
  memberFields: FieldSpec[] = []
  /** How the ruleset derives each of its derived member fields, by key. */
  derivedFields: Record<string, DerivedField> = {}
  partyFields: FieldSpec[] = []
  campaignFields: FieldSpec[] = []
  /** The ruleset's coins as `[key, label]` pairs, in order: the parts of `state.party.coins`. */
  coins: [string, string][] = []
  /** The ruleset's item kinds, or the one engine kind when it declares none. */
  itemKinds: ItemKinds = ENGINE_ITEM_KINDS
  /** The names of the items that a new campaign holds in the party gear. */
  startingGear: readonly string[] = []
  /** The highest character level of the ruleset, or null when it states none. */
  highestLevel: number | null = null
  /** The ruleset's columns of a combat row. Each is `derived`: only the Referee changes a foe, with `edit`. */
  combatFields: FieldSpec[] = []
  creationProcedure: string | null = null
  creationFormState: CreationFormState = () => ({})
  clock: Clock | null = null
  /** The ruleset's time units in the order it declared them, or none. */
  timeUnits: TimeUnit[] = []
  /** The names of the light sources the ruleset gives a burn time for, in the order the light editor offers them. */
  lightSources: string[] = []
  private lightUnitKey: string | null = null
  mapFacts: PyDict<MapFact> = pyDict()
  doorProcedures: Partial<Record<'closed' | 'locked', PyDict<DoorProcedure>>> = {}
  /** The `make` procedures of the modules, keyed by `makeProcedureKey` of the plugin and the procedure. */
  makeProcedures = new Map<string, MakeProcedure>()
  /** The stocking triggers of each stocker, by plugin name and then by event type. */
  stockers: PyDict<PyDict<Trigger>> = pyDict()
  /** Card `procedure` name to its outcomes in order, for procedures and for steps added with `addOutcomes`. */
  outcomes: PyDict<Outcome[]> = pyDict()
  /** The rule index of every plugin, by key. */
  rules: PyDict<Rule> = pyDict()
  /** Card `procedure` name to the rule key that its card cites when the card names none. */
  cardRules: PyDict<string> = pyDict()

  /**
   * Run the registration of `plugin`. Each name it registers must carry its prefix, `<plugin>.<name>` (ADR 0016).
   * Throws `PluginError` for a plugin name with anything but lower-case letters, digits and `_`.
   */
  addPlugin(plugin: Plugin): void {
    if (!PLUGIN_NAME.test(plugin.name)) {
      throw new PluginError(`plugin name '${plugin.name}' must have only lower-case letters, digits and _`)
    }
    const before = new Set(Object.keys(this.rules))
    this.kinds.set(plugin.name, plugin.kind)
    this.owner = plugin.name
    try {
      plugin.register(this)
    } finally {
      this.owner = null
    }
    this.plugins.push(plugin.name)
    for (const key of Object.keys(this.rules)) {
      if (!before.has(key)) this.rules[key] = withPlugin(this.rules[key]!, plugin.name)
    }
  }

  /** Refuse `name` unless it carries the prefix of the plugin that registers it now. */
  private checkPrefix(what: string, name: string): void {
    const owner = this.owner
    if (owner === null) return
    if (!name.startsWith(`${owner}.`) || name.length === owner.length + 1) {
      throw new PluginError(`${what} '${name}' needs the prefix '${owner}.' of the plugin that registers it`)
    }
  }

  /**
   * Register a command type with the actors that can send it. A plugin command that the Referee can start needs
   * `tool`, which makes it the Referee tool `<plugin>-<name>`; the registry throws `PluginError` without one.
   */
  addCommand(commandType: string, handler: CommandHandler, starters: readonly Actor[] = ACTORS, tool?: CommandTool): void {
    this.checkPrefix('command', commandType)
    const checked = checkStarters(`command '${commandType}'`, starters)
    const refereeTool = this.owner !== null && checked.includes(REFEREE) ? checkTool(commandType, tool) : null
    if (Object.hasOwn(this.commands, commandType)) {
      throw new PluginError(`command '${commandType}' is already registered`)
    }
    this.commands[commandType] = handler
    this.commandStarters[commandType] = checked
    if (refereeTool !== null) this.commandTools[commandType] = refereeTool
  }

  addActionProvider(provider: ActionProvider): void {
    this.actionProviders.push(provider)
  }

  /** Add markdown to the Referee's system prompt, in plugin order. */
  addRefereeGuide(markdown: string): void {
    this.refereeGuides.push(markdown)
  }

  /**
   * Register a procedure with its default confirm level, its inputs, whether it needs a target number, the judgment
   * call categories it can raise, and the actors that can start it.
   *
   * `outcomes` lists `{id, label, tone}` in order: what its mechanics card can name. A procedure that shows no card
   * of its own registers none. `rule` is the key that its card cites. `targetSource` gives the target number of a
   * procedure with `target` from plugin data.
   */
  addProcedure(
    name: string,
    handler: CommandHandler,
    confirm: string = AUTO,
    {
      label = '', inputs, target = false, judgmentCategories = [], starters = ACTORS, outcomes = [], rule, targetSource,
    }: ProcedureOptions = {},
  ): void {
    this.checkPrefix('procedure', name)
    if (Object.hasOwn(this.procedures, name)) throw new PluginError(`procedure '${name}' is already registered`)
    if (!(CONFIRM_LEVELS as readonly string[]).includes(confirm)) {
      throw new PluginError(`procedure '${name}': confirm level '${confirm}' is not one of ${pyTupleRepr(CONFIRM_LEVELS)}`)
    }
    if (targetSource !== undefined && !target) throw new PluginError(`procedure '${name}': a target source needs target: true`)
    const parsed = truthy(outcomes) ? parseOutcomes(name, outcomes) : []
    this.procedures[name] = new Procedure(
      name, handler, confirm, label || name, pyDict(Object.entries(inputs ?? pyDict())), target, judgmentCategories,
      checkStarters(`procedure '${name}'`, starters), parsed, targetSource ?? null,
    )
    if (parsed.length) this.keepOutcomes(name, parsed)
    if (rule !== undefined) this.cardRules[name] = rule
  }

  /**
   * Register the outcomes of the cards whose `procedure` is `name`, `{id, label, tone}` in order.
   *
   * `addProcedure` calls it for a procedure. A plugin calls it directly for a roll that is a step of other rules and
   * that nobody runs on its own, for example damage or a wandering check. `rule` is the key that those cards cite.
   */
  addOutcomes(name: string, outcomes: OutcomeSpec[], rule?: string): void {
    this.checkPrefix('card name', name)
    this.keepOutcomes(name, parseOutcomes(name, outcomes))
    if (rule !== undefined) this.cardRules[name] = rule
  }

  /**
   * Add rules to the rule index, `key -> {book, section, pages, file, heading, about?, uses?}`.
   *
   * `rules.ts` describes a spec. The index holds names and page numbers, never book text. A plugin whose book license
   * lets it ship the text gives `textDir`, the folder of its bundled rule text, and each `file` is read from there in
   * place of the rules library (ADR 0020).
   */
  addRules(specs: PyDict<RuleSpecData>, textDir?: string): void {
    const parsed = parseRules(specs, textDir ?? null)
    for (const key of Object.keys(parsed)) {
      this.checkPrefix('rule', key)
      if (Object.hasOwn(this.rules, key)) throw new PluginError(`rule '${key}' is already in the rule index`)
    }
    for (const [key, rule] of Object.entries(parsed)) this.rules[key] = rule
  }

  /** Refuse a procedure, a card name or a toolkit rule that cites a key that no rule index holds. */
  checkCitations(): void {
    const cited: [string, string][] = Object.entries(this.cardRules).map(([name, key]) => [`'${name}'`, key])
    for (const rule of Object.values(this.rules)) {
      for (const key of rule.uses) cited.push([`rule '${rule.key}'`, key])
    }
    for (const [who, key] of cited) {
      if (!Object.hasOwn(this.rules, key)) throw new PluginError(`${who} cites rule '${key}', which no rule index holds`)
    }
  }

  private keepOutcomes(name: string, outcomes: Outcome[]): void {
    if (Object.hasOwn(this.outcomes, name)) throw new PluginError(`outcomes of '${name}' are already registered`)
    this.outcomes[name] = outcomes
  }

  /**
   * Mark the registered procedure `name` as the one that makes a character. `formState` adds the roll, the allowed
   * choices and the numbers to type in to its form. Only the ruleset calls it, once.
   */
  setCreationProcedure(plugin: Plugin, name: string, formState?: CreationFormState): void {
    requireRuleset(plugin, 'the creation procedure', 'marks')
    if (this.creationProcedure !== null) {
      throw new PluginError(`the creation procedure is already '${this.creationProcedure}'`)
    }
    if (!Object.hasOwn(this.procedures, name)) {
      throw new PluginError(`no procedure '${name}' to mark as the creation procedure`)
    }
    this.creationProcedure = name
    if (formState) this.creationFormState = formState
  }

  /** Give the clock text of the status line. Only the ruleset calls it, once. */
  setClock(plugin: Plugin, clock: Clock): void {
    requireRuleset(plugin, 'the clock', 'sets')
    if (this.clock !== null) throw new PluginError('the clock is already set')
    this.clock = clock
  }

  /**
   * Declare the time units, `key -> {label, seconds, plural?}`, for example `{"turn": {"label": "dungeon turn",
   * "seconds": 600}}` (ADR 0013). Only the ruleset calls it, once.
   */
  setTimeUnits(plugin: Plugin, units: PyDict<TimeUnitData>): void {
    requireRuleset(plugin, 'the time units', 'declares')
    if (this.timeUnits.length) throw new PluginError('the time units are already declared')
    this.timeUnits = parseTimeUnits(units)
  }

  /**
   * Name the light sources the ruleset answers `light_requested` for, and the key of the time unit that the screens
   * show their time left in. Only the ruleset calls it, once.
   */
  setLightSources(plugin: Plugin, names: readonly PyValue[], unit: string): void {
    requireRuleset(plugin, 'the light sources', 'names')
    if (this.lightSources.length) throw new PluginError('the light sources are already named')
    this.lightSources = names.map((n) => pyStr(n))
    this.lightUnitKey = unit
  }

  /** The time unit that the screens show the time left of a light source in, or null with no light sources. Throws `PluginError` when the ruleset declares no such unit. */
  get lightUnit(): TimeUnit | null {
    if (this.lightUnitKey === null) return null
    const unit = this.timeUnits.find((u) => u.key === this.lightUnitKey)
    if (unit === undefined) {
      throw new PluginError(`the light sources show their time in '${this.lightUnitKey}', which is not a time unit of the ruleset`)
    }
    return unit
  }

  /** Register a campaign setting with a fixed list of choices. The player changes it in the settings menu. */
  addSetting(section: string, key: string, label: string, choices: string[], default_: string): void {
    if (this.owner !== null && section !== this.owner) {
      throw new PluginError(`setting '${section}.${key}' needs the section '${this.owner}' of the plugin that registers it`)
    }
    if (this.findSetting(section, key) !== undefined) {
      throw new PluginError(`setting '${section}.${key}' is already registered`)
    }
    if (!choices.includes(default_)) {
      throw new PluginError(`setting '${section}.${key}': default '${default_}' is not one of its choices`)
    }
    this.settings.push({ section, key, label, choices: [...choices], default: default_ })
  }

  findSetting(section: string, key: string): SettingSpec | undefined {
    return this.settings.find((s) => s.section === section && s.key === key)
  }

  /** Name a category of judgment call. The campaign settings give each category an owner. */
  addJudgmentCategory(name: string, label: string): void {
    this.checkPrefix('judgment category', name)
    if (Object.hasOwn(this.judgmentCategories, name)) {
      throw new PluginError(`judgment category '${name}' is already registered`)
    }
    this.judgmentCategories[name] = label
  }

  /** Describe the fields of a party member, the character sheet, and how the ruleset derives some of them. Only the ruleset calls it, once. */
  addMemberFields(plugin: Plugin, specs: PyDict<FieldSpecData>, derived: Record<string, DerivedField> = {}): void {
    requireRuleset(plugin, 'member fields')
    if (this.memberFields.length) throw new PluginError('member fields are already registered')
    this.memberFields = parseFields(specs)
    this.derivedFields = derived
  }

  /** Describe the fields of `state.party`. Only the ruleset calls it, once. */
  addPartyFields(plugin: Plugin, specs: PyDict<FieldSpecData>): void {
    requireRuleset(plugin, 'party fields')
    if (this.partyFields.length) throw new PluginError('party fields are already registered')
    this.partyFields = parseFields(specs)
  }

  /** Name the party coins, `key -> label` in display order, for example `{"gp": "Gold"}`. Only the ruleset calls it, once. */
  setCoins(plugin: Plugin, coins: PyDict<string>): void {
    requireRuleset(plugin, 'the party coins', 'names')
    if (this.coins.length) throw new PluginError('the party coins are already named')
    if (!truthy(coins)) throw new PluginError('the party coins need at least one coin')
    this.coins = Object.entries(coins).map(([key, label]) => [pyStr(key), pyStr(label)])
  }

  /**
   * Declare the item kinds, `key -> {label, fields?}` in the order the sheet offers them, the kind of an item that
   * names none, and the item catalogue, which gives such an item its kind and data by its name. `item-kinds.ts`
   * describes a kind. Only the ruleset calls it, once.
   */
  setItemKinds(plugin: Plugin, kinds: PyDict<ItemKindData>, defaultKind: string, catalogue?: ItemCatalogue): void {
    requireRuleset(plugin, 'the item kinds', 'declares')
    if (this.itemKinds !== ENGINE_ITEM_KINDS) throw new PluginError('the item kinds are already declared')
    this.itemKinds = ItemKinds.parse(kinds, defaultKind, catalogue)
  }

  /** Name the items that a new campaign holds in the party gear, one of each. Only the ruleset calls it. */
  setStartingGear(plugin: Plugin, names: readonly string[]): void {
    requireRuleset(plugin, 'the starting gear', 'names')
    this.startingGear = names
  }

  /** State the highest character level of the rules. Only the ruleset calls it. */
  setHighestLevel(plugin: Plugin, level: number): void {
    requireRuleset(plugin, 'the highest level', 'states')
    this.highestLevel = level
  }

  /** Describe fields that `plugin` keeps under `state[plugin.name]`. Any plugin can call it. */
  addCampaignFields(plugin: Plugin, specs: PyDict<FieldSpecData>): void {
    this.campaignFields.push(...parseFields(specs, plugin.name))
  }

  /**
   * Declare map fact `key`, which `plugin` reads with `CommandContext.fact`, and its value on a map that does not
   * set it. With `min`, the engine refuses to set the fact to anything but a whole number of `min` or more.
   */
  addMapFact(plugin: Plugin, key: string, default_: PyValue, description = '', min: number | null = null): void {
    this.checkPrefix('map fact', key)
    const known = pyGet(this.mapFacts, key)
    if (known !== undefined) throw new PluginError(`map fact '${key}' is already declared by '${known.plugin}'`)
    this.mapFacts[key] = new MapFact(key, pyCopy(default_), plugin.name, description, min)
  }

  /** Each value of `facts` that its declared map fact cannot hold, in words the Referee can act on. */
  factProblems(facts: Readonly<Record<string, unknown>>): string[] {
    return Object.values(this.mapFacts)
      .filter((fact) => Object.hasOwn(facts, fact.key) && !fact.allows(facts[fact.key]))
      .map((fact) => `the map fact ${fact.key} must be a whole number of ${fact.min} or more, got ${JSON.stringify(facts[fact.key])}`)
  }

  /**
   * Describe the columns that the ruleset adds to each row of `state.combat.rows`. Only the ruleset calls it, once.
   *
   * `specs` is `key -> list sub-field spec` in column order, with no `edit`.
   */
  addCombatFields(plugin: Plugin, specs: PyDict<FieldSpecData>): void {
    requireRuleset(plugin, 'combat fields')
    if (this.combatFields.length) throw new PluginError('combat fields are already registered')
    const reserved = Object.keys(specs).filter((key) => (COMBAT_FRAME_COLUMNS as readonly string[]).includes(key))
    if (reserved.length) {
      throw new PluginError(`combat field '${reserved[0]}' is a column of the engine's combat frame`)
    }
    const fields = pyDict<FieldSpecData>([['id', { type: 'string', label: 'Id' }], ...Object.entries(specs)])
    const row: FieldSpecData = { type: 'list', label: 'Foes', edit: 'derived', row_key: 'id', fields }
    const [rows] = parseFields(pyDict([['rows', row]]))
    this.combatFields = rows!.fields.slice(1)
  }

  /**
   * Declare the event `name` of the plugin that registers it, with its kind and one line of documentation. The name
   * carries the plugin prefix.
   */
  addEvent(name: PluginEventName, kind: EventKind, doc: string): void {
    this.checkPrefix('event', name)
    const known = pyGet(this.events, name)
    if (known !== undefined) throw new PluginError(`event '${name}' is already declared by ${known.plugin === null ? 'the engine' : `'${known.plugin}'`}`)
    this.events[name] = { kind, doc, plugin: this.owner }
  }

  /** Register `trigger` on a broadcast event. It runs after the event, with every other trigger on it. */
  addTrigger<K extends BroadcastEventName>(eventType: K, trigger: Trigger<EngineEvent<K>>): void
  addTrigger(eventType: PluginEventName, trigger: Trigger): void
  addTrigger(eventType: string, trigger: Trigger<never>): void {
    this.triggerList.push({ event: eventType, owner: this.owner, handler: trigger as Trigger })
  }

  /** Register `responder` as the one answer to a one-responder event. A second responder on the event fails. */
  addResponder<K extends OneResponderEventName>(eventType: K, responder: Responder<EngineEvent<K>>): void
  addResponder(eventType: PluginEventName, responder: Responder): void
  addResponder(eventType: string, responder: Responder<never>): void {
    const known = this.responders.get(eventType)
    if (known !== undefined) {
      throw new PluginError(`the event '${eventType}' has two responders: ${pluginLabel(known.owner)} and ${pluginLabel(this.owner)}`)
    }
    this.responders.set(eventType, { event: eventType, owner: this.owner, handler: responder as Responder })
  }

  /** The responder of the one-responder event `eventType`, or null when no plugin answers it. */
  responder(eventType: string): Responder | null {
    return this.responders.get(eventType)?.handler ?? null
  }

  /**
   * The triggers of the broadcast event `eventType` in the order they run: those registered outside a plugin, the
   * ruleset's, then each module's in campaign plugin order. The stocking trigger of `stocker` runs after the other
   * triggers of its plugin.
   */
  triggersOf(eventType: string, stocker: string | null = null): Trigger[] {
    const entries = this.triggerList.filter((e) => e.event === eventType)
    const stocking: PyDict<Trigger> = stocker !== null && Object.hasOwn(this.stockers, stocker) ? this.stockers[stocker]! : pyDict()
    if (Object.hasOwn(stocking, eventType)) entries.push({ event: eventType, owner: stocker, handler: stocking[eventType]! })
    return entries.sort((a, b) => this.runOrder(a.owner) - this.runOrder(b.owner)).map((e) => e.handler)
  }

  /** The name of the ruleset, or null before one registers. */
  get ruleset(): string | null {
    return [...this.kinds].find(([, kind]) => kind === 'ruleset')?.[0] ?? null
  }

  /**
   * The stocker of a new map that names none (ADR 0015): `maker`, the plugin of the make procedure that made it, when
   * it is a registered stocker, else the ruleset when it is one, else null.
   */
  defaultStocker(maker: string | null = null): string | null {
    return [maker, this.ruleset].find((name) => name !== null && Object.hasOwn(this.stockers, name)) ?? null
  }

  private runOrder(owner: string | null): number {
    if (owner === null) return -1
    return this.kinds.get(owner) === 'ruleset' ? 0 : 1 + this.plugins.indexOf(owner)
  }

  /** Let a ruleset refuse a step of the party token. The engine asks each block in registration order. */
  addMoveBlock(block: MoveBlock): void {
    this.moveBlocks.push(block)
  }

  /**
   * Register a door procedure of the ruleset for a `closed` or a `locked` door.
   *
   * A ruleset has at most one closed-door procedure; with none, a closed door opens with no roll. It can have many
   * locked-door procedures; with none, the player asks the Referee. `outcomes` are those of its mechanics card, whose
   * `procedure` is `name`, as for `addProcedure`. `rule` is the key that the card cites.
   */
  addDoorProcedure(
    plugin: Plugin,
    doorState: string,
    name: string,
    handler: DoorHandler,
    { label = '', outcomes = [], rule }: DoorProcedureOptions = {},
  ): void {
    requireRuleset(plugin, 'door procedures')
    this.checkPrefix('door procedure', name)
    if (!(DOOR_PROCEDURE_STATES as readonly string[]).includes(doorState)) {
      throw new PluginError(`door procedure '${name}': door state must be one of ${pyTupleRepr(DOOR_PROCEDURE_STATES)}`)
    }
    const registered = (this.doorProcedures[doorState as 'closed' | 'locked'] ??= pyDict<DoorProcedure>())
    if (doorState === 'closed' && Object.keys(registered).length) {
      throw new PluginError(`the closed-door procedure is already '${Object.keys(registered)[0]}'`)
    }
    if (Object.hasOwn(registered, name)) {
      throw new PluginError(`${doorState}-door procedure '${name}' is already registered`)
    }
    if (truthy(outcomes)) this.keepOutcomes(name, parseOutcomes(name, outcomes))
    if (rule !== undefined) this.cardRules[name] = rule
    registered[name] = { name, handler, label: label || name }
  }

  /** Register a `make` procedure of the module `plugin`, which `make_map` with source `generator` runs (#157). */
  addMakeProcedure(plugin: Plugin, name: string, handler: MakeHandler, { label = '', params }: MakeProcedureOptions = {}): void {
    if (plugin.kind !== 'module') {
      throw new PluginError(`only a module registers a make procedure, not the ${plugin.kind} '${plugin.name}'`)
    }
    this.checkPrefix('make procedure', name)
    const key = makeProcedureKey(plugin.name, name)
    if (this.makeProcedures.has(key)) {
      throw new PluginError(`make procedure '${plugin.name}/${name}' is already registered`)
    }
    const specs = pyDict<PyDict<PyValue>>(Object.entries(params ?? pyDict()).map(([key, spec]) => [key, pyDict(Object.entries(spec as Record<string, PyValue>))]))
    for (const [key, spec] of Object.entries(specs)) {
      if (!(MAKE_PARAM_TYPES as readonly unknown[]).includes(spec.type)) {
        throw new PluginError(`make procedure '${plugin.name}/${name}': parameter '${key}' needs a type of ${pyTupleRepr(MAKE_PARAM_TYPES)}`)
      }
    }
    this.makeProcedures.set(key, { plugin: plugin.name, name, handler, label: label || name, params: specs })
  }

  /**
   * Register `plugin` as a stocker with its stocking triggers, `event type -> trigger` (ADR 0006).
   *
   * The engine runs a stocking trigger only for an event on a map that names `plugin` as its stocker: the map of the
   * event's `map` field, or else the active map.
   */
  addStocker(plugin: Plugin, triggers: Record<string, Trigger>): void {
    if (Object.hasOwn(this.stockers, plugin.name)) throw new PluginError(`'${plugin.name}' is already a stocker`)
    this.stockers[plugin.name] = pyDict(Object.entries(triggers))
  }

  /**
   * Refuse a trigger or a stocking trigger on an event that is not declared or that takes one responder, and a
   * responder on an event that is not declared or that is a broadcast event.
   */
  checkEvents(): void {
    const stocking = Object.entries(this.stockers).flatMap(([owner, triggers]) => Object.keys(triggers).map((event) => ({ event, owner })))
    for (const { event, owner } of [...this.triggerList, ...stocking]) {
      this.checkRegistered('trigger', event, owner, BROADCAST)
      if (event === TIME_SET) throw new PluginError(`a trigger of ${pluginLabel(owner)} names time_set, but no trigger acts on time_set (ADR 0013)`)
    }
    for (const { event, owner } of this.responders.values()) this.checkRegistered('responder', event, owner, ONE_RESPONDER)
  }

  private checkRegistered(what: string, event: string, owner: string | null, kind: EventKind): void {
    const who = owner === null ? `a ${what}` : `a ${what} of '${owner}'`
    const declared = pyGet(this.events, event)
    if (declared === undefined) throw new PluginError(`${who} names the event '${event}', which is not declared`)
    if (declared.kind !== kind) {
      const instead = kind === BROADCAST ? 'addResponder' : 'addTrigger'
      throw new PluginError(`${who} names the ${declared.kind} event '${event}'; register it with ${instead}`)
    }
  }

  /** Refuse the events of a command when one of them is not declared, so the command fails. */
  checkEmitted(events: readonly Event[]): void {
    const undeclared = events.find((e) => pyGet(this.events, e.type) === undefined)
    if (undeclared !== undefined) {
      throw new PluginError(`the event '${pyStr(undeclared.type)}' is not declared by the engine or by a plugin of the campaign`)
    }
  }

  addStateDefault(key: string, factory: StateDefault): void {
    if (Object.hasOwn(this.stateDefaults, key)) throw new PluginError(`state key '${key}' already has a default`)
    this.stateDefaults[key] = factory
  }

  /**
   * Change the browser copy of `state.<key>` (`playerview.ts`), as `PlayerView` says. A plugin's `key` is its own name,
   * the key of its plugin data.
   */
  addPlayerView(key: string, view: PlayerView): void {
    this.addView('player view', this.playerViews, key, view)
  }

  /** Take what the Referee must not know now out of its copy of `state.<key>`, with the same `key` as `addPlayerView`. */
  addRefereeView(key: string, view: RefereeView): void {
    this.addView('Referee view', this.refereeViews, key, view)
  }

  private addView<V>(what: string, views: PyDict<V>, key: string, view: V): void {
    if (this.owner !== null && key !== this.owner) {
      throw new PluginError(`${what} of state key '${key}' needs the key '${this.owner}', the plugin data of the plugin that registers it`)
    }
    if (Object.hasOwn(views, key)) throw new PluginError(`state key '${key}' already has a ${what}`)
    views[key] = view
  }

  /**
   * Add section `key` to the end of the campaign's `State.md`, which the engine writes after every action. A plugin's
   * `key` carries its prefix.
   */
  addStateNoteSection(key: string, section: StateNoteSection): void {
    this.checkPrefix('state note section', key)
    if (Object.hasOwn(this.stateNoteSections, key)) throw new PluginError(`state note section '${key}' is already registered`)
    this.stateNoteSections[key] = section
  }
}

function checkStarters(what: string, starters: readonly Actor[]): readonly Actor[] {
  if (starters.length === 0 || starters.some((s) => !(ACTORS as readonly string[]).includes(s))) {
    throw new PluginError(`${what}: starters must be one or both of ${pyTupleRepr(ACTORS)}, got ${pyTupleRepr(starters)}`)
  }
  return ACTORS.filter((a) => (starters as readonly string[]).includes(a))
}

function pluginLabel(owner: string | null): string {
  return owner === null ? 'a registration outside a plugin' : `'${owner}'`
}

/** The name after the plugin prefix of a command that is a Referee tool: the Claude API allows no dot in a tool name. */
const TOOL_COMMAND_NAME = /^[a-z0-9_]+\.[a-z0-9_]+$/

/** Refuse a Referee command with no tool, a tool with no description, or inputs that are no object JSON Schema. */
function checkTool(commandType: string, tool: CommandTool | undefined): CommandTool {
  const what = `command '${commandType}' can be started by the Referee, so it`
  if (!TOOL_COMMAND_NAME.test(commandType)) {
    throw new PluginError(`${what} needs a name with only lower-case letters, digits and _ after the prefix`)
  }
  if (typeof tool?.description !== 'string' || !tool.description.trim()) throw new PluginError(`${what} needs a description`)
  const inputs = tool.inputs as { type?: unknown; properties?: unknown } | undefined
  const properties = inputs?.properties
  if (inputs?.type !== 'object' || typeof properties !== 'object' || properties === null || Array.isArray(properties)) {
    throw new PluginError(`${what} needs inputs: a JSON Schema with type 'object' and properties`)
  }
  if (Object.hasOwn(properties, 'type')) throw new PluginError(`${what} cannot have an input named 'type', the command type`)
  return tool
}

function requireRuleset(plugin: Plugin, what: string, verb = 'defines'): void {
  if (plugin.kind !== 'ruleset') {
    throw new PluginError(`only the ruleset ${verb} ${what}, not the ${plugin.kind} '${plugin.name}'`)
  }
}

/** Register the named plugins in order. Discovery is explicit: unknown names fail. */
export function buildRegistry(names: string[], factories: Record<string, PluginFactory>): Registry {
  const registry = new Registry()
  for (const name of names) {
    const factory = Object.hasOwn(factories, name) ? factories[name] : undefined
    if (factory === undefined) {
      throw new PluginError(`unknown plugin '${name}' (known: ${Object.keys(factories).sort(byCodePoint).join(', ')})`)
    }
    const plugin = factory()
    if (plugin.name !== name) throw new PluginError(`plugin '${name}' calls itself '${plugin.name}'`)
    registry.addPlugin(plugin)
  }
  checkRolls(registry)
  registry.checkCitations()
  registry.checkEvents()
  return registry
}

function withPlugin(rule: Rule, plugin: string): Rule {
  return new Rule(
    rule.key, rule.book, rule.section, rule.pages, rule.file, rule.heading, rule.about, rule.uses, plugin, rule.textDir,
    rule.parent, rule.alsoIn,
  )
}

/** Check each field's roll button against the procedure it names, once every plugin has registered. */
function checkRolls(registry: Registry): void {
  for (const spec of [...registry.memberFields, ...registry.partyFields, ...registry.campaignFields]) {
    if (spec.roll.length === 0) continue
    const roll = pyDict(spec.roll)
    const procedure = pyGet(registry.procedures, roll.procedure)
    if (procedure === undefined) {
      throw new PluginError(`field '${spec.key}': its roll names no procedure '${pyStr(roll.procedure)}'`)
    }
    if (!(procedure.starters as readonly string[]).includes(PLAYER)) {
      throw new PluginError(`field '${spec.key}': the player cannot start '${procedure.name}', so it has no roll button`)
    }
    for (const role of ['member', 'part'] as const) {
      if (Object.hasOwn(roll, role) && !Object.hasOwn(procedure.inputs, roll[role] as string)) {
        throw new PluginError(`field '${spec.key}': '${procedure.name}' has no input '${pyStr(roll[role])}'`)
      }
    }
    const part = Object.hasOwn(roll, 'part') ? (roll.part as string) : ''
    const choices = pyGet(procedure.inputs, part)?.choices
    const missing = spec.parts.map(([key]) => key).filter((key) => choices != null && !(choices as PyValue[]).includes(key))
    if (missing.length) {
      throw new PluginError(`field '${spec.key}': part ${missing.join(', ')} is not a choice of the input '${pyStr(roll.part)}'`)
    }
  }
}
