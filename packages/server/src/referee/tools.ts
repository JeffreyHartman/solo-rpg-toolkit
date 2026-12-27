/**
 * The engine tools the Referee can call, and the labels the UI shows for every tool, ported from `referee/tools.py`.
 * `create_character` and `edit` are in `edit-tools.ts`, the map tools in `map-tools.ts`, and `read_rule` is in
 * `rule-tools.ts`, and `resolve_check` in `check-tools.ts`. `command-tools.ts` makes a tool of each plugin command that the
 * Referee can start.
 */
import { existsSync } from 'node:fs'
import { basename, isAbsolute, relative, sep } from 'node:path'
import type { CampaignPaths } from '../campaign.ts'
import { wayName } from '../doors.ts'
import type { Engine } from '../engine.ts'
import { HarnessError } from '../errors.ts'
import { activeMap, activeMapId, hasMap, partyArea } from '../mapstate.ts'
import { pyDict, pyEquals, pyGet, pyOr, pyResolve, pyStr, pyStrip, truthy, type PyValue, pyPath } from '../python.ts'
import { REFEREE, type Event, type State } from '../state.ts'
import { checkTools } from './check-tools.ts'
import { commandTools } from './command-tools.ts'
import { CREATE_CHARACTER_TOOL, EDIT_TOOL } from './edit-tools.ts'
import { getsPlayerView, type TurnKind } from './base.ts'
import { ENGINE_TOOL_PREFIX, PathGuard } from './guard.ts'
import { MAP_TOOLS, mapAreaNameIn } from './map-tools.ts'
import { READ_RULE } from './rule-tools.ts'
import { TIME_GUIDE, timeTools } from './time-tools.ts'

export const SECRET_NOTES = "the Referee's secret notes"

/** The full name of the `end_session` tool, after which the server runs End session. */
export const END_SESSION_TOOL = `${ENGINE_TOOL_PREFIX}end_session`

export interface ToolOutcome {
  output: unknown
  events: Event[]
}

/** The Referee turn that runs: its kind, and the state in its `<state>` block, or null before the first turn. */
interface Turn {
  kind: TurnKind
  block: State | null
}

export interface EngineTool {
  name: string
  description: string
  /** A JSON Schema of type `object`. */
  inputSchema: Record<string, unknown>
  label: (engine: Engine, args: Record<string, unknown>) => string
  run: (engine: Engine, args: Record<string, unknown>, turn: Turn) => ToolOutcome
}

const NO_INPUTS: Record<string, unknown> = { type: 'object', properties: {}, required: [] }

const PROPOSE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    procedure: { type: 'string' },
    inputs: { type: 'object' },
    reason: { type: 'string' },
  },
  required: ['procedure', 'inputs', 'reason'],
}

const JUDGMENT_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    category: { type: 'string' },
    question: { type: 'string' },
    suggestion: { type: 'string' },
    reason: { type: 'string' },
    options: { type: 'array', items: { type: 'string' } },
  },
  required: ['category', 'question', 'suggestion', 'reason', 'options'],
}

const MOVE_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    to: { type: 'string', description: 'A connected area of the active map, by area id.' },
    link: { type: 'string', description: 'A link out of the party area, by link id. Give `to` or `link`, not both.' },
    connection: { type: 'string', description: 'With `to`: the connection to take, by id, when two join the same areas.' },
  },
}

function areaName(engine: Engine, areaId: unknown): string {
  const shown = engine.playerState() as unknown as State
  return mapAreaNameIn(shown, activeMapId(shown), areaId)
}

function move(engine: Engine, args: Record<string, unknown>): ToolOutcome {
  let command: Record<string, unknown>
  if (truthy(args.link as PyValue)) command = { type: 'move', link: args.link }
  else {
    command = { type: 'move', to: pyGet(args, 'to', null) }
    if (truthy(args.connection as PyValue)) command.connection = args.connection
  }
  const events = engine.act(command, REFEREE)
  const state = engine.state()
  return { output: { events, map: activeMapId(state), area: partyArea(state) }, events }
}

function moveLabel(engine: Engine, args: Record<string, unknown>): string {
  if (!truthy(args.link as PyValue)) return `Moving to ${areaName(engine, args.to)}`
  const state = engine.state()
  const links = hasMap(state) ? (activeMap(state).links ?? []) : []
  const link = links.find((k) => k.id === args.link)
  return `Taking the ${link ? wayName(state, link, link.area) : pyStr(args.link)}`
}

function propose(engine: Engine, args: Record<string, unknown>): ToolOutcome {
  const events = engine.act(
    {
      type: 'propose',
      procedure: pyGet(args, 'procedure', null),
      inputs: pyOr(args.inputs, pyDict()),
      reason: pyGet(args, 'reason', ''),
    },
    REFEREE,
  )
  let output: Record<string, unknown>
  if (events.length && events[0]!.type === 'proposal') {
    output = { status: 'waiting for the player', proposal: events[0]!.proposal }
  } else {
    output = { status: 'ran', events }
  }
  return { output, events }
}

