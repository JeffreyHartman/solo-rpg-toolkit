/**
 * The engine state as `engine/state.json` stores it (ADR 0006), with the secrets that the player view drops, and the
 * events and actors of `Engine.act`. `packages/shared/src/protocol.ts` types the same state after the player view.
 */
import type { Command, Fog, KeptCheck, Point, ShapePart } from '@solo-rpg/shared/protocol'
import type { PyDict } from './python.ts'

export type { Command, Fog, Point, ShapePart }

/** The actor of a command from the web app. */
export const PLAYER = 'player'
/** The actor of a command from a Referee tool. */
export const REFEREE = 'referee'
export const ACTORS = [PLAYER, REFEREE] as const
export type Actor = (typeof ACTORS)[number]

/** The event type that tells the server the world must answer, so a Referee turn starts (ADR 0005). */
export const WAKE = 'wake'

/** One thing that happened: a `type`, a `text` line for the log, and data fields. */
export interface Event {
  type: string
  text?: string
  [field: string]: unknown
}

export interface Trap {
  state: 'hidden' | 'found' | 'spent'
  text: string
  resets?: boolean
}

/** A door on a connection or a link; `doorstate.ts` describes it. */
export interface Door {
  state: 'open' | 'closed' | 'locked'
  lock_known?: boolean
  secret?: 'hidden' | 'found'
  trap?: Trap | null
}

export interface Area {
  name: string
  fog: Fog
  shape?: ShapePart[]
  terrain?: string
  features?: { label: string; at: Point; kind?: string }[]
  description?: string
  [key: string]: unknown
}

export interface Connection {
  id: string
  a: string
  b: string
  label?: string
  door?: Door
}

/**
 * A one-way way out of `area` to the area `target.area` of the map `target.map`. A null target leads to no map yet.
 * `time` is the seconds that taking it passes; a link without it is instant.
 */
export interface Link {
  id: string
  area: string
  label: string
  target?: { map: string; area: string } | null
  at?: Point
  time?: number
  door?: Door
}

export interface Token {
  id: string
  kind: 'party' | 'monster' | 'npc' | 'body'
  ref: string
  area: string
  x: number | null
  y: number | null
  label?: string
  [key: string]: unknown
}

export interface Grid {
  type: 'square' | 'none'
  size: number
  distance: number
  units: string
  snap: boolean
}

/** One map of the save format; `mapstate.ts` describes it. */
export interface GameMap {
  name: string
  source: { kind: 'generator' | 'module' | 'referee'; plugin?: string }
  fog: 'hidden' | 'known'
  facts: Record<string, unknown>
  record: string | null
  stocker: string | null
  /** True on a map where the party is safe, and absent on any other. */
  settlement?: true
  plugins: PyDict<Record<string, unknown>>
  grid: Grid
  background: { kind: 'none' }
  size?: [number, number]
  ground?: string
  areas: PyDict<Area>
  connections: Connection[]
  links: Link[]
  tokens: Token[]
}

export interface Member {
  /** The id that `addMember` of `party.ts` gives, such as `c1` (ADR 0012). No screen shows it. */
  id: string
  name: string
  hp?: { value: number; max: number }
  conditions?: string[]
  /** Coin key to amount, with the coins that the ruleset names. A ruleset with no coins leaves it out. */
  coins?: Record<string, number>
  [key: string]: unknown
}

/** One item record (ADR 0011); `items.ts` describes it. */
export interface Item {
  id: string
  name: string
  quantity: number
  /** A member id or `party`. */
  carrier: string
  kind: string
  data: Record<string, unknown>
}

export interface State {
  version: number
  session: number
  party: { members: Member[]; coins?: Record<string, number>; [key: string]: unknown }
  items?: Item[]
  maps: PyDict<GameMap>
  active_map: string | null
  combat?: unknown
  light?: unknown[]
  proposals?: { pending: unknown[]; next_id: number }
  judgments?: { pending: unknown[]; next_id: number }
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
