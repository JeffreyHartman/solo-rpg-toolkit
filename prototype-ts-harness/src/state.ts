/**
 * The engine state as `engine/state.json` stores it (ADR 0006), with the secrets the player view drops.
 * `web/src/lib/protocol.ts` types the same state after the player view.
 */
import type { Fog, Point, ShapePart } from '../../web/src/lib/protocol.ts'

export type { Fog, Point, ShapePart }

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

export interface Door {
  state: 'open' | 'closed' | 'locked'
  lock_known?: boolean
  secret?: 'hidden' | 'found'
  trap?: Trap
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

export interface Link {
  id: string
  area: string
  label: string
  target: { map: string; area: string } | null
  at?: Point
  door?: Door
}

export interface Token {
  id: string
  kind: 'party' | 'monster' | 'npc'
  ref: string
  area: string
  x: number | null
  y: number | null
  label?: string
}

export interface Grid {
  type: 'square' | 'none'
  size: number
  distance: number
  units: string
  snap: boolean
}

export interface GameMap {
  name: string
  source: { kind: 'generator' | 'module' | 'referee'; plugin?: string }
  fog: 'hidden' | 'known'
  facts: Record<string, unknown>
  record: string | null
  stocker: string | null
  plugins: Record<string, unknown>
  grid: Grid
  background: { kind: 'none' }
  size?: [number, number]
  ground?: string
  areas: Record<string, Area>
  connections: Connection[]
  links: Link[]
  tokens: Token[]
}

export interface Member {
  name: string
  hp?: { value: number; max: number }
  conditions?: string[]
  [key: string]: unknown
}

export interface State {
  version: number
  session: number
  party: { members: Member[]; gear?: { name: string; quantity: number }[]; coins?: Record<string, number> }
  maps: Record<string, GameMap>
  active_map: string | null
  combat?: unknown
  light?: unknown[]
  proposals?: { pending: unknown[]; next_id: number }
  judgments?: { pending: unknown[]; next_id: number }
  referee_cursor?: number
  [key: string]: unknown
}

/** `value` for an error message: a string as it is, anything else as JSON, as Python's f-string shows a value. */
export function show(value: unknown): string {
  return typeof value === 'string' ? value : (JSON.stringify(value) ?? String(value))
}

/** A wake event: `reason` says what the Referee must answer. */
export function wake(reason: string): Event {
  return { type: WAKE, reason, text: `The Referee must answer: ${reason}` }
}

export function hasWake(events: Event[]): boolean {
  return events.some((e) => e.type === WAKE)
}
