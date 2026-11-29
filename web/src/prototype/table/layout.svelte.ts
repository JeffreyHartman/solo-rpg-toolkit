// PROTOTYPE (#49). Panel layout: each panel docks left, docks right, or floats, and can collapse.

export type Side = 'left' | 'right'
export type Mode = 'stack' | 'tabs' | 'single' | 'rail'
export type PanelId = 'chat' | 'sheet' | 'rules' | 'maps' | 'inventory' | 'shop'
export interface Panel {
  id: PanelId
  title: string
  icon: string
  dock: Side | 'float'
  collapsed: boolean
  x: number
  y: number
  w: number
  h: number
  z: number
  size: number
}

export const TITLES: Record<PanelId, [string, string]> = {
  chat: ['Table talk', '❝'],
  sheet: ['Character', '♜'],
  rules: ['Rules and records', '§'],
  maps: ['Maps', '⌖'],
  inventory: ['Pack', '⚒'],
  shop: ['Market', '⚖'],
}

export interface Preset {
  mode: Record<Side, Mode>
  width: Record<Side, number>
  left: PanelId[]
  right: PanelId[]
  float: { id: PanelId; x: number; y: number; w: number; h: number }[]
  collapsed?: PanelId[]
  active?: Partial<Record<Side, PanelId>>
}

export const layout = $state({
  panels: {} as Record<PanelId, Panel>,
  order: { left: [] as PanelId[], right: [] as PanelId[] },
  active: { left: null as PanelId | null, right: null as PanelId | null },
  mode: { left: 'stack' as Mode, right: 'stack' as Mode },
  width: { left: 320, right: 420 },
  top: 10,
  dropHint: null as Side | null,
  tabDrag: null as { id: PanelId; x: number; y: number; to: { side: Side; index: number } | null } | null,
})

export function apply(p: Preset) {
  layout.mode = { ...p.mode }
  layout.width = { ...p.width }
  layout.order = { left: [...p.left], right: [...p.right] }
  layout.active = { left: p.active?.left ?? p.left[0] ?? null, right: p.active?.right ?? p.right[0] ?? null }
  const panels = {} as Record<PanelId, Panel>
  let z = 10
  for (const id of Object.keys(TITLES) as PanelId[]) {
    const f = p.float.find((f) => f.id === id)
    const dock: Panel['dock'] = p.left.includes(id) ? 'left' : p.right.includes(id) ? 'right' : 'float'
    panels[id] = {
      id,
      title: TITLES[id][0],
      icon: TITLES[id][1],
      dock,
      collapsed: p.collapsed?.includes(id) ?? false,
      x: f?.x ?? 200,
      y: f?.y ?? 120,
      w: f?.w ?? 360,
      h: f?.h ?? 420,
      z: z++,
      size: id === 'chat' ? 2.4 : 1,
    }
  }
  layout.panels = panels
}

function unlink(id: PanelId) {
  for (const s of ['left', 'right'] as Side[]) {
    layout.order[s] = layout.order[s].filter((p) => p !== id)
    if (layout.active[s] === id) layout.active[s] = layout.order[s][0] ?? null
  }
}

export function dockTo(id: PanelId, side: Side, index?: number) {
  unlink(id)
  const o = layout.order[side]
  o.splice(index ?? o.length, 0, id)
  layout.panels[id].dock = side
  layout.panels[id].collapsed = false
  layout.active[side] = id
}

export function float(id: PanelId, x?: number, y?: number) {
  const p = layout.panels[id]
  unlink(id)
  p.dock = 'float'
  p.collapsed = false
  if (x !== undefined) p.x = x
  if (y !== undefined) p.y = y
  front(id)
}

let topZ = 100
export function front(id: PanelId) {
  layout.panels[id].z = ++topZ
}

export function toggle(id: PanelId) {
  const p = layout.panels[id]
  if (p.dock !== 'float' && (layout.mode[p.dock] === 'rail' || layout.mode[p.dock] === 'single')) {
    layout.active[p.dock] = layout.active[p.dock] === id ? null : id
    return
  }
  p.collapsed = !p.collapsed
}

export function reveal(id: PanelId) {
  const p = layout.panels[id]
  if (p.dock === 'float') {
    p.collapsed = false
    return front(id)
  }
  if (layout.mode[p.dock] === 'rail' || layout.mode[p.dock] === 'single') layout.active[p.dock] = id
  else p.collapsed = false
}

export function move(id: PanelId, from: number, to: number) {
  const s = layout.panels[id].dock
  if (s === 'float') return
  const o = layout.order[s]
  const [x] = o.splice(from, 1)
  o.splice(Math.max(0, Math.min(o.length, to)), 0, x)
}
