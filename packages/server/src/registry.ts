/**
 * The plugin registry, ported from `registry.py`: what each plugin of a campaign adds to the engine (ADR 0009).
 * `buildRegistry` registers the named plugins in order; discovery is explicit, and an unknown name fails.
 */
import type { Action } from '@solo-rpg/shared/protocol'
import { FieldSpec, parseFields, type FieldSpecData } from './fields.ts'
import { PluginError } from './errors.ts'
import { parseOutcomes, type Outcome, type OutcomeSpec } from './outcomes.ts'
import { byCodePoint, pyCopy, pyDict, pyEquals, pyGet, pyRepr, pyStr, pyTupleRepr, truthy, type PyDict, type PyValue } from './python.ts'
import { Rule, parseRules, type RuleSpecData } from './rules.ts'
import { ACTORS, PLAYER, REFEREE, type Actor, type Event, type State } from './state.ts'
import type { DiceSource } from './rng.ts'
import { ApiLog, guarded, type Owner, type Tier } from './prototype-api.ts'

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

  constructor(key: string, default_: PyValue, plugin: string, description = '') {
    this.key = key
    this.default = default_
    this.plugin = plugin
    this.description = description
  }
}

/** What a plugin command handler runs with: the dice, the campaign settings store, and the declared map facts. */
export class CommandContext {
  readonly dice: DiceSource
  /** The campaign settings store (`CampaignSettings`), for plugin code that reads a setting it registered. */
  readonly settings: unknown
  /** The declared map facts by key. */
  readonly mapFacts: Record<string, MapFact>

  /**
   * PROTOTYPE (G1). Run one engine command inside the same atomic command, with the actor of the outer command. The
   * engine sets it for each command, and the events come back with their triggers already run.
   */
  run: (command: Record<string, unknown>) => Event[] = () => {
    throw new PluginError('ctx.run works only inside a command')
  }

  /** PROTOTYPE dev tool. `run` with a chosen actor, for the `proto_tools` test buttons only. No module may use it. */
  runAs: (actor: Actor, command: Record<string, unknown>) => Event[] = () => {
    throw new PluginError('ctx.runAs works only inside a command')
  }

  constructor(dice: DiceSource, settings: unknown = null, mapFacts: Record<string, MapFact> = {}) {
    this.dice = dice
    this.settings = settings
    this.mapFacts = mapFacts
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

/** Runs after an engine event of the type it was registered for, inside the same transaction as its command. */
export type Trigger = (state: State, event: Event, ctx: CommandContext) => Event[]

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
  /** The campaign settings store (`CampaignSettings`). */
  settings: unknown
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

/** Builds the value of a state key that is missing, from the state loaded so far. */
export type StateDefault = (state: State) => unknown

/** The spec of one input of a procedure: `type`, `label`, and optional `choices` and `default`. */
export type InputSpec = Record<string, PyValue>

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
  /** PROTOTYPE. The handler without the write rule check, which an override wraps. */
  readonly unguarded: CommandHandler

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
    unguarded: CommandHandler = handler,
  ) {
    this.name = name
    this.handler = handler
    this.unguarded = unguarded
    this.confirm = confirm
    this.label = label
    this.inputs = inputs
    this.target = target
    this.judgmentCategories = judgmentCategories
    this.starters = starters
    this.outcomes = outcomes
  }
}

/** A plugin of a campaign. A plugin may also have `campaignSettings`, `section -> key -> value`, which a new
 *  campaign starts with, and `hidden: true`, which leaves it out of the plugin lists of the Main menu. */
export interface Plugin {
  name: string
  kind: 'ruleset' | 'generator' | 'module'
  hidden?: boolean
  /** The settings a new campaign starts with, `section -> key -> value`. */
  campaignSettings?: Record<string, Record<string, unknown>>
  /** PROTOTYPE (G6). A folder of static files that the server serves at `/plugins/<name>/assets/`. */
  assets?: string
  /** PROTOTYPE (A12). The plugin API versions that the plugin works with, as `[lowest, highest]` major versions. */
  api?: [number, number]
  /** PROTOTYPE (ADR 0017). The rulesets that a module works with; none means any ruleset. */
  rulesets?: string[]
  register(registry: Registry): void
}

