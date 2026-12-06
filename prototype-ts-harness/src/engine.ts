/**
 * The engine, ported from `engine.py` for the slice: the only owner of the state (ADR 0001), with `act` as the one
 * entry point for every change and `move` as its one command. The slice has no plugin registry, so no ruleset adds
 * commands, triggers, actions, fields, procedures, rules or a clock.
 */
import { existsSync } from 'node:fs'
import { CampaignPaths, loadJson, loadState, writeJson } from './campaign.ts'
import { ActorError, RefereeTurnError, UnknownCommandError } from './errors.ts'
import { readHistory, recordHistory } from './history.ts'
import { activeMap, areaOf, hasMap, partyArea } from './mapstate.ts'
import { moveActions, step, takeLink } from './moves.ts'
import { recordPaths } from './records.ts'
import { routes } from './routes.ts'
import { show, type Event, type State } from './state.ts'
import { appendRawLog } from './vault.ts'
import type { Action, CampaignSettings, Route, SessionCard as ProtocolSessionCard, StatusLine } from '../../web/src/lib/protocol.ts'

export const PLAYER = 'player'
export const REFEREE = 'referee'
export const ACTORS = [PLAYER, REFEREE] as const
export type Actor = (typeof ACTORS)[number]

export const SESSION_STARTED = 'session_started'

export const REFEREE_DEFAULTS = { model: 'sonnet', effort: 'low', budget: 60_000 } as const

export interface Command {
  type?: unknown
  [field: string]: unknown
}

export class Engine {
  readonly paths: CampaignPaths
  private state_: State
  private readonly settings_: Record<string, Record<string, unknown>>
  /** The server sets this while a Referee turn runs or waits to run. The engine then refuses player commands. */
  refereeTurnRunning = false

  constructor(paths: CampaignPaths, state: State) {
    this.paths = paths
    state.party.gear ??= []
    state.party.coins ??= {}
    state.light ??= []
    state.proposals ??= { pending: [], next_id: 1 }
    state.judgments ??= { pending: [], next_id: 1 }
    state.referee_cursor ??= 0
    this.state_ = state
    this.settings_ = existsSync(paths.campaignSettings) ? loadJson(paths.campaignSettings) : {}
  }

  /**
   * Run one command for `actor` and return its events in order. The caller sets the actor; the engine never reads it
   * from the command. The state, the raw log and the chat history change only if the command succeeds.
   */
  act(command: Command, actor: string = PLAYER): Event[] {
    if (!(ACTORS as readonly string[]).includes(actor)) throw new ActorError(`actor must be one of ${ACTORS.join(', ')}, got '${actor}'`)
    if (actor === PLAYER && this.refereeTurnRunning) throw new RefereeTurnError('the Referee is taking its turn; wait for it to finish')
    const working = structuredClone(this.state_)
    const events = this.command(working, command)
    this.state_ = working
    writeJson(this.paths.state, this.state_)
    appendRawLog(this.paths, this.state_.session, events)
    if (events.length) recordHistory(this.paths, this.state_.session, [{ type: 'events', events }])
    return events
  }

  private command(working: State, command: Command): Event[] {
    if (command.type === 'move' && 'link' in command) return takeLink(working, command.link)
    if (command.type === 'move') return step(working, command.to, command.connection)
    throw new UnknownCommandError(`no plugin handles command '${show(command.type)}'`)
  }

  state(): State {
    return structuredClone(this.state_)
  }

  /** The action buttons of the table. Before the party is placed on a map, there are none. */
  availableActions(): Action[] {
    return hasMap(this.state_) ? moveActions(this.state()) : []
  }

  /** What a drop of the party token on each known or explored area of the active map would run. */
  routes(): Record<string, Route> {
    if (!hasMap(this.state_) || this.state_.combat) return {}
    return routes(this.state_)
  }

  /** The ruleset's part of the status line. The slice has no ruleset, so it has no clock and lights nothing. */
  statusLine(): StatusLine {
    return { clock: null, light_sources: [] }
  }

  settings(): CampaignSettings {
    const saved = this.settings_.referee ?? {}
    const referee = Object.fromEntries(Object.entries(REFEREE_DEFAULTS).map(([k, d]) => [k, saved[k] ?? d]))
    return { confirm: [], options: [], judgment: [], referee: referee as unknown as CampaignSettings['referee'] }
  }

  recordPaths(): string[] {
    return recordPaths(this.paths.vault, this.paths.referee)
  }

  /**
   * The "Session N starts" card: the map, the party's area, and each member's HP and conditions. It goes into the
   * chat history but not into the raw log, and a session records one card.
   */
  sessionCard(): SessionCard {
    const state = this.state_
    const placed = hasMap(state)
    const fields = {
      type: SESSION_STARTED as typeof SESSION_STARTED,
      session: state.session,
      map: placed ? activeMap(state).name : null,
      area: placed ? areaOf(state, partyArea(state)).name : null,
      members: state.party.members.map((m) => ({ name: m.name, hp: m.hp ?? null, conditions: [...(m.conditions ?? [])] })),
    }
    const card: SessionCard = { ...fields, text: sessionCardText(fields) }
    const carded = readHistory(this.paths).some(
      (e) => e.session === state.session && e.type === 'events' && e.events.some((ev) => ev.type === SESSION_STARTED),
    )
    if (!carded) recordHistory(this.paths, state.session, [{ type: 'events', events: [{ ...card }] }])
    return card
  }
}

type SessionCard = ProtocolSessionCard & { type: typeof SESSION_STARTED; text: string }

function sessionCardText(card: Omit<SessionCard, 'text'>): string {
  const parts = [`Session ${card.session} starts.`]
  if (card.map !== null) parts.push(`${card.map}, ${card.area}.`)
  for (const member of card.members) {
    const hp = member.hp
    const details = [...(hp !== null && typeof hp === 'object' ? [`HP ${hp.value}/${hp.max}`] : []), ...member.conditions]
    parts.push(details.length ? `${member.name}: ${details.join(', ')}.` : `${member.name}.`)
  }
  return parts.join(' ')
}

export function openCampaign(root: string): Engine {
  const paths = new CampaignPaths(root)
  return new Engine(paths, loadState(paths))
}
