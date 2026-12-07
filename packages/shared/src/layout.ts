/**
 * The types of the table layout that `set_preferences` saves: which panels sit in each side dock, which one each
 * dock shows, and which float. The web app's `layout.svelte.ts` holds the layout state and its functions.
 */

export type Side = 'left' | 'right'

export interface DockState {
  /** Panel ids in tab order, top to bottom. */
  tabs: string[]
  /** The panel the dock shows, or null when every tab is closed. */
  open: string | null
  /** The panel that `reveal` replaced, which `conceal` shows again. */
  before: string | null
  /** The width of the panel area in pixels, without the tab column. */
  width: number
  /** A collapsed side hides its tabs and its panel. */
  collapsed: boolean
}

export interface FloatState {
  id: string
  x: number
  y: number
  w: number
  h: number
}

export interface Layout {
  docks: Record<Side, DockState>
  /** Floating panels, back to front. */
  floating: FloatState[]
}
