/**
 * The engine state as `engine/state.json` stores it (ADR 0006), with the secrets that the player view drops, and the
 * events and actors of `Engine.act`. `packages/shared/src/protocol.ts` types the same state after the player view.
 */
import type {
  Area, Combat, Command, Connection as PlayerConnection, DoorState, EngineEvent as Event, Fog, GameMap as PlayerMap,
  Grid, Item, KeptCheck, LightSource, Link as PlayerLink, Member, Party, Point, Proposal, ShapePart, Token,
} from '@solo-rpg/shared/protocol'
import type { JudgmentCard } from './judgment.ts'
import type { PyDict } from './python.ts'

export type { Area, Command, Event, Fog, Grid, Item, Member, Point, ShapePart, Token }

/** The actor of a command from the web app. */
export const PLAYER = 'player'
/** The actor of a command from a Referee tool. */
export const REFEREE = 'referee'
export const ACTORS = [PLAYER, REFEREE] as const
export type Actor = (typeof ACTORS)[number]

/** The event type that tells the server the world must answer, so a Referee turn starts (ADR 0005). */
export const WAKE = 'wake'

export interface Trap {
  state: 'hidden' | 'found' | 'spent'
  text: string
  resets?: boolean
}

/** A door on a connection or a link; `doorstate.ts` describes it. */
export interface Door {
  state: DoorState
  lock_known?: boolean
  secret?: 'hidden' | 'found'
  trap?: Trap | null
}

export interface Connection extends Omit<PlayerConnection, 'door' | 'gap'> {
  door?: Door
}

/**
 * A one-way way out of `area` to the area `target.area` of the map `target.map`. A null target leads to no map yet.
 * `time` is the seconds that taking it passes; a link without it is instant.
 */
export interface Link extends Omit<PlayerLink, 'door' | 'target'> {
  target?: { map: string; area: string } | null
  door?: Door
}

/** One map of the save format; `mapstate.ts` describes it. */
export interface GameMap extends Omit<PlayerMap, 'areas' | 'connections' | 'links'> {
  record: string | null
  stocker: string | null
  plugins: PyDict<Record<string, unknown>>
  size?: [number, number]
  areas: PyDict<Area>
  connections: Connection[]
  links: Link[]
}

export interface State {
  version: number
  session: number
  party: Party
  items?: Item[]
  maps: PyDict<GameMap>
  active_map: string | null
  combat?: Combat | null
  light?: LightSource[]
  proposals?: { pending: Proposal[]; next_id: number }
  judgments?: { pending: JudgmentCard[]; next_id: number }
  /** The check requests that no plugin answers, until the Referee resolves each (`commands/checks.ts`). */
  check_requests?: KeptCheck[]
  referee_cursor?: number
  /** Engine time: whole seconds since the campaign started (`time.ts`). */
  time?: number
  /** The number of the last id that `nextId` gave, by id prefix. */
  next_ids?: Record<string, number>
  [key: string]: unknown
}

/** A new id of `prefix` and a number, such as `c3`, that `state` has never given before. */
export function nextId(state: State, prefix: string): string {
  const given = (state.next_ids ??= {})
  given[prefix] = (given[prefix] ?? 0) + 1
  return `${prefix}${given[prefix]}`
}

/** The roll fields of a mechanics card that rolls no dice, such as an edit or a resolved check. */
export function noRoll(): { dice: string; rolls: number[]; total: null } {
  return { dice: '', rolls: [], total: null }
}

/** A wake event: `reason` says what the Referee must answer. */
export function wake(reason: string): Event {
  return { type: WAKE, reason, text: `The Referee must answer: ${reason}` }
}

export function hasWake(events: Event[]): boolean {
  return events.some((e) => e.type === WAKE)
}
