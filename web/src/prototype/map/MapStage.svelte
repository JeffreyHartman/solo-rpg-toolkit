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
    variant: 'A' | 'B' | 'C'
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

  const fogColor = { A: '#dde2da', B: '#12385e', C: '#070605' }
  const dimColor = { A: '#2b3138', B: '#04121f', C: '#000000' }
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
  style="background:{fogColor[variant]}"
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
      <rect class="imgdim" width={map.size[0]} height={map.size[1]} fill={dimColor[variant]} mask="url(#dim-{map.id})" />
      <rect class="imgfog" x="-50" y="-50" width={map.size[0] + 100} height={map.size[1] + 100} fill={fogColor[variant]} mask="url(#fog-{map.id})" />
    {:else}
      {#if variant === 'A'}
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
        <path class="dim" d={shapePath(a.shape)} fill={dimColor[variant]} opacity={DIM.explored} />
      {/each}
      {#if variant === 'C' && here && party}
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
  text { text-anchor: middle; pointer-events: none; font-family: inherit; }

  /* A: survey ink on drafting film */
  .vA .halo { fill: none; stroke: url(#hatch); stroke-width: 9; stroke-linejoin: round; }
  .vA .wall { fill: none; stroke: #23262b; stroke-width: 2.2; stroke-linejoin: round; }
  .vA .floor { fill: #f1f2ec; }
  .vA .floor.here { fill: #fbfbf6; }
  .vA .gridline { stroke: #9aa6ae; stroke-width: 0.25; }
  .vA .known { fill: none; stroke: #7d8790; stroke-width: 0.7; stroke-dasharray: 2 1.5; }
  .label { font-size: 3.6px; text-anchor: start; paint-order: stroke; stroke-width: 0.8px; }
  .vA .label { font-style: italic; fill: #23262b; stroke: #f1f2ec; }
  .vB .label { fill: #eaf2f8; stroke: #12385e; font-family: ui-sans-serif, system-ui, sans-serif; }
  .vC .label { fill: #e8dcc2; stroke: #0e0b08; }
  .label.faint { opacity: 0.6; }
  
  /* B: cyanotype */
  .vB .wall { fill: none; stroke: #eaf2f8; stroke-width: 1.4; }
  .vB .floor { fill: #1d4f80; }
  .vB .floor.here { fill: #2a6aa6; }
  .vB .gridline { stroke: #eaf2f833; stroke-width: 0.25; }
  .vB .known { fill: none; stroke: #eaf2f8aa; stroke-width: 0.6; stroke-dasharray: 0.6 1.6; stroke-linecap: round; }
  .key circle { stroke-width: 0.5; }
  .key text { font-size: 4.4px; font-family: ui-sans-serif, system-ui, sans-serif; font-weight: 600; }
  .key.faint { opacity: 0.55; }
  .vA .key circle { fill: #f1f2ec; stroke: #23262b; }
  .vA .key text { fill: #23262b; }
  .vB .key circle { fill: #12385e; stroke: #eaf2f8; }
  .vB .key text { fill: #eaf2f8; }
  .vC .key circle { fill: #0e0b08; stroke: #c9a25e; }
  .vC .key text { fill: #c9a25e; }

  /* C: lantern */
  .vC .wall { fill: none; stroke: #6b5638; stroke-width: 1.2; }
  .vC .floor { fill: #241d15; }
  .vC .floor.here { fill: #3d2f20; }
  .vC .gridline { stroke: #c9a25e14; stroke-width: 0.3; }
  .vC .known { fill: #c9a25e0d; stroke: #c9a25e66; stroke-width: 0.5; }
  .vC .lantern { mix-blend-mode: screen; pointer-events: none; }

  .dim { pointer-events: none; }
  .gridfill { pointer-events: none; }
  .target.ok { fill: #7fae6b33; stroke: #7fae6b; stroke-width: 1; pointer-events: none; }

  .token circle, .token rect { stroke-width: 0.9; }
  .token text { font-size: 4.4px; font-weight: 700; font-family: ui-sans-serif, system-ui, sans-serif; }
  .token.party { cursor: grab; }
  .token.party circle { fill: #f3e6c4; stroke: #1b1611; }
  .token.party text { fill: #1b1611; }
  .token.monster rect { fill: #b2402f; stroke: #2a0e09; }
  .token.monster text { fill: #fff3ee; font-size: 3.6px; }
  .token.unseen { opacity: 0.45; }
  .token.ghosting { opacity: 0.3; }
  .token.drop { pointer-events: none; }
  .token.drop.bad circle { fill: #c4644f; }
  .vB .token.party circle { fill: #ffd479; }

  .door { cursor: pointer; }
  .door .hit { fill: transparent; }
  .vA .door .slab { fill: #f1f2ec; stroke: #23262b; stroke-width: 0.6; }
  .vA .door .swing, .vA .door .leaf { fill: none; stroke: #23262b; stroke-width: 0.5; }
  .vA .door .bar { stroke: #23262b; stroke-width: 0.9; }
  .vB .door .slab { fill: #12385e; stroke: #eaf2f8; stroke-width: 0.6; }
  .vB .door .swing, .vB .door .leaf { fill: none; stroke: #eaf2f8; stroke-width: 0.5; }
  .vB .door .bar { stroke: #ffd479; stroke-width: 0.9; }
  .door .s { font-size: 2.2px; fill: #b2402f; font-weight: 700; }
  .door .icon { stroke-width: 0.5; }
  .vA .door .icon { fill: #f1f2ec; stroke: #23262b; }
  .vA .door .glyph { fill: #23262b; }
  .vA .door .glyph.line { fill: none; stroke: #23262b; stroke-width: 0.5; }
  .vB .door .icon { fill: #12385e; stroke: #eaf2f8; }
  .vB .door .glyph { fill: #eaf2f8; }
  .vB .door .glyph.line { fill: none; stroke: #eaf2f8; stroke-width: 0.5; }
  .stage .door.locked .icon { stroke: #c4644f; }
  .stage .door.locked .glyph { fill: #c4644f; }
  .stage .door.locked .glyph.line { fill: none; stroke: #c4644f; }
  .door .glyph-text { font-size: 3px; fill: #c4644f; }
  .vC .door .slab { fill: #241d15; stroke: #c9a25e; stroke-width: 0.6; }
  .vC .door .swing, .vC .door .leaf { fill: none; stroke: #c9a25e; stroke-width: 0.5; }
  .vC .door .bar { stroke: #c4644f; stroke-width: 0.9; }
  .vC .door .icon { fill: #0e0b08; stroke: #c9a25e; }
  .vC .door .glyph { fill: #c9a25e; }
  .vC .door .glyph.line { fill: none; stroke: #c9a25e; stroke-width: 0.5; }
  .door:focus-visible { outline: none; }
  .door:focus-visible .icon, .door:focus-visible .slab { stroke: #ffd479; stroke-width: 1; }

  .openexit circle { fill: none; stroke-dasharray: 1 1; stroke-width: 0.6; }
  .openexit text { font-size: 4.6px; font-weight: 700; }
  .vA .openexit circle { stroke: #23262b; fill: #f1f2ec; }
  .vA .openexit text { fill: #23262b; }
  .vB .openexit circle { stroke: #eaf2f8; fill: #12385e; }
  .vB .openexit text { fill: #eaf2f8; }
  .vC .openexit circle { stroke: #c9a25e; fill: #0e0b08; }
  .vC .openexit text { fill: #c9a25e; }
  .openexit { cursor: help; }

  .link { cursor: pointer; }
  .link rect { stroke-width: 0.7; }
  .link .steps { fill: none; stroke-width: 0.8; }
  .link .linklabel { font-size: 3.4px; }
  .vA .link rect { fill: #f1f2ec; stroke: #23262b; }
  .vA .link .steps { stroke: #23262b; }
  .vA .link .linklabel { fill: #23262b; font-style: italic; }
  .vB .link rect { fill: #12385e; stroke: #ffd479; }
  .vB .link .steps { stroke: #ffd479; }
  .vB .link .linklabel { fill: #ffd479; font-family: ui-sans-serif, system-ui, sans-serif; }
  .vC .link rect { fill: #0e0b08; stroke: #c9a25e; }
  .vC .link .steps { stroke: #c9a25e; }
  .vC .link .linklabel { fill: #c9a25e; }
  .link:hover rect { stroke-width: 1.3; }

  .lights circle { mix-blend-mode: screen; }
  .visedge { fill: none; stroke: #ffcf7a55; stroke-width: 0.5; pointer-events: none; }

  .dropnote, .hovername {
    position: fixed; pointer-events: none; padding: 4px 10px; border-radius: 6px; font-size: 13px;
  }
  .dropnote { left: 50%; top: 18px; transform: translateX(-50%); background: #3a1a14; color: #f6d7cf; border: 1px solid #c4644f; }
  .hovername { background: #0e0b08ee; color: #e8dcc2; border: 1px solid #3a2f22; }
</style>
