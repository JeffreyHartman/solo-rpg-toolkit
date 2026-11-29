<!-- PROTOTYPE (#48). One SVG map: styled render or image with area fog, tokens, doors, links, drag, pan, zoom. -->
<script lang="ts">
  import type { Area, GameMap, Pt, Token } from './data'
  import { checkDrop, dropParty, partyToken, takeLink, useDoor, visibleArea, world, type DropCheck } from './engine.svelte'
  import { areaAt, bounds, centre, inArea, rectWalls, shapePath, visibility } from './geometry'

  let {
    map,
    variant,
    refereeView = false,
    lightTest = false,
    show,
    stats = $bindable({ visMs: 0 }),
  }: {
    map: GameMap
    variant: string
    refereeView?: boolean
    lightTest?: boolean
    show: { names: boolean; key: boolean; hover: boolean; doorIcons: boolean }
    stats?: { visMs: number }
  } = $props()

  const S = 3
  const DRAG_THRESHOLD = 4

  let svg = $state<SVGSVGElement>()
  let view = $state({ x: 0, y: 0, k: 1 })
  let pan: { x: number; y: number; vx: number; vy: number; moved: boolean } | null = null
  let ghost = $state<{ p: Pt; check: DropCheck } | null>(null)
  let hoverName = $state<{ name: string; x: number; y: number } | null>(null)
  let fittedFor = ''

  let here = $derived(visibleArea(map))
  let areas = $derived(Object.values(map.areas))
  let explored = $derived(areas.filter((a) => a.fog === 'explored'))
  let known = $derived(areas.filter((a) => a.fog === 'known'))
  let isImage = $derived(map.background.kind === 'image')
  let party = $derived(partyToken(map))
  let numbers = $derived(Object.fromEntries(Object.keys(map.areas).map((id, i) => [id, i + 1])))

  let doors = $derived(
    map.exits.filter((x) => {
      if (!x.door) return false
      if (x.door === 'secret') return refereeView
      return map.areas[x.a].fog !== 'hidden' || map.areas[x.b].fog !== 'hidden'
    }),
  )
  let openExits = $derived(map.openExits.filter((o) => map.areas[o.area].fog === 'explored'))
  let links = $derived(map.links.filter((l) => map.areas[l.area].fog !== 'hidden'))
  let tokens = $derived(
    map.tokens.filter((t) => t.kind === 'party' || refereeView || t.area === here),
  )

  const DIM = { explored: 0.38, known: 0.62 }
  let dimmed = $derived(areas.filter((a) => a.fog !== 'hidden' && a.id !== here))

  // Snaps to the centre of the grid square under the pointer, unless that centre is in another area.
  function snap(raw: Pt): Pt {
    if (map.grid.type !== 'square' || !map.grid.snap) return raw
    const g = map.grid.size
    const c: Pt = [Math.floor(raw[0] / g) * g + g / 2, Math.floor(raw[1] / g) * g + g / 2]
    return areaAt(map, c)?.id === areaAt(map, raw)?.id ? c : raw
  }

  let visMs = 0
  $effect(() => {
    if (visPoly) stats.visMs = visMs
  })
  let walls = $derived(isImage ? rectWalls(map) : [])
  let lightOrigin = $derived<Pt | null>(ghost?.p ?? (party ? [party.x, party.y] : null))
  let visPoly = $derived.by(() => {
    if (!lightTest || !isImage || !lightOrigin) return ''
    const t0 = performance.now()
    const poly = visibility(lightOrigin, walls, map.size)
    visMs = performance.now() - t0
    return poly.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  })
  let torches = $derived<Pt[]>(isImage ? [centre(map.areas.a01), centre(map.areas.a10)] : [])

  $effect(() => {
    if (!svg || fittedFor === map.id) return
    fittedFor = map.id
    const box = svg.getBoundingClientRect()
    const focus = party ? [party.x, party.y] : [map.size[0] / 2, map.size[1] / 2]
    const k = isImage ? 1.4 : Math.min(1.6, (box.height * 0.8) / (map.size[1] * S))
    view = { k, x: box.width / 2 - focus[0] * S * k, y: box.height / 2 - focus[1] * S * k }
  })

  function toMap(e: { clientX: number; clientY: number }): Pt {
    const box = svg!.getBoundingClientRect()
    return [(e.clientX - box.left - view.x) / (view.k * S), (e.clientY - box.top - view.y) / (view.k * S)]
  }

  function onpointerdown(e: PointerEvent) {
    if (ghost) return
    pan = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false }
  }
  function onpointermove(e: PointerEvent) {
    if (ghost) {
      const p = snap(toMap(e))
      ghost = { p, check: checkDrop(map, p) }
      return
    }
    if (show.hover && !pan) {
      const p = toMap(e)
      const a = [...explored, ...known].find((a) => inArea(a, p))
      hoverName = a ? { name: a.name, x: e.clientX, y: e.clientY } : null
    }
    if (!pan) return
    const dx = e.clientX - pan.x
    const dy = e.clientY - pan.y
    if (Math.hypot(dx, dy) > DRAG_THRESHOLD) pan.moved = true
    if (pan.moved) view = { ...view, x: pan.vx + dx, y: pan.vy + dy }
  }
  function onpointerup(e: PointerEvent) {
    if (ghost) {
      dropParty(map, ghost.p)
      ghost = null
      return
    }
    if (pan && !pan.moved && e.target === svg) hoverName = null
    setTimeout(() => (pan = null))
  }
  function onwheel(e: WheelEvent) {
    e.preventDefault()
    const box = svg!.getBoundingClientRect()
    const px = e.clientX - box.left
    const py = e.clientY - box.top
    const k = Math.min(4, Math.max(0.25, view.k * Math.exp(-e.deltaY * 0.0015)))
    view = { k, x: px - ((px - view.x) * k) / view.k, y: py - ((py - view.y) * k) / view.k }
  }
  function grab(e: PointerEvent, t: Token) {
    if (t.kind !== 'party' || map.id !== world.active) return
    e.stopPropagation()
    svg!.setPointerCapture(e.pointerId)
    const p = snap(toMap(e))
    ghost = { p, check: checkDrop(map, p) }
  }
  export function setView(v: { x: number; y: number; k: number }) {
    view = v
  }
  export function getView() {
    return view
  }
  export function fit() {
    fittedFor = ''
  }