/** PROTOTYPE. The one plugin API version of the harness (A12). */
export const PLUGIN_API_VERSION = 1

/** PROTOTYPE. A named rule function that `override` can wrap (G8). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type RuleFunction = (...args: any[]) => any

/** PROTOTYPE. A list that a plugin opens to entries from other plugins (A10). `check` returns a problem or null. */
export interface ExtensionList {
  plugin: string
  label: string
  check: (entry: Record<string, unknown>) => string | null
}

interface PendingOverride {
  plugin: string
  name: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  wrap: (original: any) => any
}

/** Gives the ruleset's clock text for the status line, for example "turn 3", from the state. */
export type Clock = (state: State) => string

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

export class Registry {
  plugins: string[] = []
  /** PROTOTYPE. Every registration and runtime call of the plugin API, for the Plugin API panel. */
  log = new ApiLog()
  /** PROTOTYPE. The plugin whose `register` runs now. */
  current: Plugin | null = null
  pluginKinds: Record<string, Plugin['kind']> = {}
  /** PROTOTYPE. The plugin that registered each command and procedure, by name. */
  owners: Record<string, string> = {}
  /** PROTOTYPE (G2). Paths under `state` that the player view removes, for example `item_piles.hidden`. */
  hiddenPaths: string[] = []
  /** PROTOTYPE (G6). The asset folder of each plugin. */
  assets: Record<string, string> = {}
  /** PROTOTYPE (G8). Named rule functions, after overrides. */
  ruleFunctions: Record<string, RuleFunction> = {}
  /** PROTOTYPE (A11). The plugin that overrides each name. */
  overrides: Record<string, string> = {}
  private pendingOverrides: PendingOverride[] = []
  /** PROTOTYPE (A10). The extension lists by name, and their checked entries. */
  extensionLists: Record<string, ExtensionList> = {}
  entries: Record<string, Record<string, unknown>[]> = {}
  private pendingEntries: { plugin: string; list: string; entries: Record<string, unknown>[] }[] = []
  /** PROTOTYPE. Plugins from before the write rule: a forbidden write warns and does not fail. */
  lenient = new Set(['flextale'])

  /** PROTOTYPE. Add one line to the API log for the plugin that registers now. */
  note(call: string, tier: Tier, tests: string, detail = ''): void {
    this.log.add({ plugin: this.current?.name ?? 'engine', call, tier, tests, detail, outcome: 'ok', phase: 'load' })
  }

  /** PROTOTYPE. What `plugin` owns under the write rule (A9). */
  ownerOf(plugin: string): Owner {
    return { plugin, ruleset: this.pluginKinds[plugin] === 'ruleset', plugins: this.plugins, lenient: this.lenient.has(plugin) }
  }

  /** PROTOTYPE. Wrap a handler or trigger so that it runs under the write rule check of the plugin that registers it. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  guard<F extends (state: State, ...rest: any[]) => any>(label: string, fn: F, ownerName?: string, byName?: string): F {
    const plugin = ownerName ?? this.current?.name
    if (plugin === undefined) return fn
    const by = byName ?? plugin
    const wrapped = (state: State, ...rest: unknown[]) =>
      guarded(this.ownerOf(plugin), label, by, this.log, state, () => fn(state, ...rest))
    return wrapped as F
  }

  /** PROTOTYPE (G8). Name a rule function under the plugin prefix, so that `override` can wrap it. */
  addRuleFunction(name: string, fn: RuleFunction): void {
    if (Object.hasOwn(this.ruleFunctions, name)) throw new PluginError(`rule function '${name}' is already registered`)
    this.ruleFunctions[name] = fn
    this.note(`addRuleFunction('${name}')`, 'gap', 'G8')
  }

