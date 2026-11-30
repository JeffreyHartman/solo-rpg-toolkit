<!-- Full-screen map layer: the areas of the active map, its exits, its links, and the party token. Drag pans, the wheel zooms. -->
<script lang="ts">
  import { areaBounds, activeMap, partyToken } from './maps'
  import type { Area, EngineState } from './protocol'
  import { act, exploreActionFor, game, linkActionFor, moveActionTo } from './socket.svelte'

  let { snapshot }: { snapshot: EngineState } = $props()

  // Screen pixels per grid space.
  const CELL = 32
  const DRAG_THRESHOLD = 4

  let view = $state({ x: 0, y: 0, k: 1 })
  let fitted: string | null = null
  let svg = $state<SVGSVGElement>()
  let drag: { x: number; y: number; vx: number; vy: number; moved: boolean } | null = null

  let map = $derived(activeMap(snapshot))
  let scale = $derived(CELL / (map?.grid.size || 1))
  let partyAt = $derived(partyToken(map)?.area)
  let boxes = $derived(
    Object.entries(map?.areas ?? {}).flatMap(([id, a]) => {
      const b = areaBounds(a)
      return b ? [{ id, area: a as Area, x: b.x * scale, y: b.y * scale, w: b.w * scale, h: b.h * scale }] : []
    }),
  )
  let byId = $derived(Object.fromEntries(boxes.map((b) => [b.id, b])))
  let here = $derived(partyAt ? byId[partyAt] : undefined)

  type Box = { x: number; y: number; w: number; h: number }
  const centre = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })

  const EXIT_OFFSET = 18

  // A connection shows as a line once the player view holds both of its areas.
  let links = $derived(
    (map?.connections ?? []).flatMap((c) => {
      const a = byId[c.a]
      const b = byId[c.b]
      return a && b ? [{ id: c.id, from: centre(a), to: centre(b) }] : []
    }),
  )

  const SIDE: Record<string, [number, number]> = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] }
  let openExits = $derived(
    game.actions.flatMap((action) => {
      const near = action.marker && byId[action.marker.area]
      if (!action.marker || !near || action.command.type !== 'explore') return []
      const [dx, dy] = SIDE[action.marker.side]
      const c = centre(near)
      const wall = { x: c.x + (dx * near.w) / 2, y: c.y + (dy * near.h) / 2 }
      return [{ id: String(action.command.exit), wall, marker: { x: wall.x + dx * EXIT_OFFSET, y: wall.y + dy * EXIT_OFFSET } }]
    }),
  )

  // A link stands at its `at` point, or under the centre of its area, and draws above the areas.
  let mapLinks = $derived(
    (map?.links ?? []).flatMap((l) => {
      const near = byId[l.area]
      if (!near) return []
      const at = l.at ? { x: l.at[0] * scale, y: l.at[1] * scale } : { x: centre(near).x, y: centre(near).y + 14 }
      return [{ id: l.id, label: l.label, at }]
    }),
  )

  function takeLink(link: string) {
    if (drag?.moved) return
    const action = linkActionFor(link)
    if (action) act(action.command)
  }

  function explore(exit: string) {
    if (drag?.moved) return
    const action = exploreActionFor(exit)
    if (action) act(action.command)
  }

  $effect(() => {
    if (fitted === snapshot.active_map || !svg || boxes.length === 0) return
    const xs = boxes.flatMap((b) => [b.x, b.x + b.w])
    const ys = boxes.flatMap((b) => [b.y, b.y + b.h])
    const box = svg.getBoundingClientRect()
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2
    const cy = (Math.min(...ys) + Math.max(...ys)) / 2
    view = { x: box.width / 2 - cx, y: box.height / 2 - cy, k: 1 }
    fitted = snapshot.active_map
  })

  function onpointerdown(e: PointerEvent) {
    drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false }
  }
  function onpointermove(e: PointerEvent) {
    if (!drag) return
    const dx = e.clientX - drag.x
    const dy = e.clientY - drag.y
    if (Math.hypot(dx, dy) > DRAG_THRESHOLD) drag.moved = true
    if (drag.moved) view = { ...view, x: drag.vx + dx, y: drag.vy + dy }
  }
  function onpointerup() {
    setTimeout(() => (drag = null))
  }
  function onwheel(e: WheelEvent) {
    e.preventDefault()
    if (!svg) return
    const box = svg.getBoundingClientRect()
    const px = e.clientX - box.left
    const py = e.clientY - box.top
    const k = Math.min(4, Math.max(0.25, view.k * Math.exp(-e.deltaY * 0.0015)))
    view = { k, x: px - ((px - view.x) * k) / view.k, y: py - ((py - view.y) * k) / view.k }
  }
  function go(area: string) {
    if (drag?.moved) return
    const action = moveActionTo(area)
    if (action) act(action.command)
  }