function judgmentCall(engine: Engine, args: Record<string, unknown>): ToolOutcome {
  const events = engine.act(
    {
      type: 'judgment',
      category: pyGet(args, 'category', null),
      question: pyGet(args, 'question', ''),
      suggestion: pyGet(args, 'suggestion', ''),
      reason: pyGet(args, 'reason', ''),
      options: pyOr(args.options, []),
    },
    REFEREE,
  )
  let output: Record<string, unknown>
  if (events[0]!.type === 'judgment_decided') {
    output = { status: 'decided', answer: events[0]!.answer, reason: events[0]!.reason }
  } else {
    output = { status: 'waiting for the player', judgment: events[0]!.judgment }
  }
  return { output, events }
}

function procedureLabel(engine: Engine, name: unknown): string {
  const found = engine.procedures().find((p) => p.name === name)
  return found ? (found.label as string) : pyStr(name)
}

function outOfCharacterNote(engine: Engine, args: Record<string, unknown>, turn: Turn): ToolOutcome {
  const text = pyStrip(pyStr(pyOr(args.text, '')))
  if (!text) throw new HarnessError('The note is empty.')
  return { output: { status: 'noted' }, events: [engine.logNote(text, turn.kind === 'out-of-character')] }
}

/** The state that the Referee gets in a turn of `kind`. */
function turnState(engine: Engine, kind: TurnKind): State {
  return getsPlayerView(kind) ? (engine.playerState() as unknown as State) : engine.refereeState()
}

function changedState(engine: Engine, { kind, block }: Turn): State | string {
  const state = turnState(engine, kind)
  const same = pyEquals(state as unknown as PyValue, block as unknown as PyValue)
  return same ? 'Unchanged: the <state> block of this turn still holds.' : state
}

export const ENGINE_TOOLS: EngineTool[] = [
  {
    name: 'state',
    description:
      'Return the available actions, the procedures you can propose, the creation ' +
      'procedure and its inputs, the map facts that the plugins read, with the default of each on a map that does not ' +
      'set it, and the make procedures of the generators, with their parameters, for make_map with source generator, ' +
      'and the stockers, for the stocker of make_map and set_map. Its `state` is the new engine state snapshot when something ' +
      'changed since the <state> block of this turn, and else a line that says that the block still holds. The snapshot has the id of each ' +
      'party member, which every command that names a member takes, and the id and carrier of each item in `state.items`.',
    inputSchema: NO_INPUTS,
    label: () => 'Checking the state',
    run: (engine, _args, turn) => ({
      output: {
        state: changedState(engine, turn),
        actions: engine.availableActions().map(({ group: _group, ...action }) => action),
        procedures: engine.procedures(),
        creation: engine.creationForm(),
        judgment_categories: engine.settings().judgment,
        map_facts: engine.mapFacts(),
        make_procedures: engine.makeProcedures(),
        stockers: engine.stockers(),
      },
      events: [],
    }),
  },
  {
    name: 'propose',
    description:
      "Propose a procedure for the player's action, by procedure name, with its inputs and a short reason. " +
      'Use only the inputs that `procedures` in the state tool lists for that procedure, and pass {} for a ' +
      'procedure with no inputs. An input of type member takes the id of a party member, from `state.party.members`. ' +
      'An Auto procedure runs at once and returns its events. A Confirm procedure becomes a proposal card that waits for the player to confirm, change, or reject it.',
    inputSchema: PROPOSE_SCHEMA,
    label: (engine, args) => `Proposing ${procedureLabel(engine, args.procedure)}`,
    run: propose,
  },
  {
    name: 'judgment_call',
    description:
      'Raise a judgment call for a decision the rules leave open, with your suggested answer and the reason. ' +
      "When the player owns the category, a card waits for the player's answer. When the Referee owns it, your " +
      'suggestion is the decision and the log records your reason. `options` lists the answers the player may pick ' +
      'from; pass [] to leave the answer free.',
    inputSchema: JUDGMENT_SCHEMA,
    label: () => 'Raising a judgment call',
    run: judgmentCall,
  },
  {
    name: 'move',
    description:
      'Move the party one step: to a connected area by area id (`to`), or through a link out of the party area by ' +
      'link id (`link`). A link moves the party to its target map, which becomes the active map. A link with no ' +
      'target moves nothing and wakes you to make the map. Refused during combat.',
    inputSchema: MOVE_SCHEMA,
    label: moveLabel,
    run: move,
  },
  ...MAP_TOOLS,
  CREATE_CHARACTER_TOOL,
  EDIT_TOOL,
  {
    name: 'out_of_character_note',
    description:
      'Tell the player something about the harness, not the story. The raw log keeps it.',
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
    label: () => 'Noting a harness gap',
    run: outOfCharacterNote,
  },
  READ_RULE,
  {
    name: 'end_session',
    description:
      'End the session when the player asks to stop. After this turn the harness runs End session: ' +
      'you write the clean session note and update the records, then the next session starts.',
    inputSchema: NO_INPUTS,
    label: () => 'Ending the session',
    run: endSession,
  },
]