  /** PROTOTYPE (G8). The rule function `name`, with any override, looked up at each call. */
  rule(name: string): RuleFunction {
    return (...args: unknown[]) => {
      const fn = this.ruleFunctions[name]
      if (fn === undefined) throw new PluginError(`no rule function '${name}'`)
      return fn(...args)
    }
  }

  /**
   * PROTOTYPE (A11). Override a command, a procedure or a rule function of a different plugin by its full name, for
   * example `ose.attack`. `wrap` gets the original and returns the new one. The override runs with the write rights of
   * the plugin that owns the name. Two overrides of one name stop the campaign.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override(name: string, wrap: (original: any) => any): void {
    const plugin = this.current?.name ?? 'engine'
    this.pendingOverrides.push({ plugin, name, wrap })
    this.note(`override('${name}')`, 'open', 'A11')
  }

  /** PROTOTYPE (A10). Open an extension list `name` that other plugins add entries to. */
  addExtensionList(name: string, label: string, check: ExtensionList['check']): void {
    const plugin = this.current?.name ?? 'engine'
    if (!name.startsWith(`${plugin}.`)) throw new PluginError(`extension list '${name}' must carry the prefix '${plugin}.'`)
    this.extensionLists[name] = { plugin, label, check }
    this.entries[name] = []
    this.note(`addExtensionList('${name}')`, 'stable', 'A10')
  }

  /** PROTOTYPE (A10). Add entries to an extension list. The registry checks them after every plugin registers. */
  addEntries(list: string, entries: Record<string, unknown>[]): void {
    const plugin = this.current?.name ?? 'engine'
    this.pendingEntries.push({ plugin, list, entries })
    this.note(`addEntries('${list}', ${entries.length})`, 'stable', 'A10')
  }

  /** PROTOTYPE (G2). Hide `state.<plugin>.<path>` from the player view. The Referee still reads it. */
  addHiddenPath(path: string): void {
    const plugin = this.current?.name ?? 'engine'
    this.hiddenPaths.push(`${plugin}.${path}`)
    this.note(`addHiddenPath('${path}')`, 'gap', 'G2')
  }

  /** PROTOTYPE. Apply the overrides and check the extension entries, once every plugin has registered. */
  finish(): void {
    const seen: Record<string, string> = {}
    for (const o of this.pendingOverrides) {
      if (Object.hasOwn(seen, o.name)) {
        throw new PluginError(`two plugins override '${o.name}': '${seen[o.name]}' and '${o.plugin}'. The campaign cannot open with both.`)
      }
      seen[o.name] = o.plugin
      this.applyOverride(o)
    }
    for (const { plugin, list, entries } of this.pendingEntries) {
      const spec = this.extensionLists[list]
      if (spec === undefined) {
        this.log.add({ plugin, call: `addEntries('${list}')`, tier: 'stable', tests: 'A10', detail: `no plugin opens the list '${list}', so its entries are off`, outcome: 'warned', phase: 'load' })
        continue
      }
      for (const entry of entries) {
        const id = String(entry.id ?? '')
        const problem = !id.startsWith(`${plugin}.`) ? `entry id '${id}' must carry the prefix '${plugin}.'` : spec.check(entry)
        if (problem) {
          this.log.add({ plugin, call: `addEntries('${list}')`, tier: 'stable', tests: 'A10', detail: problem, outcome: 'refused', phase: 'load' })
          continue
        }
        this.entries[list]!.push({ ...entry, added_by: plugin })
      }
    }
  }

