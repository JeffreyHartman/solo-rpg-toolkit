/**
 * The table layout: which panels sit in each side dock, which one each dock shows, and which float.
 * `layout` is plain data, so `saveLayout` and `loadLayout` round-trip it through JSON.
 */

export type Side = 'left' | 'right'
export const SIDES: Side[] = ['left', 'right']

/** The width in pixels of the column of tabs at the screen edge. */
export const TAB_COLUMN = 34
export const MIN_WIDTH = 240
export const MAX_WIDTH = 760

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

/** What the layout needs to know of each panel. App.svelte holds the full registry. */
export interface PanelPlace {
  id: string
  side: Side
  /** The dock opens this panel in a new layout. */
  open?: boolean
}

export function defaultLayout(places: PanelPlace[], width: Record<Side, number> = { left: 380, right: 320 }): Layout {
  const dock = (side: Side): DockState => {
    const here = places.filter((p) => p.side === side)
    return { tabs: here.map((p) => p.id), open: here.find((p) => p.open)?.id ?? null, before: null, width: width[side], collapsed: false }
  }
  return { docks: { left: dock('left'), right: dock('right') }, floating: [] }
}

/**
 * Fits a saved layout to the current panels: it drops ids that no panel has any more,
 * and puts each new panel at the end of its default side.
 */
export function fitLayout(saved: Layout, places: PanelPlace[]): Layout {
  const known = new Set(places.map((p) => p.id))
  const seen = new Set<string>()
  const keep = (id: string | null) => (id !== null && known.has(id) ? id : null)
  const out = defaultLayout(places)
  for (const side of SIDES) {
    const d = saved.docks?.[side]
    if (!d) continue
    const tabs = d.tabs.filter((id) => known.has(id) && !seen.has(id))
    tabs.forEach((id) => seen.add(id))
    out.docks[side] = {
      tabs,
      open: tabs.includes(d.open ?? '') ? d.open : null,
      before: keep(d.before),
      width: clampWidth(d.width),
      collapsed: !!d.collapsed,
    }
  }
  out.floating = (saved.floating ?? []).filter((f) => known.has(f.id) && !seen.has(f.id))
  out.floating.forEach((f) => seen.add(f.id))
  for (const p of places) if (!seen.has(p.id)) out.docks[p.side].tabs.push(p.id)
  return out
}

export function clampWidth(width: number): number {
  return Math.round(Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, width || MIN_WIDTH)))
}

export const layout: Layout = $state({ docks: defaultLayout([]).docks, floating: [] })

/** Pointer state of a drag in progress. It is not part of the layout. */
export const drag = $state({
  tab: null as null | { id: string; x: number; y: number; to: { side: Side; index: number } | null },
  edge: null as Side | null,
})

export function loadLayout(saved: Layout | null, places: PanelPlace[]): void {
  const next = saved ? fitLayout(saved, places) : defaultLayout(places)
  layout.docks = next.docks
  layout.floating = next.floating
}

export function saveLayout(): Layout {
  return $state.snapshot(layout)
}

export function sideOf(id: string): Side | 'float' | null {
  for (const side of SIDES) if (layout.docks[side].tabs.includes(id)) return side
  return layout.floating.some((f) => f.id === id) ? 'float' : null
}

function unlink(id: string): FloatState | undefined {
  for (const side of SIDES) {
    const d = layout.docks[side]
    d.tabs = d.tabs.filter((t) => t !== id)
    if (d.open === id) d.open = null
    if (d.before === id) d.before = null
  }
  const f = layout.floating.find((f) => f.id === id)
  layout.floating = layout.floating.filter((f) => f.id !== id)
  return f
}

/** Puts the panel in a dock at `index` (the end by default), opens it there, and shows that side. */
export function dockPanel(id: string, side: Side, index?: number): void {
  const from = sideOf(id)
  const wasOpen = from !== null && from !== 'float' && layout.docks[from].open === id
  unlink(id)
  const d = layout.docks[side]
  d.tabs.splice(Math.max(0, Math.min(d.tabs.length, index ?? d.tabs.length)), 0, id)
  if (from !== side || wasOpen) d.open = id
  d.collapsed = false
}

export function floatPanel(id: string, x: number, y: number, w = 380, h = 440): void {
  const old = unlink(id)
  layout.floating.push({ id, x: Math.round(x), y: Math.round(y), w: old?.w ?? w, h: old?.h ?? h })
}

export function moveFloat(id: string, x: number, y: number): void {
  const f = layout.floating.find((f) => f.id === id)
  if (f) Object.assign(f, { x: Math.round(x), y: Math.round(y) })
}

export function sizeFloat(id: string, w: number, h: number): void {
  const f = layout.floating.find((f) => f.id === id)
  if (f && (f.w !== Math.round(w) || f.h !== Math.round(h))) Object.assign(f, { w: Math.round(w), h: Math.round(h) })
}

export function raiseFloat(id: string): void {
  const i = layout.floating.findIndex((f) => f.id === id)
  if (i >= 0 && i < layout.floating.length - 1) layout.floating.push(...layout.floating.splice(i, 1))
}

/** A click on a tab: shows its panel, or closes it when it is the open one. */
export function toggleTab(id: string): void {
  const side = sideOf(id)
  if (side === null || side === 'float') return
  const d = layout.docks[side]
  d.open = d.open === id ? null : id
  d.before = null
}

export function closePanel(id: string): void {
  for (const side of SIDES) if (layout.docks[side].open === id) layout.docks[side].open = null
}

/** Brings the panel into view wherever it is, and remembers what its dock showed before. */
export function reveal(id: string): void {
  const side = sideOf(id)
  if (side === 'float') return raiseFloat(id)
  if (side === null) return
  const d = layout.docks[side]
  if (d.open !== id) d.before = d.open
  d.open = id
  d.collapsed = false
}

/** Undoes `reveal` for a panel that has nothing to show any more. */
export function conceal(id: string): void {
  for (const side of SIDES) {
    const d = layout.docks[side]
    if (d.open !== id) continue
    d.open = d.before
    d.before = null
  }
}

export function setCollapsed(side: Side, collapsed: boolean): void {
  layout.docks[side].collapsed = collapsed
}

export function setWidth(side: Side, width: number): void {
  layout.docks[side].width = clampWidth(width)
}
