<!-- PROTOTYPE (#54). Styled render (Lantern) of a Referee map: terrain, features, labeled connections, links, fog. -->
<script lang="ts">
  import { bounds, inShape, shapePath } from '../map/geometry'
  import { joint, labelPoint, type Placed } from './layout'
  import type { Pt, RefereeMap } from './types'

  let {
    map,
    placed,
    proposed,
    fog,
    names,
  }: {
    map: RefereeMap
    placed: Placed[]
    proposed: boolean
    fog: Record<string, 'hidden' | 'known' | 'explored'> | null
    names: boolean
  } = $props()

  // Terrain styles. `wall` draws a wall stroke on the outer edge; shared edges vanish under the neighbour's floor.
  const TERRAIN: Record<string, { fill: string; wall: boolean; pattern?: string; rough?: boolean }> = {
    floor: { fill: '#241d15', wall: true },
    stone: { fill: '#2b241b', wall: true, pattern: 'flag' },
    cavern: { fill: '#231c14', wall: true, pattern: 'speckle', rough: true },
    water: { fill: '#12303b', wall: false, pattern: 'ripple' },
    chasm: { fill: '#030303', wall: false, pattern: 'depth', rough: true },
    rubble: { fill: '#241d15', wall: true, pattern: 'rubble' },
    grass: { fill: '#1b2515', wall: false, pattern: 'tuft' },
    marsh: { fill: '#18221d', wall: false, pattern: 'reed' },
    forest: { fill: '#121d0e', wall: false, pattern: 'trees' },
    road: { fill: '#2c261d', wall: false, pattern: 'cobble' },
    cobbles: { fill: '#2c261d', wall: false, pattern: 'cobble' },
    deck: { fill: '#3a2a18', wall: true, pattern: 'plank' },
    rock: { fill: '#0b0907', wall: false, pattern: 'hatch' },
    sea: { fill: '#0d2430', wall: false, pattern: 'ripple' },
  }
  const plain = TERRAIN.floor
  const style = (t?: string) => (t && TERRAIN[t]) || plain

  let svg = $state<SVGSVGElement>()
  let view = $state({ x: 0, y: 0, k: 1 })
  let pan: { x: number; y: number; vx: number; vy: number } | null = null

  let [W, H] = $derived(map.size)
  let r = $derived(Math.max(W, H) / 300)
  let unit = $derived(map.grid.size)
  let byId = $derived(Object.fromEntries(placed.map((a) => [a.id, a])))
  let ground = $derived(proposed && map.ground ? style(map.ground) : null)
  let seen = (id: string) => !fog || fog[id] !== 'hidden'
  let here = $derived(fog ? placed[0]?.id : undefined)

  let joints = $derived(
    map.connections
      .filter((c) => byId[c.a] && byId[c.b])
      .map((c) => ({ c, j: c.at ? { a: c.at, b: c.at, mid: c.at, touching: true, gap: 0 } : joint(byId[c.a].shape, byId[c.b].shape, unit) })),
  )
  // Moves the name up or down inside the area until no feature or link mark sits under it.
  function namePoint(a: Placed): Pt {
    const c = labelPoint(a.shape)
    const marks: Pt[] = [...(a.features ?? []).map((f) => f.at), ...map.links.filter((l) => l.area === a.id && l.at).map((l) => l.at!)]
    for (const dy of [0, -5, 5, -9, 9, -13, 13, -18, 18]) {
      const p: Pt = [c[0], c[1] + dy * r]
      if (!a.shape.some((s) => inShape(s, p))) continue
      if (marks.every((m) => Math.abs(m[1] - p[1]) > 4.5 * r || Math.abs(m[0] - p[0]) > 22 * r)) return p
    }
    return c
  }
  let party = $derived<Pt | null>(here ? labelPoint(byId[here].shape) : null)

  $effect(() => {
    if (!svg) return
    const box = svg.getBoundingClientRect()
    const k = Math.min((box.width - 40) / W, (box.height - 40) / H)
    view = { k, x: (box.width - W * k) / 2, y: (box.height - H * k) / 2 }
  })

  function onpointerdown(e: PointerEvent) {
    pan = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y }
  }
  function onpointermove(e: PointerEvent) {
    if (pan) view = { ...view, x: pan.vx + e.clientX - pan.x, y: pan.vy + e.clientY - pan.y }
  }
  function onwheel(e: WheelEvent) {
    e.preventDefault()
    const box = svg!.getBoundingClientRect()
    const px = e.clientX - box.left
    const py = e.clientY - box.top
    const k = view.k * Math.exp(-e.deltaY * 0.0015)
    view = { k, x: px - ((px - view.x) * k) / view.k, y: py - ((py - view.y) * k) / view.k }
  }

  const ICON_FILL: Record<string, string> = { tree: '#3f5a2c', fire: '#e0913e', water: '#3d7d93', well: '#3d7d93' }