  private applyOverride(o: PendingOverride): void {
    const dot = o.name.indexOf('.')
    const prefix = o.name.slice(0, dot)
    const bare = o.name.slice(dot + 1)
    if (Object.hasOwn(this.ruleFunctions, o.name)) {
      this.ruleFunctions[o.name] = o.wrap(this.ruleFunctions[o.name])
      this.overrides[o.name] = o.plugin
      return
    }
    const procedure = this.procedures[o.name] ?? (this.owners[`procedure:${bare}`] === prefix ? this.procedures[bare] : undefined)
    if (procedure !== undefined) {
      const owner = this.owners[`procedure:${procedure.name}`] ?? prefix
      const tagged = this.guard(`${o.name} (override)`, o.wrap(procedure.unguarded) as CommandHandler, owner, o.plugin)
      this.procedures[procedure.name] = new Procedure(
        procedure.name, tagged, procedure.confirm, procedure.label, procedure.inputs, procedure.target,
        procedure.judgmentCategories, procedure.starters, procedure.outcomes, procedure.unguarded,
      )
      this.overrides[o.name] = o.plugin
      return
    }
    const commandName = Object.hasOwn(this.commands, o.name) ? o.name : this.owners[`command:${bare}`] === prefix ? bare : null
    if (commandName !== null && Object.hasOwn(this.commands, commandName)) {
      this.commands[commandName] = this.guard(`${o.name} (override)`, o.wrap(this.commands[commandName]), prefix, o.plugin)
      this.overrides[o.name] = o.plugin
      return
    }
    throw new PluginError(`'${o.plugin}' overrides '${o.name}', which no plugin registers`)
  }
  commands: PyDict<CommandHandler> = pyDict()
  commandStarters: PyDict<readonly Actor[]> = pyDict()
  actionProviders: ActionProvider[] = []
  refereeGuides: string[] = []
  procedures: PyDict<Procedure> = pyDict()
  triggers: PyDict<Trigger[]> = pyDict()
  stateDefaults: PyDict<StateDefault> = pyDict()
  moveBlocks: MoveBlock[] = []
  targetSources: PyDict<TargetSource[]> = pyDict()
  settings: SettingSpec[] = []
  judgmentCategories: PyDict<string> = pyDict()
  memberFields: FieldSpec[] = []
  partyFields: FieldSpec[] = []
  campaignFields: FieldSpec[] = []
  /** The ruleset's coins as `[key, label]` pairs, in order: the parts of `state.party.coins`. */
  coins: [string, string][] = []
  /** The ruleset's columns of a combat row. Each is `derived`: only the Referee changes a foe, with `edit`. */
  combatFields: FieldSpec[] = []
  creationProcedure: string | null = null
  clock: Clock | null = null
  /** The names of the light sources the ruleset gives a burn time for, in the order the light editor offers them. */
  lightSources: string[] = []
  mapFacts: PyDict<MapFact> = pyDict()
  doorProcedures: Partial<Record<'closed' | 'locked', PyDict<DoorProcedure>>> = {}
  /** The `make` procedures of the generators, keyed by `makeProcedureKey` of the plugin and the procedure. */
  makeProcedures = new Map<string, MakeProcedure>()
  /** The stocking triggers of each stocker, by plugin name and then by event type. */
  stockers: PyDict<PyDict<Trigger>> = pyDict()
  /** Card `procedure` name to its outcomes in order, for procedures and for steps added with `addOutcomes`. */
  outcomes: PyDict<Outcome[]> = pyDict()
  /** The rule index of every plugin, by key. */
  rules: PyDict<Rule> = pyDict()
  /** Card `procedure` name to the rule key that its card cites when the card names none. */
  cardRules: PyDict<string> = pyDict()

