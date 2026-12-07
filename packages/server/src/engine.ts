/**
 * The engine, ported from `engine.py`: the only owner of the state (ADR 0001), with `act` as the one entry point for
 * every change. The command handlers live in one module for each command family under `commands/`, and the plugins
 * of the campaign add theirs through the registry.
 *
 * The engine triggers, the stockers, the combat frame and the vault notes are not ported yet.
 */
import type {
  Action, CampaignSettings as SettingsRows, Citation, CreationForm, FieldSpecs, MenuProcedure, RecordList, RecordPage,
  RefereeSettings, Route, RulePage,
  SessionCard as SessionCardFields, StatusLine,
} from '@solo-rpg/shared/protocol'
import { existsSync } from 'node:fs'
import { CampaignPaths, loadJson, loadState, writeJson } from './campaign.ts'
import type { CommandFamily } from './commands/command.ts'
import { DoorRules, type DoorProcedure as BoundDoorProcedure } from './commands/doors.ts'
import { doorCommands } from './commands/doors.ts'
import { EDIT_OUTCOMES, editCommands } from './commands/edits.ts'
import { fieldEditCommands, renames, SET_FIELD_OUTCOMES } from './commands/fieldedits.ts'
import { moveActions, moveCommands, routeCard, step } from './commands/moves.ts'
import { digests, type Digest } from './digest.ts'
import { ActorError, DropError, IllegalActionError, MoveBlockedError, NoConnectionError, PluginError, RefereeTurnError, SessionError, SettingError, UnknownCommandError } from './errors.ts'
import type { FieldSpec } from './fields.ts'
import { applyGearFound, GEAR_FOUND, partyFieldSpecs, startPartyGear } from './gear.ts'
import { readHistory, recordHistory } from './history.ts'
import { ASK, JUDGMENT_OWNERS, OWNER_LABELS, emptyJudgments, judgmentText } from './judgment.ts'
import { ENGINE_TRIGGERS, lightCommands } from './light.ts'
import { activeMap, area, hasMap, partyArea, setPartyPoint, stocker } from './mapstate.ts'
import { checkCards } from './outcomes.ts'
import { ANSWER_VERBS, ANSWERS, emptyProposals, prepare, proposalText } from './proposals.ts'
import { checkHashable, pyCopy, pyDict, pyGet, pyEquals, pyList, pyOr, pyRepr, pyStr, pyStrip, truthy, type PyDict, type PyValue } from './python.ts'
import { recordPage, recordPaths, recordSearch } from './records.ts'
import { rulePage } from './rulebook.ts'
import {
  AUTO, buildRegistry, CommandContext, CONFIRM_LEVELS, type DoorProcedure, type PluginFactory, type Procedure, type Registry, type Target, type Trigger,
} from './registry.ts'
import type { DiceSource } from './rng.ts'
import { dropArea, dropPoint, gapExit, route, routes } from './routes.ts'
import { citeCards, TOOLKIT_RULES } from './rules.ts'
import { CampaignSettings, REFEREE_DEFAULTS, REFEREE_EFFORTS, REFEREE_MODELS } from './settings.ts'
import { ACTORS, PLAYER, REFEREE, WAKE, wake, type Actor, type Event, type Point, type State } from './state.ts'
import { tokenCommands } from './tokens.ts'
import { makeProcedureRows } from './generators.ts'
import { mapEditCommands } from './mapedits.ts'
import { mapMakeCommands, PLACE_OUTCOMES } from './mapmake.ts'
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
  ...moveCommands, ...doorCommands, ...editCommands, ...fieldEditCommands, ...lightCommands, ...tokenCommands, ...mapMakeCommands, ...mapEditCommands,
}

/** The most triggers that can fire one another in a chain before the engine refuses the command. */
const MAX_TRIGGER_DEPTH = 8

const TOOLKIT_OUTCOMES: [string, Record<string, PyValue>[]][] = [
  ['edit', EDIT_OUTCOMES],
  ['set_field', SET_FIELD_OUTCOMES],
  ['place_party', PLACE_OUTCOMES],
]

/** The "Session N starts" card, as `Engine.sessionCard` returns it. */
export type SessionCard = SessionCardFields & { type: typeof SESSION_STARTED; text: string }

/** A pending proposal card in `state.proposals.pending`. `target` is null for a procedure with no target number. */
interface ProposalCard {
  id: string
  procedure: string
  label: string
  inputs: PyDict<PyValue>
  target: Target | null
  reason: string
}

/**
 * A pending judgment call card in `state.judgments.pending`. `resume` is null for a call the Referee raised on its
 * own, and `raised_by` is the actor that started the procedure.
 */
interface JudgmentCard {
  id: string
  category: string
  question: string
  suggestion: string
  reason: string
  options: string[]
  resume: Resume | null
  raised_by: string
}