function endSession(engine: Engine, _args: Record<string, unknown>, turn: Turn): ToolOutcome {
  if (turn.kind === 'write-up') return { output: { status: 'The session is already ending. Write the session note now.' }, events: [] }
  const session = engine.state().session
  if (!existsSync(engine.paths.rawLog(session))) throw new HarnessError(`Session ${session} has no play to write up yet.`)
  return {
    output: {
      status: 'The session ends after this turn. Say goodbye and end your turn; the harness then asks you to write the session note.',
    },
    events: [],
  }
}

export class RefereeTools {
  readonly engine: Engine
  readonly paths: CampaignPaths
  private readonly guard: PathGuard
  private readonly engineTools: Record<string, EngineTool>
  private turn: Turn = { kind: 'play', block: null }

  /**
   * `tools` are the engine tools. The time tools of `engine`, its `resolve_check` tool, then the tools of its plugin
   * commands follow them.
   */
  constructor(engine: Engine, paths: CampaignPaths, tools: EngineTool[] = ENGINE_TOOLS) {
    this.engine = engine
    this.paths = paths
    this.guard = new PathGuard(paths)
    const engineTools: Record<string, EngineTool> = {}
    for (const tool of [...tools, ...timeTools(engine), ...checkTools(engine), ...commandTools(engine)]) engineTools[tool.name] = tool
    this.engineTools = engineTools
  }

  /** The Referee guides of the system prompt: the time rules when the time tools are offered, then the plugin guides. */
  get guides(): string[] {
    return [...(Object.hasOwn(this.engineTools, 'pass_time') ? [TIME_GUIDE] : []), ...this.engine.refereeGuides()]
  }

  /** The engine tools, in the order of registration. */
  get engineToolList(): EngineTool[] {
    return Object.values(this.engineTools)
  }

  get engineToolNames(): string[] {
    return Object.keys(this.engineTools).map((name) => ENGINE_TOOL_PREFIX + name)
  }

  /** Start a turn of `kind`, and return the state for the `<state>` block of its prompt. */
  startTurn(kind: TurnKind): State {
    const block = turnState(this.engine, kind)
    this.turn = { kind, block }
    return block
  }

  /** The reason to deny this call in the turn that runs, or null to allow it. */
  denial(tool: string, toolInput: Record<string, unknown>): string | null {
    return this.guard.check(tool, toolInput, this.turn.kind)
  }

  /** Run an engine tool by its full or short name. Raises `HarnessError` on refusal. */
  runEngine(tool: string, args: Record<string, unknown>): ToolOutcome {
    const short = tool.startsWith(ENGINE_TOOL_PREFIX) ? tool.slice(ENGINE_TOOL_PREFIX.length) : tool
    if (!Object.hasOwn(this.engineTools, short)) throw new HarnessError(`no engine tool '${tool}'`)
    return this.engineTools[short]!.run(this.engine, args, this.turn)
  }

  label(tool: string, toolInput: Record<string, unknown>): string {
    const short = tool.startsWith(ENGINE_TOOL_PREFIX) ? tool.slice(ENGINE_TOOL_PREFIX.length) : tool
    if (tool.startsWith(ENGINE_TOOL_PREFIX) && Object.hasOwn(this.engineTools, short)) {
      return this.engineTools[short]!.label(this.engine, toolInput)
    }
    const target = pyOr(toolInput.file_path, pyOr(toolInput.path, ''))
    const place = truthy(target as PyValue) ? this.display(target as string) : 'the notes'
    if (tool === 'Read') return `Reading ${place}`
    if (tool === 'Write') return `Writing ${place}`
    if (tool === 'Edit') return `Editing ${place}`
    if ((tool === 'Glob' || tool === 'Grep') && (place === SECRET_NOTES || pyStr(pyGet(toolInput, 'pattern', '')).includes(basename(this.paths.referee)))) {
      return `Searching ${SECRET_NOTES}`
    }
    if (tool === 'Glob') return `Looking for ${pyStr(pyGet(toolInput, 'pattern', 'notes'))}`
    if (tool === 'Grep') return `Searching ${place} for '${pyStr(pyGet(toolInput, 'pattern', ''))}'`
    return `Using ${tool}`
  }

  /** Name a path for the player: vault-relative, and never a referee folder file name. */
  private display(raw: string): string {
    const path = pyResolve(isAbsolute(raw) ? raw : pyPath(this.paths.vault, raw))
    if (within(pyResolve(this.paths.referee), path)) return SECRET_NOTES
    const vault = pyResolve(this.paths.vault)
    if (within(vault, path)) {
      const shown = relative(vault, path).split(sep).join('/')
      return shown === '' ? 'the notes' : shown
    }
    return raw
  }
}

function within(folder: string, path: string): boolean {
  return path === folder || path.startsWith(folder + sep)
}