</script>

<svg
  bind:this={svg}
  class="stage v{variant}"
  class:dragging={!!ghost}
  style="background:var(--map-fog)"
  {onpointerdown}
  {onpointermove}
  {onpointerup}
  {onwheel}
  onpointerleave={() => (hoverName = null)}
  role="application"
  aria-label="Map {map.name}"
>
  <defs>
    <pattern id="grid-{map.id}" width={map.grid.size} height={map.grid.size} patternUnits="userSpaceOnUse">
      <path d="M{map.grid.size} 0V{map.grid.size}H0" fill="none" class="gridline" />
    </pattern>
    <pattern id="hatch" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
      <line x1="0" y1="0" x2="0" y2="4" stroke="#23262b" stroke-width="0.8" />
    </pattern>
    <radialGradient id="glow">
      <stop offset="0" stop-color="#ffcf7a" stop-opacity="0.55" />
      <stop offset="0.5" stop-color="#e09a3e" stop-opacity="0.18" />
      <stop offset="1" stop-color="#e09a3e" stop-opacity="0" />
    </radialGradient>
    {#if here}
      <clipPath id="here-clip"><path d={shapePath(map.areas[here].shape)} /></clipPath>
    {/if}
    {#if isImage}
      <mask id="fog-{map.id}" maskUnits="userSpaceOnUse" x="-50" y="-50" width={map.size[0] + 100} height={map.size[1] + 100}>
        <rect x="-50" y="-50" width={map.size[0] + 100} height={map.size[1] + 100} fill="white" />
        {#each areas as a (a.id)}
          {#if a.fog !== 'hidden' && a.mask}
            <image href={a.mask.src} x={a.mask.rect[0]} y={a.mask.rect[1]} width={a.mask.rect[2]} height={a.mask.rect[3]} preserveAspectRatio="none" />
          {/if}
        {/each}
      </mask>
      <filter id="to-white"><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 1 0" /></filter>
      <mask id="dim-{map.id}" maskUnits="userSpaceOnUse" x="0" y="0" width={map.size[0]} height={map.size[1]}>
        <g filter="url(#to-white)">
          {#each dimmed as a (a.id)}
            {#if a.mask}
              <image href={a.mask.src} x={a.mask.rect[0]} y={a.mask.rect[1]} width={a.mask.rect[2]} height={a.mask.rect[3]} opacity={a.fog === 'known' ? DIM.known : DIM.explored} preserveAspectRatio="none" />
            {/if}
          {/each}
        </g>
      </mask>
    {/if}
    {#if visPoly}
      <mask id="vis-mask" maskUnits="userSpaceOnUse" x="0" y="0" width={map.size[0]} height={map.size[1]}>
        <rect width={map.size[0]} height={map.size[1]} fill="white" />
        <polygon points={visPoly} fill="black" />
      </mask>
      <clipPath id="vis-clip"><polygon points={visPoly} /></clipPath>
    {/if}
  </defs>

  <g transform="translate({view.x} {view.y}) scale({view.k * S})">
    {#if map.background.kind === 'image'}
      {@const r = map.background.rect}
      <image href={map.background.src} x={r[0]} y={r[1]} width={r[2]} height={r[3]} preserveAspectRatio="none" />
      <rect class="imgdim" width={map.size[0]} height={map.size[1]} style="fill:var(--map-dim)" mask="url(#dim-{map.id})" />
      <rect class="imgfog" x="-50" y="-50" width={map.size[0] + 100} height={map.size[1] + 100} style="fill:var(--map-fog)" mask="url(#fog-{map.id})" />
    {:else}
      {#if variant === 'survey' || variant === 'A'}
        {#each explored as a (a.id)}<path class="halo" d={shapePath(a.shape)} />{/each}
      {/if}
      {#each explored as a (a.id)}<path class="wall" d={shapePath(a.shape)} />{/each}
      {#each explored as a (a.id)}
        <path class="floor" class:here={a.id === here} d={shapePath(a.shape)} />
      {/each}
      {#each explored as a (a.id)}<path class="gridfill" d={shapePath(a.shape)} fill="url(#grid-{map.id})" />{/each}
      {#each known as a (a.id)}
        <path class="known" d={shapePath(a.shape)} />
      {/each}
      {#each explored.filter((a) => a.id !== here) as a (a.id)}
        <path class="dim" d={shapePath(a.shape)} style="fill:var(--map-dim)" opacity={DIM.explored} />
      {/each}
      {#if (variant === 'lantern' || variant === 'C') && here && party}
        <circle cx={party.x} cy={party.y} r="70" fill="url(#glow)" clip-path="url(#here-clip)" class="lantern" />
      {/if}
    {/if}

    {#if show.names}
      {#each [...explored, ...known] as a (a.id)}
        {#if !a.name.startsWith('Passage') && a.name !== 'Gap' && a.name !== 'Crawl'}
          {@const b = bounds([a.shape[0]])}
          <text class="label" class:faint={a.fog === 'known'} x={b[0] + 2.5} y={b[1] + (isImage ? 16 : 5.5)}>{a.name}</text>
        {/if}
      {/each}
    {/if}
    {#if show.key}
      {#each [...explored, ...known] as a (a.id)}
        {@const b = bounds([a.shape[0]])}
        {@const c = [b[2] - 5.5, b[1] + 5.5]}
        <g class="key" class:faint={a.fog === 'known'}>
          <circle cx={c[0]} cy={c[1]} r="4.5" />
          <text x={c[0]} y={c[1] + 1.8}>{numbers[a.id]}</text>
        </g>
      {/each}
    {/if}

    {#if ghost}
      {#if ghost.check.ok}
        <path class="target ok" d={shapePath(map.areas[ghost.check.area].shape)} />
      {/if}
    {/if}

    {#each tokens as t (t.id)}
      {@const ghosting = ghost && t.kind === 'party'}
      <g
        class="token {t.kind}"
        class:unseen={t.kind !== 'party' && t.area !== here}
        class:ghosting
        transform="translate({t.x} {t.y})"
        onpointerdown={(e) => grab(e, t)}
        role="button"
        tabindex="-1"
        aria-label={t.label}
      >
        {#if t.kind === 'party'}
          <circle r="5" /><text y="1.8">P</text>
        {:else}
          <rect x="-3.6" y="-3.6" width="7.2" height="7.2" transform="rotate(45)" /><text y="1.6">{t.label[0]}</text>
        {/if}
      </g>
    {/each}
    {#if ghost}
      <g class="token party drop" class:bad={!ghost.check.ok} transform="translate({ghost.p[0]} {ghost.p[1]})">
        <circle r="5" /><text y="1.8">P</text>
      </g>
    {/if}

    {#each doors as x (x.id)}
      <g class="door {x.door}" transform="translate({x.at[0]} {x.at[1]}) rotate({x.dir === 'v' ? 90 : 0})" onclick={() => useDoor(map, x)} onpointerdown={(e) => e.stopPropagation()} role="button" tabindex="0" onkeydown={(e) => e.key === 'Enter' && useDoor(map, x)} aria-label="Door, {x.door}">
        {#if show.doorIcons}
          <circle r="3.6" class="icon" />
          <g transform="rotate({x.dir === 'v' ? -90 : 0})">
            {#if x.door === 'open'}<path d="M-1.6 1.8V-1.8L1.4 -1V2.4Z" class="glyph" />
            {:else if x.door === 'locked'}<rect x="-1.4" y="-0.4" width="2.8" height="2.2" class="glyph" /><path d="M-0.9 -0.4V-1.2A0.9 0.9 0 0 1 0.9 -1.2V-0.4" class="glyph line" />
            {:else if x.door === 'secret'}<text y="1.4" class="glyph-text">S</text>
            {:else}<rect x="-1.5" y="-1.9" width="3" height="3.8" class="glyph" />{/if}
          </g>
        {:else}
          <rect class="hit" x="-5" y="-3" width="10" height="6" />
          {#if x.door === 'open'}
            <path class="swing" d="M-4 0A4 4 0 0 1 0 -4" /><line class="leaf" x1="-4" y1="0" x2="-4" y2="-4" />
          {:else}
            <rect class="slab" x="-4" y="-1.2" width="8" height="2.4" />
            {#if x.door === 'locked'}<line class="bar" x1="0" y1="-2.6" x2="0" y2="2.6" />{/if}
            {#if x.door === 'secret'}<text class="s" y="1.3">S</text>{/if}
          {/if}
        {/if}
      </g>
    {/each}

    {#each openExits as o (o.id)}
      <g class="openexit" transform="translate({o.at[0]} {o.at[1]})" onclick={() => (world.toast = 'The Referee would explore this exit (a grow procedure).')} role="button" tabindex="0" onkeydown={() => {}}>
        <circle r="4" /><text y="1.6">?</text>
      </g>
    {/each}

    {#each links as l (l.id)}
      <g class="link" transform="translate({l.at[0]} {l.at[1]})" onclick={() => takeLink(map, l)} onpointerdown={(e) => e.stopPropagation()} role="button" tabindex="0" onkeydown={(e) => e.key === 'Enter' && takeLink(map, l)} aria-label={l.label}>
        <rect x="-6" y="-6" width="12" height="12" rx="2" />
        <path d="M-3.5 3.5H-1V1H1.5V-1.5H4" class="steps" />
        <text y="10.5" class="linklabel">{l.label}</text>
      </g>
    {/each}

    {#if visPoly}
      <rect width={map.size[0]} height={map.size[1]} fill="#000" opacity="0.72" mask="url(#vis-mask)" />
      <g clip-path="url(#vis-clip)" class="lights">
        {#if lightOrigin}<circle cx={lightOrigin[0]} cy={lightOrigin[1]} r="90" fill="url(#glow)" />{/if}
        {#each torches as tp, i (i)}<circle cx={tp[0]} cy={tp[1]} r="60" fill="url(#glow)" />{/each}
      </g>
      <polygon points={visPoly} class="visedge" />
    {/if}
  </g>
</svg>

{#if ghost && !ghost.check.ok}
  <div class="dropnote">{ghost.check.reason}</div>
{/if}
{#if hoverName}
  <div class="hovername" style="left:{hoverName.x + 14}px;top:{hoverName.y + 10}px">{hoverName.name}</div>
{/if}

<style>
  .stage { width: 100%; height: 100%; display: block; cursor: grab; touch-action: none; user-select: none; -webkit-user-select: none; }
  .stage.dragging { cursor: grabbing; }
  text { text-anchor: middle; pointer-events: none; font-family: var(--map-font, inherit); }

  .halo { fill: none; stroke: url(#hatch); stroke-width: 9; stroke-linejoin: round; }
  .wall { fill: none; stroke: var(--map-wall); stroke-width: var(--map-wall-w); stroke-linejoin: round; }
  .floor { fill: var(--map-floor); }
  .floor.here { fill: var(--map-floor-here); }
  .gridline { stroke: var(--map-grid); stroke-width: 0.25; }
  .known { fill: var(--map-known-fill); stroke: var(--map-known-stroke); stroke-width: 0.6; stroke-dasharray: var(--map-known-dash); stroke-linecap: round; }
  .label { font-size: 3.6px; text-anchor: start; paint-order: stroke; stroke-width: 0.8px; fill: var(--map-label); stroke: var(--map-label-halo); font-style: var(--map-label-style, normal); }
  .label.faint { opacity: 0.6; }
  .lantern { mix-blend-mode: screen; pointer-events: none; }

  .key circle { stroke-width: 0.5; fill: var(--map-ink-bg); stroke: var(--map-ink); }
  .key text { font-size: 4.4px; font-weight: 600; fill: var(--map-ink); }
  .key.faint { opacity: 0.55; }

  .dim, .gridfill { pointer-events: none; }
  .target.ok { fill: color-mix(in srgb, var(--good) 22%, transparent); stroke: var(--good); stroke-width: 1; pointer-events: none; }

  .token circle, .token rect { stroke-width: 0.9; }
  .token text { font-size: 4.4px; font-weight: 700; }
  .token.party { cursor: grab; }
  .token.party circle { fill: var(--map-token); stroke: var(--map-token-ink); }
  .token.party text { fill: var(--map-token-ink); }
  .token.monster rect { fill: var(--bad); stroke: #2a0e09; }
  .token.monster text { fill: #fff3ee; font-size: 3.6px; }
  .token.unseen { opacity: 0.45; }
  .token.ghosting { opacity: 0.3; }
  .token.drop { pointer-events: none; }
  .token.drop.bad circle { fill: var(--bad); }

  .door { cursor: pointer; }
  .door .hit { fill: transparent; }
  .door .slab { fill: var(--map-ink-bg); stroke: var(--map-ink); stroke-width: 0.6; }
  .door .swing, .door .leaf { fill: none; stroke: var(--map-ink); stroke-width: 0.5; }
  .door .bar { stroke: var(--bad); stroke-width: 0.9; }
  .door .s { font-size: 2.2px; fill: var(--bad); font-weight: 700; }
  .door .icon { stroke-width: 0.5; fill: var(--map-ink-bg); stroke: var(--map-ink); }
  .door .glyph { fill: var(--map-ink); }
  .door .glyph.line { fill: none; stroke: var(--map-ink); stroke-width: 0.5; }
  .stage .door.locked .icon { stroke: var(--bad); }
  .stage .door.locked .glyph { fill: var(--bad); }
  .stage .door.locked .glyph.line { fill: none; stroke: var(--bad); }
  .door .glyph-text { font-size: 3px; fill: var(--bad); }
  .door:focus-visible { outline: none; }
  .door:focus-visible .icon, .door:focus-visible .slab { stroke: var(--accent); stroke-width: 1; }

  .openexit { cursor: help; }
  .openexit circle { stroke-dasharray: 1 1; stroke-width: 0.6; stroke: var(--map-ink); fill: var(--map-ink-bg); }
  .openexit text { font-size: 4.6px; font-weight: 700; fill: var(--map-ink); }

  .link { cursor: pointer; }
  .link rect { stroke-width: 0.7; fill: var(--map-ink-bg); stroke: var(--map-link); }
  .link .steps { fill: none; stroke-width: 0.8; stroke: var(--map-link); }
  .link .linklabel { font-size: 3.4px; fill: var(--map-link); font-style: var(--map-label-style, normal); }
  .link:hover rect { stroke-width: 1.3; }

  .lights circle { mix-blend-mode: screen; }
  .visedge { fill: none; stroke: #ffcf7a55; stroke-width: 0.5; pointer-events: none; }

  .dropnote, .hovername { position: fixed; pointer-events: none; padding: 4px 10px; border-radius: var(--radius-s, 6px); font: 13px/1.3 var(--font-ui, inherit); z-index: 30; }
  .dropnote { left: 50%; top: 18px; transform: translateX(-50%); background: var(--panel); color: var(--ink); border: 1px solid var(--bad); }
  .hovername { background: var(--panel); color: var(--ink); border: 1px solid var(--edge); }
</style>