</script>

<svg bind:this={svg} {onpointerdown} {onpointermove} {onpointerup} {onwheel} role="application" aria-label="Map">
  <g transform="translate({view.x} {view.y}) scale({view.k})">
    {#each links as l (l.id)}
      <line x1={l.from.x} y1={l.from.y} x2={l.to.x} y2={l.to.y} class="link" />
    {/each}
    {#each boxes as b (b.id)}
      <g class="area" class:here={b.id === partyAt} class:reach={!!moveActionTo(b.id)} onclick={() => go(b.id)} role="button" tabindex="0" onkeydown={(e) => e.key === 'Enter' && go(b.id)}>
        <rect x={b.x} y={b.y} width={b.w} height={b.h} rx="3" />
        <text x={centre(b).x} y={centre(b).y + 4}>{b.area.name}</text>
      </g>
    {/each}
    {#each openExits as o (o.id)}
      <g class="exit" class:reach={!!exploreActionFor(o.id)} onclick={() => explore(o.id)} role="button" tabindex="0" onkeydown={(e) => e.key === 'Enter' && explore(o.id)}>
        <line x1={o.wall.x} y1={o.wall.y} x2={o.marker.x} y2={o.marker.y} class="link dashed" />
        <circle cx={o.marker.x} cy={o.marker.y} r="10" />
        <text x={o.marker.x} y={o.marker.y + 4}>?</text>
      </g>
    {/each}
    {#each mapLinks as l (l.id)}
      <g class="maplink" class:reach={!!linkActionFor(l.id)} onclick={() => takeLink(l.id)} role="button" tabindex="0" aria-label={l.label} onkeydown={(e) => e.key === 'Enter' && takeLink(l.id)}>
        <rect x={l.at.x - 7} y={l.at.y - 7} width="14" height="14" rx="2" />
        <path d="M {l.at.x - 4} {l.at.y + 4} h 3 v -3 h 3 v -3 h 3" />
        <text x={l.at.x} y={l.at.y + 20}>{l.label}</text>
      </g>
    {/each}
    {#if here}
      <circle class="party" cx={centre(here).x} cy={centre(here).y - 16} r="8" />
    {/if}
  </g>
</svg>

<style>
  svg { width: 100%; height: 100%; display: block; background: var(--map-fog); cursor: grab; touch-action: none; }
  text { fill: var(--map-label); font-size: 12px; text-anchor: middle; pointer-events: none; }
  .link { stroke: var(--map-link); stroke-width: var(--map-link-w); }
  .link.dashed { stroke-dasharray: 4 4; }
  .area:not(.here) { opacity: calc(1 - var(--map-dim-strength)); }
  .area rect { fill: var(--map-floor); stroke: var(--map-known-stroke); stroke-width: var(--map-line-w); }
  .area.here rect { fill: var(--map-floor-here); stroke: var(--map-wall); }
  .area.reach { cursor: pointer; }
  .area.reach:hover rect { stroke: var(--accent); }
  .exit circle { fill: var(--map-ink-bg); stroke: var(--map-known-stroke); stroke-width: var(--map-line-w); }
  .exit text { fill: var(--map-ink); font-weight: bold; }
  .exit.reach { cursor: pointer; }
  .exit.reach circle { stroke: var(--accent); filter: drop-shadow(0 0 4px var(--map-glow)); }
  .maplink rect { fill: var(--map-ink-bg); stroke: var(--map-known-stroke); stroke-width: var(--map-line-w); }
  .maplink path { fill: none; stroke: var(--map-ink); stroke-width: 1.5; }
  .maplink text { font-style: italic; font-size: 11px; }
  .maplink.reach { cursor: pointer; }
  .maplink.reach rect { stroke: var(--accent); filter: drop-shadow(0 0 4px var(--map-glow)); }
  .party { fill: var(--map-token); stroke: var(--map-token-ink); stroke-width: var(--map-line-w); transition: cx 0.3s, cy 0.3s; }
</style>