</script>

<svg bind:this={svg} class="stage" {onpointerdown} {onpointermove} onpointerup={() => (pan = null)} {onwheel} role="application" aria-label="Map {map.name}" style="--r:{r}">
  <defs>
    <pattern id="p-grid" width={unit} height={unit} patternUnits="userSpaceOnUse">
      <path d="M{unit} 0V{unit}H0" fill="none" stroke="#c9a25e" stroke-opacity="0.09" stroke-width={0.3 * r} />
    </pattern>
    <pattern id="p-hatch" width={4 * r} height={4 * r} patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
      <line x1="0" y1="0" x2="0" y2={4 * r} stroke="#2a2118" stroke-width={0.9 * r} />
    </pattern>
    <pattern id="p-speckle" width={9 * r} height={9 * r} patternUnits="userSpaceOnUse">
      <circle cx={2 * r} cy={3 * r} r={0.5 * r} fill="#4a3c2b" /><circle cx={6.5 * r} cy={7 * r} r={0.35 * r} fill="#4a3c2b" /><circle cx={7 * r} cy={1.5 * r} r={0.25 * r} fill="#4a3c2b" />
    </pattern>
    <pattern id="p-ripple" width={12 * r} height={6 * r} patternUnits="userSpaceOnUse">
      <path d="M{1 * r} {3 * r}q{1.5 * r} {-1.2 * r} {3 * r} 0t{3 * r} 0" fill="none" stroke="#5aa3b8" stroke-opacity="0.35" stroke-width={0.35 * r} />
    </pattern>
    <radialGradient id="p-depth"><stop offset="0" stop-color="#000" /><stop offset="1" stop-color="#1a140e" /></radialGradient>
    <pattern id="p-rubble" width={8 * r} height={8 * r} patternUnits="userSpaceOnUse">
      <path d="M{1 * r} {2 * r}l{1.2 * r} {-0.8 * r}l{0.9 * r} {1 * r}z M{5 * r} {6 * r}l{1.5 * r} {-0.5 * r}l{-0.3 * r} {1.2 * r}z" fill="#5a4935" />
    </pattern>
    <pattern id="p-tuft" width={10 * r} height={10 * r} patternUnits="userSpaceOnUse">
      <path d="M{2 * r} {4 * r}l{0.4 * r} {-1.2 * r}M{2.6 * r} {4 * r}l{0.1 * r} {-1.4 * r}M{3.2 * r} {4 * r}l{-0.2 * r} {-1.1 * r}M{7 * r} {9 * r}l{0.4 * r} {-1.2 * r}M{7.6 * r} {9 * r}l{0.1 * r} {-1.4 * r}" stroke="#4b6638" stroke-width={0.3 * r} />
    </pattern>
    <pattern id="p-reed" width={8 * r} height={8 * r} patternUnits="userSpaceOnUse">
      <path d="M{2 * r} {5 * r}v{-2 * r}M{3 * r} {5 * r}v{-2.6 * r}M{6 * r} {2 * r}h{1.6 * r}" stroke="#4f6b5a" stroke-width={0.3 * r} />
    </pattern>
    <pattern id="p-trees" width={12 * r} height={12 * r} patternUnits="userSpaceOnUse">
      <circle cx={3 * r} cy={3 * r} r={2.4 * r} fill="#26381b" /><circle cx={9 * r} cy={8 * r} r={2.8 * r} fill="#22331a" />
    </pattern>
    <pattern id="p-cobble" width={5 * r} height={5 * r} patternUnits="userSpaceOnUse">
      <rect x={0.4 * r} y={0.4 * r} width={4.2 * r} height={4.2 * r} rx={1 * r} fill="none" stroke="#3d342a" stroke-width={0.35 * r} />
    </pattern>
    <pattern id="p-flag" width={10 * r} height={10 * r} patternUnits="userSpaceOnUse">
      <path d="M0 {5 * r}H{10 * r}M{5 * r} 0V{5 * r}M{2 * r} {5 * r}V{10 * r}" stroke="#3a3024" stroke-width={0.35 * r} />
    </pattern>
    <pattern id="p-plank" width={40 * r} height={3 * r} patternUnits="userSpaceOnUse">
      <path d="M0 0H{40 * r}M{12 * r} 0V{3 * r}" stroke="#2a1d10" stroke-width={0.3 * r} />
    </pattern>
    <filter id="rough" filterUnits="userSpaceOnUse" x="-20" y="-20" width={W + 40} height={H + 40}>
      <feTurbulence type="fractalNoise" baseFrequency={0.06 / r} numOctaves="2" seed="3" />
      <feDisplacementMap in="SourceGraphic" scale={3.5 * r} />
    </filter>
    {#if fog}
      <mask id="fogmask" maskUnits="userSpaceOnUse" x="-50" y="-50" width={W + 100} height={H + 100}>
        <rect x="-50" y="-50" width={W + 100} height={H + 100} fill="white" />
        {#each placed.filter((a) => seen(a.id)) as a (a.id)}
          <path d={shapePath(a.shape)} fill="black" stroke="black" stroke-width={3 * r} />
        {/each}
      </mask>
    {/if}
  </defs>

  <g transform="translate({view.x} {view.y}) scale({view.k})">
    <rect width={W} height={H} fill={ground ? ground.fill : '#070605'} />
    {#if ground?.pattern}<rect width={W} height={H} fill="url(#p-{ground.pattern})" />{/if}

    {#each placed as a (a.id)}
      {@const s = style(a.terrain)}
      {#if s.wall}<path class="wall" d={shapePath(a.shape)} stroke-width={2.2 * r} filter={s.rough ? 'url(#rough)' : undefined} />{/if}
    {/each}
    {#each placed as a (a.id)}
      {@const s = style(a.terrain)}
      <path d={shapePath(a.shape)} fill={s.pattern === 'depth' ? 'url(#p-depth)' : s.fill} filter={s.rough ? 'url(#rough)' : undefined} class:auto={a.auto} />
      {#if s.pattern && s.pattern !== 'depth'}<path d={shapePath(a.shape)} fill="url(#p-{s.pattern})" filter={s.rough ? 'url(#rough)' : undefined} />{/if}
      {#if !s.wall}<path d={shapePath(a.shape)} fill="none" stroke="#c9a25e" stroke-opacity="0.18" stroke-width={0.4 * r} stroke-dasharray="{1.5 * r} {1.5 * r}" />{/if}
      {#if proposed}
        {#each a.details ?? [] as d, i (i)}
          {@const ds = style(d.terrain)}
          <path d={shapePath(d.shape)} fill={ds.pattern === 'depth' ? 'url(#p-depth)' : ds.fill} filter={ds.rough ? 'url(#rough)' : undefined} />
          {#if ds.pattern && ds.pattern !== 'depth'}<path d={shapePath(d.shape)} fill="url(#p-{ds.pattern})" />{/if}
        {/each}
      {/if}
    {/each}
    {#if map.grid.type === 'square'}
      {#each placed as a (a.id)}<path d={shapePath(a.shape)} fill="url(#p-grid)" />{/each}
    {/if}

    {#each joints as { c, j } (c.id)}
      {#if !j.touching}
        <line class="bridge" x1={j.a[0]} y1={j.a[1]} x2={j.b[0]} y2={j.b[1]} stroke-width={1.6 * r} stroke-dasharray={c.label?.includes('crawl') ? `${1.2 * r} ${1.2 * r}` : undefined} />
      {/if}
      {#if c.door && c.door !== 'secret'}
        <rect class="door {c.door}" x={j.mid[0] - 2.2 * r} y={j.mid[1] - 2.2 * r} width={4.4 * r} height={4.4 * r} rx={0.8 * r} stroke-width={0.6 * r} />
      {/if}
      {#if names && c.label}
        <text class="clabel" x={j.mid[0]} y={j.mid[1] - 3 * r} font-size={3 * r} stroke-width={0.7 * r}>{c.label}</text>
      {/if}
    {/each}

    {#each placed as a (a.id)}
      {#each a.features ?? [] as f, i (i)}
        {@const kind = proposed ? f.kind : undefined}
        <g transform="translate({f.at[0]} {f.at[1]})">
          {#if kind === 'tree'}<circle r={2.6 * r} fill="#2f4a22" stroke="#141f0c" stroke-width={0.4 * r} />
          {:else if kind === 'pillar' || kind === 'stalagmite'}<circle r={1.6 * r} fill="#6b5638" />
          {:else if kind === 'statue'}<circle r={2.2 * r} fill="none" stroke="#c9a25e" stroke-width={0.6 * r} /><circle r={1 * r} fill="#c9a25e" />
          {:else if kind === 'altar' || kind === 'table' || kind === 'chest'}<rect x={-2.4 * r} y={-1.4 * r} width={4.8 * r} height={2.8 * r} fill={kind === 'chest' ? '#a07a3a' : '#5a4935'} stroke="#c9a25e" stroke-width={0.3 * r} />
          {:else if kind === 'well'}<circle r={2 * r} fill="#12303b" stroke="#8d7a5a" stroke-width={0.8 * r} />
          {:else if kind === 'fire'}<circle r={4 * r} fill="#e0913e" opacity="0.18" /><circle r={1.3 * r} fill="#e0913e" />
          {:else if kind === 'mast'}<circle r={1.8 * r} fill="#6b4a26" stroke="#c9a25e" stroke-width={0.4 * r} /><path d="M{-4 * r} 0H{4 * r}" stroke="#8d6a40" stroke-width={0.6 * r} />
          {:else if kind === 'boat'}<ellipse rx={5 * r} ry={1.8 * r} fill="#5a3f22" stroke="#c9a25e" stroke-width={0.3 * r} />
          {:else if kind === 'wheel'}<circle r={1.8 * r} fill="none" stroke="#c9a25e" stroke-width={0.5 * r} /><path d="M{-2.6 * r} 0H{2.6 * r}M0 {-2.6 * r}V{2.6 * r}" stroke="#c9a25e" stroke-width={0.3 * r} />
          {:else if kind === 'pit'}<circle r={2.2 * r} fill="#000" stroke="#6b5638" stroke-width={0.5 * r} />
          {:else}<rect x={-1.1 * r} y={-1.1 * r} width={2.2 * r} height={2.2 * r} transform="rotate(45)" fill="#c9a25e" />{/if}
          {#if names}<text class="flabel" x={3.2 * r} y={1 * r} font-size={2.6 * r} stroke-width={0.6 * r}>{f.label}</text>{/if}
        </g>
      {/each}
    {/each}

    {#each map.links as l (l.id)}
      {#if byId[l.area]}
        {@const at = l.at ?? labelPoint(byId[l.area].shape)}
        <g class="link" transform="translate({at[0]} {at[1]})">
          <rect x={-3.6 * r} y={-3.6 * r} width={7.2 * r} height={7.2 * r} rx={1 * r} stroke-width={0.5 * r} />
          <path d="M{-2 * r} {2 * r}H{-0.6 * r}V{0.6 * r}H{0.8 * r}V{-0.8 * r}H{2.2 * r}" fill="none" stroke-width={0.5 * r} />
          {#if names}<text y={6.6 * r} font-size={2.8 * r} stroke-width={0.6 * r}>{l.label}{l.target ? '' : ' (?)'}</text>{/if}
        </g>
      {/if}
    {/each}

    {#if names}
      {#each placed as a (a.id)}
        {@const p = namePoint(a)}
        <text class="aname" x={p[0]} y={p[1]} font-size={4 * r} stroke-width={0.9 * r}>{a.name}</text>
      {/each}
    {/if}

    {#if fog}
      <rect x="-50" y="-50" width={W + 100} height={H + 100} fill="#070605" mask="url(#fogmask)" />
      {#each placed.filter((a) => fog[a.id] !== 'hidden' && a.id !== here) as a (a.id)}
        <path d={shapePath(a.shape)} fill="#000" opacity={fog[a.id] === 'known' ? 0.62 : 0.38} />
      {/each}
      {#if party}
        <g transform="translate({party[0]} {party[1] + 7 * r})"><circle r={3.2 * r} fill="#f3e6c4" stroke="#1b1611" stroke-width={0.6 * r} /><text y={1.1 * r} font-size={3 * r} fill="#1b1611" font-weight="700">P</text></g>
      {/if}
    {/if}

    {#if !fog}
      {#each placed.filter((a) => a.auto) as a (a.id)}
        {@const b = bounds(a.shape)}
        <text class="autotag" x={(b[0] + b[2]) / 2} y={b[3] + 3 * r} font-size={2.4 * r}>auto layout</text>
      {/each}
    {/if}
  </g>
</svg>

<style>
  .stage { width: 100%; height: 100%; display: block; background: #070605; cursor: grab; touch-action: none; user-select: none; }
  text { text-anchor: middle; pointer-events: none; font-family: 'Iowan Old Style', Georgia, serif; paint-order: stroke; stroke: #0e0b08; }
  .wall { fill: none; stroke: #6b5638; stroke-linejoin: round; }
  .aname { fill: #e8dcc2; }
  .clabel { fill: #c9a25e; font-style: italic; }
  .flabel { fill: #bfae8c; text-anchor: start; }
  .bridge { stroke: #8d6a40; stroke-linecap: round; }
  .door { fill: #241d15; stroke: #c9a25e; }
  .door.locked { stroke: #c4644f; }
  .door.open { fill: #0e0b08; }
  .link rect { fill: #0e0b08; stroke: #c9a25e; }
  .link path { stroke: #c9a25e; }
  .link text { fill: #c9a25e; }
  .autotag { fill: #c4644f; font-family: ui-sans-serif, system-ui, sans-serif; }
</style>