/** What a judgment call keeps so that its procedure goes on from the answer. */
interface Resume {
  procedure: string
  inputs: PyDict<PyValue>
  target: Target | null
  data: unknown
}

/** Python's `str(dict.get(key) or "")`. */
function field(dict: Record<string, unknown>, key: string): string {
  return pyStr(pyOr(dict[key], ''))
}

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
    const events = this.run(working, command, actor as Actor)
    // TODO(#156): add the events of the combat frame sweep here.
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
    if (kind === 'drop') return this.drop(working, command)
    return this.withTriggers(this.command(working, command, actor), working)
  }

  private command(working: State, command: Record<string, unknown>, actor: Actor): Event[] {
    const kind = command.type
    if (kind === 'procedure') {
      const procedure = this.procedure(command.name, actor)
      const raw = pyOr(command.inputs, pyDict()) as Record<string, PyValue>
      const [inputs, target] = prepare(this.registry, procedure, working, raw, PLAYER, this.context)
      return this.runProcedure(working, procedure, inputs, target, actor)
    }
    if (kind === 'propose') return this.propose(working, command)
    if (kind === 'answer_proposal') return this.answer(working, command)
    if (kind === 'judgment') return this.raiseJudgment(working, command, null, REFEREE)
    if (kind === 'answer_judgment') return this.answerJudgment(working, command)
    const builtin = typeof kind === 'string' && Object.hasOwn(ENGINE_COMMANDS, kind) ? ENGINE_COMMANDS[kind] : undefined
    if (builtin !== undefined) {
      return builtin({
        state: working, command, actor, registry: this.registry, doors: this.doors, context: this.context, partyFields: this.partyFields,
      })
    }
    const type = Object.hasOwn(command, 'type') ? command.type : ''
    const handler = typeof type === 'string' && Object.hasOwn(this.registry.commands, type) ? this.registry.commands[type] : undefined
    if (handler === undefined) throw new UnknownCommandError(`no plugin handles command '${pyStr(command.type)}'`)
    const starters = this.registry.commandStarters[type as string]!
    if (!starters.includes(actor)) throw new ActorError(`only the ${starters.join(' or ')} can send '${pyStr(kind)}'`)
    return handler(working, command, this.context)
  }

  /** Insert the events of each engine trigger and plugin trigger right after the event that fired it. */
  private withTriggers(events: Event[], working: State, depth = 0): Event[] {
    if (depth > MAX_TRIGGER_DEPTH) throw new PluginError('triggers keep firing each other')
    const out: Event[] = []
    for (const event of events) {
      out.push(event)
      if (event.type === GEAR_FOUND) applyGearFound(working, event)
      // TODO(#156): apply the token label events of the combat frame here.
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

  /** The registered procedure `name`. With `actor`, refuse it unless the actor is one of its starters. */
  private procedure(name: unknown, actor: Actor | null = null): Procedure {
    const key = pyOr(name, '')
    checkHashable(key)
    const procedure = typeof key === 'string' && Object.hasOwn(this.registry.procedures, key) ? this.registry.procedures[key] : undefined
    if (procedure === undefined) throw new UnknownCommandError(`no plugin registers procedure '${pyStr(name)}'`)
    if (actor !== null && !procedure.starters.includes(actor)) {
      throw new ActorError(`only the ${procedure.starters.join(' or ')} can start '${procedure.label}'`)
    }
    return procedure
  }

  /**
   * Run a procedure. Only a mechanics card whose `procedure` is the name of this procedure gets the target, and a card
   * that sets its own target keeps the keys it sets. A handler that ends with a `judgment_request` event raises a
   * judgment call. `judgment` is the answer when the handler goes on from one, and `starter` is the actor that started
   * the procedure.
   */
  private runProcedure(
    working: State,
    procedure: Procedure,
    inputs: PyDict<PyValue>,
    target: Target | null,
    starter: string,
    judgment: Record<string, unknown> | null = null,
  ): Event[] {
    const command: Record<string, unknown> = { type: 'procedure', name: procedure.name, inputs }
    const given = target === null ? null : pyDict<PyValue>([['value', target.value], ['source', target.source]])
    if (given !== null) command.target = given
    if (judgment !== null) command.judgment = judgment
    const events = procedure.handler(working, command, this.context)
    if (given !== null) {
      for (const event of events) {
        if (event.type !== 'mechanics' || event.procedure !== procedure.name) continue
        const own = pyGet(event, 'target', pyDict()) as PyDict<PyValue>
        event.target = pyDict([...Object.entries(given), ...Object.entries(own)])
      }
    }
    if (events.length && events[events.length - 1]!.type === 'judgment_request') {
      const request = events.pop()!
      const resume: Resume = { procedure: procedure.name, inputs, target, data: request.data }
      events.push(...this.raiseJudgment(working, request, resume, starter))
    }
    return events
  }

  /**
   * Keep a pending card when the player owns the category, or log the Referee's decision and go on. `raisedBy` is
   * the actor that started the procedure, or the Referee for its own judgment call.
   */
  private raiseJudgment(working: State, request: Record<string, unknown>, resume: Resume | null, raisedBy: string): Event[] {
    const category = field(request, 'category')
    if (!Object.hasOwn(this.registry.judgmentCategories, category)) {
      const known = Object.keys(this.registry.judgmentCategories).join(', ') || 'none registered'
      throw new IllegalActionError(`no judgment call category '${category}' (known: ${known})`)
    }
    const options = pyList(pyOr(request.options, [])).map((o) => pyStr(o))
    const suggestion = field(request, 'suggestion')
    if (!suggestion) throw new IllegalActionError('a judgment call needs a suggestion')
    if (options.length && !options.includes(suggestion)) {
      throw new IllegalActionError(`the suggestion must be one of ${options.join(', ')}, got ${pyRepr(suggestion)}`)
    }
    const question = field(request, 'question')
    const reason = field(request, 'reason')
    if (this.judgmentOwner(category) === REFEREE) {
      const decided: Event = {
        type: 'judgment_decided',
        category,
        question,
        answer: suggestion,
        reason,
        text: `The Referee decided (${category}): ${question} Answer: ${suggestion}. Reason: ${reason}`,
      }
      return [decided, ...this.resume(working, resume, category, suggestion, raisedBy)]
    }
    const judgments = working.judgments!
    const card: JudgmentCard = {
      id: `j${judgments.next_id}`, category, question, suggestion, reason, options, resume, raised_by: raisedBy,
    }
    judgments.next_id += 1
    judgments.pending.push(card)
    return [{ type: 'judgment_call', judgment: card, text: judgmentText(card) }]
  }

  private resume(working: State, resume: Resume | null, category: string, answer: string, starter: string): Event[] {
    if (resume === null) return []
    return this.runProcedure(working, this.procedure(resume.procedure), resume.inputs, resume.target, starter, {
      category,
      answer,
      data: resume.data,
    })
  }

  private answerJudgment(working: State, command: Record<string, unknown>): Event[] {
    const pending = working.judgments!.pending as JudgmentCard[]
    const card = pending.find((c) => c.id === command.id)
    if (card === undefined) throw new IllegalActionError(`no pending judgment call '${pyStr(command.id)}'`)
    const answer = pyStrip(field(command, 'answer'))
    if (!answer) throw new IllegalActionError('a judgment call needs an answer')
    if (card.options.length && !card.options.includes(answer)) {
      throw new IllegalActionError(`the answer must be one of ${card.options.join(', ')}, got ${pyRepr(answer)}`)
    }
    pending.splice(pending.indexOf(card), 1)
    const answered: Event = {
      type: 'judgment_answered',
      id: card.id,
      category: card.category,
      answer,
      text: `The player answered (${card.category}): ${card.question} Answer: ${answer}.`,
    }
    const events = [answered, ...this.resume(working, card.resume, card.category, answer, card.raised_by)]
    if (card.raised_by === REFEREE) events.push(wake(`the player answered the judgment call: ${card.question}`))
    return events
  }

  /** Run an Auto procedure at once, or keep a Confirm one as a pending proposal. */
  private propose(working: State, command: Record<string, unknown>): Event[] {
    const procedure = this.procedure(command.procedure, REFEREE)
    const raw = pyOr(command.inputs, pyDict()) as Record<string, PyValue>
    const [inputs, target] = prepare(this.registry, procedure, working, raw, REFEREE, this.context)
    if (this.confirmLevel(procedure.name) === AUTO) return this.runProcedure(working, procedure, inputs, target, REFEREE)
    const proposals = working.proposals!
    const proposal: ProposalCard = {
      id: `p${proposals.next_id}`,
      procedure: procedure.name,
      label: procedure.label,
      inputs,
      target,
      reason: field(command, 'reason'),
    }
    proposals.next_id += 1
    proposals.pending.push(proposal)
    return [{ type: 'proposal', proposal, text: proposalText(proposal) }]
  }

  private answer(working: State, command: Record<string, unknown>): Event[] {
    const pending = working.proposals!.pending as ProposalCard[]
    const proposal = pending.find((p) => p.id === command.id)
    if (proposal === undefined) throw new IllegalActionError(`no pending proposal '${pyStr(command.id)}'`)
    const reply = command.answer
    if (typeof reply !== 'string' || !(ANSWERS as readonly string[]).includes(reply)) {
      throw new IllegalActionError(`answer must be one of ${ANSWERS.join(', ')}, got ${pyRepr(reply)}`)
    }
    pending.splice(pending.indexOf(proposal), 1)
    const procedure = this.procedure(proposal.procedure)
    const verb = ANSWER_VERBS[reply]!
    const answered: Event = {
      type: 'proposal_answered',
      id: proposal.id,
      answer: reply,
      text: `The player ${verb} the proposal: ${proposal.label}.`,
    }
    const woken = wake(`the player ${verb} the proposal: ${proposal.label}`)
    if (reply === 'reject') return [answered, woken]
    let { inputs, target } = proposal
    if (reply === 'change') {
      const changes = pyDict(Object.entries(pyOr(command.inputs, pyDict()) as Record<string, PyValue>))
      const fallback = target !== null && target.editable ? target : null
      // The card sends every field back, so an unchanged target keeps its source.
      if (fallback !== null && pyStr(changes.target) === pyStr(fallback.value)) delete changes.target
      const merged = pyDict([...Object.entries(inputs), ...Object.entries(changes)])
      ;[inputs, target] = prepare(this.registry, procedure, working, merged, PLAYER, this.context, fallback)
    }
    const events = [answered, ...this.runProcedure(working, procedure, inputs, target, REFEREE)]
    // A judgment call that now waits for the player wakes the Referee when it is answered.
    if (!events.some((e) => e.type === 'judgment_call')) events.push(woken)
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
  /**
   * Drop the party token at `command.at`: a move of the token inside its area, one step, or a route.
   *
   * An optional `command.snap` says whether the token snaps to the grid, in place of `snap` of the map grid.
   *
   * A drop on no known area, within one grid space of the gap of a known exit out of the party area, is one step
   * through that exit (`gapExit`), so the party can enter an area it has not seen.
   *
   * A route runs its steps in order, each with its triggers. It stops after a step that wakes the Referee, starts
   * combat, or leaves a proposal or a judgment call waiting, or when the ruleset blocks the next step. A refusal of the
   * first step refuses the whole drop. Each `moved` event of a route carries `route: true`, so the web app and the
   * digest show only the route card.
   */
  private drop(working: State, command: Record<string, unknown>): Event[] {
    if (!hasMap(working)) throw new NoConnectionError('the party is on no map')
    const point = dropAt(command)
    const blocks = this.registry.moveBlocks
    let to: string
    try {
      to = dropArea(working, point)
    } catch (error) {
      const way = error instanceof DropError ? gapExit(working, point) : null
      if (way === null) throw error
      const [connection, far] = way
      return this.withTriggers(step(working, far, blocks, this.doors, connection.id), working)
    }
    const at = dropPoint(working, to, point, pyGet(command, 'snap', null))
    const here = partyArea(working)
    if (to === here) {
      setPartyPoint(working, at)
      return []
    }
    const legs = route(working, to)
    const walked = [here]
    const events: Event[] = []
    let stop: string | null = null
    for (const [n, [connection, far]] of legs.entries()) {
      let stepped: Event[]
      try {
        stepped = step(working, far, blocks, this.doors, connection.id)
      } catch (error) {
        if (!(error instanceof MoveBlockedError) || n === 0) throw error
        stop = error.message
        break
      }
      if (legs.length > 1) for (const event of stepped) if (event.type === 'moved') event.route = true
      stepped = this.withTriggers(stepped, working)
      events.push(...stepped)
      if (partyArea(working) !== far) break
      walked.push(far)
      stop = n < legs.length - 1 ? stopReason(working, stepped) : null
      if (stop) break
    }
    if (partyArea(working) === to) setPartyPoint(working, at)
    if (legs.length === 1) return events
    return [routeCard(working, walked, to, stop), ...events]
  }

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
    return this.settingsStore.get('judgment', category, ASK)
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


/** The point `[x, y]` of a drop command. Throws `IllegalActionError` unless `at` is a list of two numbers. */
function dropAt(command: Record<string, unknown>): Point {
  const at = pyGet(command, 'at', null)
  if (!(Array.isArray(at) && at.length === 2 && at.every((v) => typeof v === 'number'))) {
    throw new IllegalActionError(`a drop needs a point [x, y] in map units, got ${pyRepr(at)}`)
  }
  return [at[0] as number, at[1] as number]
}

/** Why a route stops after a step with `events`, or null when it goes on. */
function stopReason(working: State, events: Event[]): string | null {
  if (truthy(working.combat as PyValue)) return 'combat started'
  if (events.some((e) => e.type === 'judgment_call')) return 'a judgment call waits for the player'
  if (events.some((e) => e.type === 'proposal')) return 'a proposal waits for the player'
  return (events.find((e) => e.type === WAKE)?.reason as string | undefined) ?? null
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
  if (key === 'budget' && !(Number.isInteger(value) && (value as number) > 0)) {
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
