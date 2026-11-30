// PROTOTYPE (#54). The ADR 0006 fields for a map with source `referee`. Keys marked PROPOSED are not in the ADR.
import type { Pt, Shape } from '../map/data'
export type { Pt, Shape }

export type Door = 'open' | 'closed' | 'locked' | 'secret'

export interface Feature {
  label: string
  at: Pt
  /** PROPOSED: an icon name. Unknown names draw a plain mark. */
  kind?: string
}
export interface Detail {
  /** PROPOSED: a render-only terrain patch inside an area, for example a pool in a cave. No hit test. */
  terrain: string
  shape: Shape[]
}
export interface RArea {
  id: string
  name: string
  shape?: Shape[]
  terrain?: string
  features?: Feature[]
  details?: Detail[]
}
export interface Connection {
  id: string
  a: string
  b: string
  label?: string
  door?: Door
  at?: Pt
}
export interface RLink {
  id: string
  area: string
  label: string
  at?: Pt
  target: { map: string; area: string } | null
}
export interface RefereeMap {
  id: string
  name: string
  kind: string
  source: { kind: 'referee' }
  grid: { type: 'square' | 'none'; size: number; distance: number; units: string }
  size: [number, number]
  /** PROPOSED: the terrain for the space outside every area (rock, grass, sea). */
  ground?: string
  areas: RArea[]
  connections: Connection[]
  links: RLink[]
  facts: Record<string, unknown>
}