  /** Register a command type with the actors that can send it. */
  addCommand(commandType: string, handler: CommandHandler, starters: readonly Actor[] = ACTORS): void {
    if (Object.hasOwn(this.commands, commandType)) {
      throw new PluginError(`command '${commandType}' is already registered`)
    }
    this.commands[commandType] = this.guard(`command '${commandType}'`, handler)
    this.commandStarters[commandType] = checkStarters(`command '${commandType}'`, starters)
    if (this.current) this.owners[`command:${commandType}`] = this.current.name
    this.note(`addCommand('${commandType}')`, 'stable', 'A7')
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
   * of its own registers none. `rule` is the key that its card cites.
   */
  addProcedure(
    name: string,
    handler: CommandHandler,
    confirm: string = AUTO,
    {
      label = '', inputs, target = false, judgmentCategories = [], starters = ACTORS, outcomes = [], rule,
    }: ProcedureOptions = {},
  ): void {
    if (Object.hasOwn(this.procedures, name)) throw new PluginError(`procedure '${name}' is already registered`)
    if (!(CONFIRM_LEVELS as readonly string[]).includes(confirm)) {
      throw new PluginError(`procedure '${name}': confirm level '${confirm}' is not one of ${pyTupleRepr(CONFIRM_LEVELS)}`)
    }
    const parsed = truthy(outcomes) ? parseOutcomes(name, outcomes) : []
    if (this.current) this.owners[`procedure:${name}`] = this.current.name
    this.note(`addProcedure('${name}')`, 'stable', 'A7')
    this.procedures[name] = new Procedure(
      name, this.guard(`procedure '${name}'`, handler), confirm, label || name, pyDict(Object.entries(inputs ?? pyDict())), target, judgmentCategories,
      checkStarters(`procedure '${name}'`, starters), parsed, handler,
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
    this.keepOutcomes(name, parseOutcomes(name, outcomes))
    if (rule !== undefined) this.cardRules[name] = rule
  }

  /**
   * Add rules to the rule index, `key -> {book, section, pages, file, heading, about?, uses?}`.
   *
   * `rules.ts` describes a spec. The index holds names and page numbers, never book text.
   */
  addRules(specs: PyDict<RuleSpecData>): void {
    const parsed = parseRules(specs)
    for (const key of Object.keys(parsed)) {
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

  /** Mark the registered procedure `name` as the one that makes a character. Only the ruleset calls it, once. */
  setCreationProcedure(plugin: Plugin, name: string): void {
    requireRuleset(plugin, 'the creation procedure', 'marks')
    if (this.creationProcedure !== null) {
      throw new PluginError(`the creation procedure is already '${this.creationProcedure}'`)
    }
    if (!Object.hasOwn(this.procedures, name)) {
      throw new PluginError(`no procedure '${name}' to mark as the creation procedure`)
    }
    this.creationProcedure = name
  }

  /** Give the clock text of the status line. Only the ruleset calls it, once. */
  setClock(plugin: Plugin, clock: Clock): void {
    requireRuleset(plugin, 'the clock', 'sets')
    if (this.clock !== null) throw new PluginError('the clock is already set')
    this.clock = clock
  }

  /** Name the light sources the ruleset answers `light_requested` for. Only the ruleset calls it, once. */
  setLightSources(plugin: Plugin, names: readonly PyValue[]): void {
    requireRuleset(plugin, 'the light sources', 'names')
    if (this.lightSources.length) throw new PluginError('the light sources are already named')
    this.lightSources = names.map((n) => pyStr(n))
  }

  /**
   * Supply target numbers for a procedure from plugin data.
   *
   * Any plugin can add one, for its own procedure or another plugin's. The engine asks the sources in registration
   * order and takes the first target. When none gives one, the target number is a proposal input.
   */
  addTargetSource(procedure: string, source: TargetSource): void {
    if (!Object.hasOwn(this.targetSources, procedure)) this.targetSources[procedure] = []
    this.targetSources[procedure]!.push(source)
  }

  /** Register a campaign setting with a fixed list of choices. The player changes it in the settings menu. */
  addSetting(section: string, key: string, label: string, choices: string[], default_: string): void {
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
    if (Object.hasOwn(this.judgmentCategories, name)) {
      throw new PluginError(`judgment category '${name}' is already registered`)
    }
    this.judgmentCategories[name] = label
  }

  /** Describe the fields of a party member: the character sheet. Only the ruleset calls it, once. */
  addMemberFields(plugin: Plugin, specs: PyDict<FieldSpecData>): void {
    requireRuleset(plugin, 'member fields')
    if (this.memberFields.length) throw new PluginError('member fields are already registered')
    this.memberFields = parseFields(specs)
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

  /** Describe fields that `plugin` keeps under `state[plugin.name]`. Any plugin can call it. */
  addCampaignFields(plugin: Plugin, specs: PyDict<FieldSpecData>): void {
    this.campaignFields.push(...parseFields(specs, plugin.name))
  }

  /**
   * Declare map fact `key`, which `plugin` reads with `CommandContext.fact`, and its value on a map that does not
   * set it. Two plugins can declare one key only with the same default.
   */
  addMapFact(plugin: Plugin, key: string, default_: PyValue, description = ''): void {
    const known = pyGet(this.mapFacts, key)
    if (known !== undefined && !pyEquals(known.default, default_)) {
      throw new PluginError(
        `map fact '${key}' is declared by '${known.plugin}' with default ${pyRepr(known.default)}, ` +
        `and by '${plugin.name}' with default ${pyRepr(default_)}`,
      )
    }
    if (known === undefined) this.mapFacts[key] = new MapFact(key, pyCopy(default_), plugin.name, description)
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

  addTrigger(eventType: string, trigger: Trigger): void {
    if (!Object.hasOwn(this.triggers, eventType)) this.triggers[eventType] = []
    this.triggers[eventType]!.push(this.guard(`trigger on '${eventType}'`, trigger))
    if (this.current && this.current.kind !== 'ruleset') this.note(`addTrigger('${eventType}')`, eventType.includes('.') || ['phase_changed', 'damage', 'monster_down'].includes(eventType) ? 'open' : 'stable', 'A4')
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

  /** Register a `make` procedure of the generator `plugin`, which `make_map` with source `generator` runs (#157). */
  addMakeProcedure(plugin: Plugin, name: string, handler: MakeHandler, { label = '', params }: MakeProcedureOptions = {}): void {
    if (plugin.kind !== 'generator') {
      throw new PluginError(`only a generator registers a make procedure, not the ${plugin.kind} '${plugin.name}'`)
    }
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
    this.stockers[plugin.name] = pyDict(Object.entries(triggers).map(([k, t]) => [k, this.guard(`stocker on '${k}'`, t)]))
  }

  addStateDefault(key: string, factory: StateDefault): void {
    if (Object.hasOwn(this.stateDefaults, key)) throw new PluginError(`state key '${key}' already has a default`)
    this.stateDefaults[key] = factory
  }
}

function checkStarters(what: string, starters: readonly Actor[]): readonly Actor[] {
  if (starters.length === 0 || starters.some((s) => !(ACTORS as readonly string[]).includes(s))) {
    throw new PluginError(`${what}: starters must be one or both of ${pyTupleRepr(ACTORS)}, got ${pyTupleRepr(starters)}`)
  }
  return ACTORS.filter((a) => (starters as readonly string[]).includes(a))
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
    const before = new Set(Object.keys(registry.rules))
    const plugin = factory()
    const [low, high] = plugin.api ?? [1, 1]
    if (PLUGIN_API_VERSION < low || PLUGIN_API_VERSION > high) {
      registry.log.add({ plugin: name, call: 'load', tier: 'stable', tests: 'A12', detail: `works with plugin API ${low} to ${high}, and the harness has ${PLUGIN_API_VERSION}, so it does not load`, outcome: 'refused', phase: 'load' })
      if (plugin.kind === 'ruleset') throw new PluginError(`the ruleset '${name}' needs plugin API ${low} to ${high}`)
      continue
    }
    registry.current = plugin
    registry.pluginKinds[name] = plugin.kind
    registry.plugins.push(name)
    if (plugin.assets) {
      registry.assets[name] = plugin.assets
      registry.note('assets', 'gap', 'G6', `serves ${plugin.assets}`)
    }
    plugin.register(registry)
    registry.current = null
    for (const key of Object.keys(registry.rules)) {
      if (!before.has(key)) registry.rules[key] = withPlugin(registry.rules[key]!, name)
    }
  }
  registry.finish()
  checkRolls(registry)
  registry.checkCitations()
  return registry
}

function withPlugin(rule: Rule, plugin: string): Rule {
  return new Rule(rule.key, rule.book, rule.section, rule.pages, rule.file, rule.heading, rule.about, rule.uses, plugin)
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
