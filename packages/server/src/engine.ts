/**
 * The engine, ported from `engine.py`: the only owner of the state (ADR 0001), with `act` as the one entry point for
 * every change. The command handlers live in one module for each command family under `commands/`.
 *
 * The plugin registry is not ported yet, so no ruleset adds commands, triggers, actions, fields, procedures, rules,
 * door procedures, move blocks or a clock, and `act` writes no vault notes.
 */
import type {
  Action, CampaignSettings as SettingsRows, Citation, CreationForm, FieldSpecs, MenuProcedure, RefereeSettings, Route,
  SessionCard as SessionCardFields, StatusLine,
} from '@solo-rpg/shared/protocol'
import { CampaignPaths, loadJson, loadState, writeJson } from './campaign.ts'
import type { CommandFamily, CommandRules } from './commands/command.ts'
import { DoorRules, doorCommands } from './commands/doors.ts'
import { moveActions, moveCommands } from './commands/moves.ts'
import { ActorError, RefereeTurnError, UnknownCommandError } from './errors.ts'
import { readHistory, recordHistory } from './history.ts'
import { activeMap, area, hasMap, partyArea } from './mapstate.ts'
import { pyCopy, pyDict, pyRepr, pyStr } from './python.ts'
import { recordPaths } from './records.ts'
import { routes } from './routes.ts'
import { RandomDice, type DiceSource } from './rng.ts'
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

/** The "Session N starts" card, as `Engine.sessionCard` returns it. */
export type SessionCard = SessionCardFields & { type: typeof SESSION_STARTED; text: string }

export class Engine {
  readonly paths: CampaignPaths
  readonly dice: DiceSource
  private current: State
  private readonly settingsStore: CampaignSettings
  private readonly rules: CommandRules
  /** The server sets this while a Referee turn runs or waits to run. The engine then refuses player commands. */
  refereeTurnRunning = false

  /** `rules` stands in for the plugin registry, which builds the door procedures and the move blocks. */
  constructor(paths: CampaignPaths, state: State, rules: Partial<CommandRules>, dice: DiceSource) {
    this.paths = paths
    this.dice = dice
    state.party.gear ??= []
    state.party.coins ??= {}
    state.light ??= []
    state.proposals ??= { pending: [], next_id: 1 }
    state.judgments ??= { pending: [], next_id: 1 }
    state[REFEREE_CURSOR] ??= 0
    this.current = state
    this.settingsStore = new CampaignSettings(paths.campaignSettings)
    this.rules = { doors: rules.doors ?? new DoorRules(), moveBlocks: rules.moveBlocks ?? [] }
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
    const events = this.run(working, command, actor as Actor)
    this.current = working
    writeJson(this.paths.state, this.current)
    appendRawLog(this.paths, this.current.session, events)
    if (events.length) recordHistory(this.paths, this.current.session, [{ type: 'events', events }])
    return events
  }

  private run(working: State, command: Record<string, unknown>, actor: Actor): Event[] {
    const kind = command.type
    if (typeof kind === 'string' && Object.hasOwn(ACTOR_COMMANDS, kind) && ACTOR_COMMANDS[kind] !== actor) {
      throw new ActorError(`only the ${ACTOR_COMMANDS[kind]} can send '${kind}'`)
    }
    const handler = typeof kind === 'string' && Object.hasOwn(ENGINE_COMMANDS, kind) ? ENGINE_COMMANDS[kind] : undefined
    if (handler === undefined) throw new UnknownCommandError(`no plugin handles command '${pyStr(kind)}'`)
    return handler({ state: working, command, actor, rules: this.rules })
  }

  /** A copy of the state, which the caller may change. */
  state(): State {
    return pyCopy(this.current)
  }

  /** The action buttons of the table. Before the party is placed on a map, there are none. */
  availableActions(): Action[] {
    const snapshot = this.state()
    return hasMap(snapshot) ? moveActions(snapshot, this.rules.doors) : []
  }

  /** What a drop of the party token on each known or explored area of the active map would run (`routes.routes`). */
  routes(): Record<string, Route> {
    if (!hasMap(this.current) || this.current.combat) return {}
    return routes(this.current)
  }

  /** The ruleset's part of the status line: its clock text or null, and the light sources it gives a burn time for. */
  statusLine(): StatusLine {
    return { clock: null, light_sources: [] }
  }

  /** The field specs of the campaign's plugins, under `member`, `party`, `campaign` and `combat`. */
  fieldSpecs(): FieldSpecs {
    return { member: [], party: [], campaign: [], combat: [] }
  }

  /** The creation procedure's name, label and inputs, or null when the ruleset marks none. */
  creationForm(): CreationForm | null {
    return null
  }

  /** Each procedure that the player can start, in registration order. */
  procedureMenu(): MenuProcedure[] {
    return []
  }

  /** The citation of every rule in the rule index, by key. */
  ruleCitations(): Record<string, Citation> {
    return {}
  }

  /** The campaign settings the engine owns, one list of rows per section, for the settings menu. */
  settings(): SettingsRows {
    const referee = pyDict(
      Object.entries(REFEREE_DEFAULTS).map(([key, fallback]) => [key, this.settingsStore.get('referee', key, fallback)]),
    )
    return { confirm: [], options: [], judgment: [], referee: referee as unknown as RefereeSettings }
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

/**
 * Load the campaign folder `root`. Throws `CampaignVersionError` for a state with no `version` or another version.
 * The plugins that its `campaign.json` names are not registered yet.
 */
export function openCampaign(root: string, rules: Partial<CommandRules> = {}, dice: DiceSource = new RandomDice()): Engine {
  const paths = new CampaignPaths(root)
  // cli.py names campaign.json when a folder holds no campaign, so it is read first.
  loadJson(paths.settings)
  return new Engine(paths, loadState(paths), rules, dice)
}
