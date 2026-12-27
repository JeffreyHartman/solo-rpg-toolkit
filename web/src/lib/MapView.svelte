<!-- The styled render of the map in view (the active map, or another known map) in map units: ground, areas by terrain, gaps, features, fog, doors, labels, links and the tokens with their labels. A click on an NPC token opens its record. Drag pans, the wheel zooms, and a step of the party out of the free area centres its token. A click on a door of the party area opens its actions. On the active map, a drag of the party token shows the route that the engine lists for the area under the pointer, and the drop sends the drop point. -->
<script lang="ts" module>
  /** The edges, in pixels of the map view, of the part that no dock and no bar covers. */
  export type FreeArea = { left: number; right: number; top: number; bottom: number }
</script>

<script lang="ts">
  import { tick } from 'svelte'
  import MapDoor from './MapDoor.svelte'
  import MapFeature from './MapFeature.svelte'
  import { iconOf, lookOf, type Look } from './mapLooks'
  import { mapOptions } from './mapOptions.svelte'
  import { snapsOn } from './mapSnap.svelte'
  import { shownMapId, viewedMapId } from './mapView.svelte'
  import { areaBounds, inArea, keyedAreas, labelPoint, nearestOnLattice, partyToken, shapePath, tokenPoint } from './maps'
  import { duration } from '@solo-rpg/shared/duration'
  import type { Action, Area, DoorState, EngineState, Point, Token } from '@solo-rpg/shared/protocol'
  import { openRecord } from './reader'
  import { act, doorActions, game, linkActionFor, moveActionTo } from './socket.svelte'

  let { snapshot, freeArea }: { snapshot: EngineState; freeArea: () => FreeArea } = $props()

  // Another known map in view is read-only: its areas, doors and links offer no action, and the party is not on it.
  let viewing = $derived(viewedMapId(snapshot) !== null)
  const moveTo = (area: string) => (viewing ? undefined : moveActionTo(area))
  const linkVia = (link: string) => (viewing ? undefined : linkActionFor(link))
  const doorsOf = (connection: string) => (viewing ? [] : doorActions(connection))
  // Finds the action bar's own move action, so a click runs the same step.
  const stepThrough = (connection: string, far: string) =>
    viewing || game.refereeBusy
      ? undefined
      : game.actions.find((a) => a.command.type === 'move' && a.command.to === far && (a.command.connection ?? connection) === connection)

  // Screen pixels per grid space at zoom 1.
  const CELL = 32
  // Screen pixels at zoom 1.
  const PARTY_RADIUS = 8
  const DRAG_THRESHOLD = 4

  let view = $state({ x: 0, y: 0, k: 1 })
  let fittedFor: string | null = null
  let svg = $state<SVGSVGElement>()
  let drag: { x: number; y: number; vx: number; vy: number; moved: boolean } | null = null
  let hover = $state<{ name: string; x: number; y: number } | null>(null)
  // The party token while the player drags it: the pointer in map units, and where the drag started on screen.
  let carry = $state<{ at: Point; sx: number; sy: number } | null>(null)

  let shownId = $derived(shownMapId(snapshot))
  let map = $derived(shownId ? (snapshot.maps[shownId] ?? null) : null)
  let g = $derived(map?.grid.size || 10)
  let scale = $derived(CELL / g)
  // Map units per screen pixel at zoom 1; the styles multiply pixel sizes by it.
  let u = $derived(1 / scale)
  let fontSize = $derived(12 * u)
  let party = $derived(partyToken(map))

  type Shown = { id: string; n: number; area: Area; path: string; look: Look; box: { x: number; y: number; w: number; h: number } }
  let shown = $derived<Shown[]>(
    keyedAreas(map).map(({ id, n, area }) => ({ id, n, area, path: shapePath(area.shape!), look: lookOf(area.terrain), box: areaBounds(area)! })),
  )
  let byId = $derived(Object.fromEntries(shown.map((a) => [a.id, a])))

  let extent = $derived.by(() => {
    if (shown.length === 0) return { x: 0, y: 0, w: 0, h: 0 }
    const x0 = Math.min(...shown.map((a) => a.box.x))
    const y0 = Math.min(...shown.map((a) => a.box.y))
    const x1 = Math.max(...shown.map((a) => a.box.x + a.box.w))
    const y1 = Math.max(...shown.map((a) => a.box.y + a.box.h))
    const m = g * 30
    return { x: x0 - m, y: y0 - m, w: x1 - x0 + 2 * m, h: y1 - y0 + 2 * m }
  })

  // Each gap is a band one grid space wide. Its ends reach past the walls of the areas that are shown, so the band cuts them.
  let gaps = $derived(
    (map?.connections ?? []).flatMap((c) => {
      if (!c.gap) return []
      const aShown = !!byId[c.a]
      const bShown = !!byId[c.b]
      if (c.gap.touching && aShown && bShown) return []
      const [ax, ay] = c.gap.a
      const [bx, by] = c.gap.b
      const length = Math.hypot(bx - ax, by - ay)
      if (length === 0) return []
      const reach = g * 0.3
      const dx = ((bx - ax) / length) * reach
      const dy = ((by - ay) / length) * reach
      const from: Point = aShown ? [ax - dx, ay - dy] : [ax, ay]
      const to: Point = bShown ? [bx + dx, by + dy] : [bx, by]
      const lit = c.a === party?.area || c.b === party?.area
      return [{
        id: c.id,
        path: `M${from[0]} ${from[1]}L${to[0]} ${to[1]}`,
        between: `M${ax} ${ay}L${bx} ${by}`,
        touching: c.gap.touching,
        lit,
        step: lit ? stepThrough(c.id, c.a === party?.area ? c.b : c.a) : undefined,
      }]
    }),
  )

  // Each door sits at the middle of its gap: on the shared wall of touching areas, or across the narrowest band between them.
  type ShownDoor = { id: string; state: DoorState; at: Point; angle: number; reach: boolean; trap?: string }
  let doors = $derived<ShownDoor[]>(
    (map?.connections ?? []).flatMap((c) => {
      if (!c.door || !c.gap) return []
      const [ax, ay] = c.gap.a
      const [bx, by] = c.gap.b
      return [{
        id: c.id,
        state: c.door.state,
        at: [(ax + bx) / 2, (ay + by) / 2] as Point,
        angle: (Math.atan2(by - ay, bx - ax) * 180) / Math.PI,
        reach: !viewing && (c.a === party?.area || c.b === party?.area),
        trap: c.door.trap?.text,
      }]
    }),
  )
  // The tip opens to the left of the pointer on the right half of the map, so the edge of the map does not cut it.
  let trapTip = $state<{ text: string; x: number; y: number; left: boolean; width: number } | null>(null)
  function showTrap(text: string | null, e: PointerEvent) {
    const box = svg?.getBoundingClientRect()
    trapTip = text && box
      ? { text, x: e.clientX - box.left, y: e.clientY - box.top, left: e.clientX - box.left > box.width / 2, width: box.width }
      : null
  }
  let menu = $state<{ id: string; x: number; y: number } | null>(null)
  let menuDoor = $derived(menu ? doors.find((d) => d.id === menu!.id) : undefined)
  let menuActions = $derived(menu ? doorsOf(menu.id) : [])

  function openDoorMenu(d: ShownDoor) {
    if (drag?.moved || !d.reach || !svg) return
    const k = view.k * scale
    menu = { id: d.id, x: view.x + d.at[0] * k, y: view.y + d.at[1] * k }
  }
  function runDoorAction(command: Record<string, unknown> & { type: string }) {
    menu = null
    act(command)
  }
  // The player view holds only the tokens that the player may see, so each one is drawn.
  type Placed = { id: string; kind: Token['kind']; ref: string; label: string; at: Point; area: string }
  let tokens = $derived<Placed[]>(
    (map?.tokens ?? []).flatMap((t) => {
      const at = map ? tokenPoint(map, t) : null
      return at ? [{ id: t.id, kind: t.kind, ref: t.ref, label: t.kind === 'party' ? '' : (t.label ?? t.ref), at, area: t.area }] : []
    }),
  )

  // The lattice fallback finds room along the arm of a narrow hall, where no step up or down clears the name.
  function namePoint(a: Shown): Point {
    const c = labelPoint(a.area, g)!
    const marks: Point[] = [
      ...(a.area.features ?? []).map((f) => f.at),
      ...tokens.filter((t) => t.area === a.id).map((t) => t.at),
    ]
    const half = (a.area.name.length * fontSize) / 3.4 + g * 0.4
    const lines = mapOptions.key && mapOptions.names ? [0, -1.3 * fontSize] : [0]
    const clear = (p: Point) =>
      lines.every((dy) => inArea(a.area, [p[0], p[1] + dy])) &&
      marks.every((m) => lines.every((dy) => Math.abs(m[1] - p[1] - dy) > fontSize * 0.6 + g * 0.35 || Math.abs(m[0] - p[0]) > half))
    for (const step of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
      const p: Point = [c[0], c[1] + step * fontSize * 0.9]
      if (clear(p)) return p
    }
    return nearestOnLattice(a.box, g, c, clear) ?? c
  }
  let labels = $derived(
    mapOptions.names || mapOptions.key ? shown.map((a) => ({ a, at: namePoint(a) })) : [],
  )

  let token = $derived<Point | null>(tokens.find((t) => t.kind === 'party')?.at ?? null)

  let carryArea = $derived(carry ? (shown.find((a) => inArea(a.area, carry!.at)) ?? null) : null)
  let carryRoute = $derived(carryArea ? game.routes[carryArea.id] : undefined)
  // The route line passes the label point of each area between two gaps, so it does not cut the inner corner of an L shaped hall.
  let routeLine = $derived.by(() => {
    if (!carry || !token || !map || !carryRoute || 'refused' in carryRoute) return null
    const points: Point[] = [token]
    const last = carryRoute.connections.length - 1
    carryRoute.connections.forEach((id, i) => {
      const c = map!.connections.find((k) => k.id === id)
      const far = byId[carryRoute.areas[i + 1]]
      if (c?.gap) {
        points.push([(c.gap.a[0] + c.gap.b[0]) / 2, (c.gap.a[1] + c.gap.b[1]) / 2])
        if (far && i < last) points.push(labelPoint(far.area, g)!)
      } else if (far) points.push(labelPoint(far.area, g)!)
    })
    points.push(carry.at)
    return points.map((p) => p.join(',')).join(' ')
  })
  let carryNote = $derived.by(() => {
    if (!carry || !carryRoute || !('refused' in carryRoute)) return null
    const k = view.k * scale
    return { text: carryRoute.refused, x: view.x + carry.at[0] * k, y: view.y + carry.at[1] * k }
  })

  // A link stands at its `at` point, or below the label point of its area.
  let mapLinks = $derived(
    (map?.links ?? []).flatMap((l) => {
      const home = byId[l.area]
      if (!home) return []
      const c = labelPoint(home.area, g)!
      const at: Point = l.at ?? [c[0], c[1] + g * 0.8]
      return [{ id: l.id, label: l.time ? `${l.label} (${duration(l.time)})` : l.label, at }]
    }),
  )

  // The map in view with the place of the party token on it. A string, so the effect runs only when one of them changes.
  let place = $derived(shown.length > 0 ? `${shownId} ${token}` : null)
  $effect(() => {
    // On the first run, the bars that bound the free area are not mounted until the tick.
    if (place !== null) void tick().then(followParty)
  })

  /** Centres the party token, or the middle of the map, when a map opens. After that, centres the token when part of it is outside the free area. */
  function followParty() {
    const opens = fittedFor !== shownId
    if (!opens && !token) return
    const [x, y] = token ?? [extent.x + extent.w / 2, extent.y + extent.h / 2]
    const { left, right, top, bottom } = freeArea()
    const zoom = opens ? 1 : view.k
    const dx = x * zoom * scale
    const dy = y * zoom * scale
    const r = PARTY_RADIUS * zoom
    const inside = view.x + dx - r >= left && view.x + dx + r <= right && view.y + dy - r >= top && view.y + dy + r <= bottom
    if (!opens && inside) return
    menu = null
    view = { k: zoom, x: (left + right) / 2 - dx, y: (top + bottom) / 2 - dy }
    fittedFor = shownId
  }

  function toMap(e: { clientX: number; clientY: number }): Point {
    const box = svg!.getBoundingClientRect()
    const k = view.k * scale
    return [(e.clientX - box.left - view.x) / k, (e.clientY - box.top - view.y) / k]
  }

  function onpointerdown(e: PointerEvent) {
    menu = null
    drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false }
  }
  function pickUp(e: PointerEvent) {
    if (viewing || game.refereeBusy || e.button !== 0) return
    e.stopPropagation()
    menu = null
    hover = null
    svg?.setPointerCapture?.(e.pointerId)
    carry = { at: toMap(e), sx: e.clientX, sy: e.clientY }
  }
  function onpointermove(e: PointerEvent) {
    if (carry) {
      carry.at = toMap(e)
      return
    }
    if (drag) {
      const dx = e.clientX - drag.x
      const dy = e.clientY - drag.y
      if (Math.hypot(dx, dy) > DRAG_THRESHOLD) drag.moved = true
      if (drag.moved) {
        view = { ...view, x: drag.vx + dx, y: drag.vy + dy }
        hover = null
        return
      }
    }
    if (!mapOptions.hover || !svg) {
      hover = null
      return
    }
    const p = toMap(e)
    const under = shown.find((a) => inArea(a.area, p))
    const box = svg.getBoundingClientRect()
    hover = under ? { name: under.area.name, x: e.clientX - box.left, y: e.clientY - box.top } : null
  }
  function onpointerup(e: PointerEvent) {
    if (carry) {
      const at = toMap(e)
      const far = Math.hypot(e.clientX - carry.sx, e.clientY - carry.sy) > DRAG_THRESHOLD
      carry = null
      if (far) act({ type: 'drop', at, ...(map && shownId ? { snap: snapsOn(shownId, map) } : {}) })
      return
    }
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
    const action = moveTo(area)
    if (action) act(action.command)
  }
  function takeGap(action: Action | undefined) {
    if (drag?.moved || !action) return
    act(action.command)
  }
  function takeLink(link: string) {
    if (drag?.moved) return
    const action = linkVia(link)
    if (action) act(action.command)
  }
  $effect(() => {
    if (!mapOptions.hover) hover = null
  })
</script>

<div class="map-stage">
  <svg
    bind:this={svg}
    {onpointerdown}
    {onpointermove}
    {onpointerup}
    {onwheel}
    onpointerleave={() => (hover = null)}
    role="application"
    aria-label="Map {map?.name ?? ''}"
    style="--u:{u}"
  >
    <defs>
      <pattern id="map-grid" width={g} height={g} patternUnits="userSpaceOnUse">
        <path class="grid" d="M{g} 0V{g}H0" />
      </pattern>
      <pattern id="map-flag" width={g} height={g} patternUnits="userSpaceOnUse">
        <path class="pat-line" d="M0 {g / 2}H{g}M{g / 2} 0V{g / 2}M{g / 4} {g / 2}V{g}" stroke-width={g * 0.04} />
      </pattern>
      <pattern id="map-speckle" width={g * 0.9} height={g * 0.9} patternUnits="userSpaceOnUse">
        <circle class="pat-dot" cx={g * 0.2} cy={g * 0.3} r={g * 0.05} /><circle class="pat-dot" cx={g * 0.65} cy={g * 0.7} r={g * 0.035} /><circle class="pat-dot" cx={g * 0.7} cy={g * 0.15} r={g * 0.025} />
      </pattern>
      <pattern id="map-ripple" width={g * 1.2} height={g * 0.6} patternUnits="userSpaceOnUse">
        <path class="pat-ripple" d="M{g * 0.1} {g * 0.3}q{g * 0.15} {-g * 0.12} {g * 0.3} 0t{g * 0.3} 0" stroke-width={g * 0.035} />
      </pattern>
      <pattern id="map-tuft" width={g} height={g} patternUnits="userSpaceOnUse">
        <path class="pat-tuft" d="M{g * 0.2} {g * 0.4}l{g * 0.04} {-g * 0.12}M{g * 0.26} {g * 0.4}l{g * 0.01} {-g * 0.14}M{g * 0.7} {g * 0.9}l{g * 0.04} {-g * 0.12}M{g * 0.76} {g * 0.9}l{g * 0.01} {-g * 0.14}" stroke-width={g * 0.03} />
      </pattern>
      <pattern id="map-hatch" width={g * 0.4} height={g * 0.4} patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
        <line class="pat-line" x1="0" y1="0" x2="0" y2={g * 0.4} stroke-width={g * 0.09} />
      </pattern>
      <pattern id="map-plank" width={g * 4} height={g * 0.3} patternUnits="userSpaceOnUse">
        <path class="pat-line" d="M0 0H{g * 4}M{g * 1.2} 0V{g * 0.3}" stroke-width={g * 0.03} />
      </pattern>
      <filter id="map-fog-soft" x="-5%" y="-5%" width="110%" height="110%">
        <feGaussianBlur stdDeviation={g * 0.3} />
      </filter>
      <mask id="map-fog-mask" maskUnits="userSpaceOnUse" x={extent.x} y={extent.y} width={extent.w} height={extent.h}>
        <rect class="mask-open" x={extent.x} y={extent.y} width={extent.w} height={extent.h} />
        <g filter="url(#map-fog-soft)">
          {#each shown as a (a.id)}<path class="mask-seen" d={a.path} stroke-width={g * 1.2} />{/each}
          {#each gaps as gp (gp.id)}<path class="mask-seen" d={gp.path} stroke-width={g * 1.2} />{/each}
        </g>
      </mask>
    </defs>

    <g data-view transform="translate({view.x} {view.y}) scale({view.k * scale})">
      {#if map?.ground && shown.length}
        {@const ground = lookOf(map.ground)}
        <rect class="floor t-{ground.look}" data-ground={map.ground} x={extent.x} y={extent.y} width={extent.w} height={extent.h} />
        {#if ground.pattern}<rect class="pattern" x={extent.x} y={extent.y} width={extent.w} height={extent.h} fill="url(#map-{ground.pattern})" />{/if}
      {/if}

      {#each shown.filter((a) => a.look.wall) as a (a.id)}<path class="wall" d={a.path} />{/each}
      {#each gaps as gp (gp.id)}
        <g
          data-gap={gp.id}
          class:reach={!!gp.step}
          role="button"
          tabindex={gp.step ? 0 : -1}
          aria-hidden={!gp.step}
          aria-label={gp.step?.label}
          onclick={() => takeGap(gp.step)}
          onkeydown={(e) => e.key === 'Enter' && takeGap(gp.step)}
        >
          {#if !gp.touching}<path class="gap-wall" d={gp.path} stroke-width={g} />{/if}
          <path class="gap-floor" d={gp.path} stroke-width={g * (gp.touching ? 0.8 : 0.75)} />
        </g>
      {/each}
      {#each shown as a (a.id)}
        <path
          class="floor t-{a.look.look}"
          class:reach={!!moveTo(a.id)}
          data-area={a.id}
          data-terrain={a.look.look}
          d={a.path}
          role="button"
          tabindex="0"
          aria-label={a.area.name}
          onclick={() => go(a.id)}
          onkeydown={(e) => e.key === 'Enter' && go(a.id)}
        />
        {#if a.look.pattern}<path class="pattern" d={a.path} fill="url(#map-{a.look.pattern})" />{/if}
        {#if map?.grid.type === 'square'}<path class="pattern" d={a.path} fill="url(#map-grid)" />{/if}
      {/each}
      {#each shown as a (a.id)}
        {#each a.area.features ?? [] as f, i (i)}<MapFeature icon={iconOf(f.kind)} at={f.at} r={g * 0.3} />{/each}
      {/each}

      {#if map?.ground && shown.length}
        <rect class="fog" x={extent.x} y={extent.y} width={extent.w} height={extent.h} mask="url(#map-fog-mask)" />
      {/if}
      {#each shown.filter((a) => a.id !== party?.area) as a (a.id)}
        <path class="dim" class:known={a.area.fog === 'known'} data-dim={a.id} data-fog={a.area.fog} d={a.path} />
      {/each}
      {#each gaps.filter((gp) => !gp.lit && !gp.touching) as gp (gp.id)}<path class="dim gap-dim" d={gp.between} stroke-width={g} />{/each}

      {#each doors as d (d.id)}
        <MapDoor id={d.id} state={d.state} at={d.at} angle={d.angle} {g} icon={mapOptions.doorIcons} reach={d.reach} trap={d.trap} onclick={() => openDoorMenu(d)} ontrap={showTrap} />
      {/each}

      {#each labels as { a, at } (a.id)}
        {#if mapOptions.key}
          {@const y = mapOptions.names ? at[1] - 1.3 * fontSize : at[1]}
          <circle class="key-badge" cx={at[0]} cy={y} r={fontSize * 0.75} />
          <text class="key" x={at[0]} y={y}>{a.n}</text>
        {/if}
        {#if mapOptions.names}<text class="name" class:known={a.area.fog === 'known'} x={at[0]} y={at[1]}>{a.area.name}</text>{/if}
      {/each}

      {#each mapLinks as l (l.id)}
        {@const r = 7 * u}
        <g class="maplink" class:reach={!!linkVia(l.id)} data-link={l.id} onclick={() => takeLink(l.id)} role="button" tabindex="0" aria-label={l.label} onkeydown={(e) => e.key === 'Enter' && takeLink(l.id)}>
          <rect x={l.at[0] - r} y={l.at[1] - r} width={2 * r} height={2 * r} rx={2 * u} />
          <path d="M{l.at[0] - 4 * u} {l.at[1] + 4 * u}h{3 * u}v{-3 * u}h{3 * u}v{-3 * u}h{3 * u}" />
          <text x={l.at[0]} y={l.at[1] + r + 8 * u}>{l.label}</text>
        </g>
      {/each}
      {#if routeLine}<polyline class="route" data-route={carryArea?.id} points={routeLine} />{/if}
      {#each tokens as t (t.id)}
        {#if t.kind === 'party'}
          <g
            class="token party"
            class:lit={game.litToken === t.id}
            class:carry={!!carry}
            class:lift={!viewing && !game.refereeBusy}
            data-token={t.id}
            data-token-kind={t.kind}
            role="button"
            tabindex="-1"
            aria-label="Party token"
            onpointerdown={pickUp}
          >
            <circle cx={t.at[0]} cy={t.at[1]} r={PARTY_RADIUS * u} />
          </g>
        {:else if t.kind === 'npc'}
          <g
            class="token npc"
            class:lit={game.litToken === t.id}
            data-token={t.id}
            data-token-kind={t.kind}
            role="button"
            tabindex="0"
            aria-label="Record of {t.ref}"
            onclick={() => openRecord(t.ref)}
            onkeydown={(e) => e.key === 'Enter' && openRecord(t.ref)}
          >
            <circle cx={t.at[0]} cy={t.at[1]} r={8 * u} />
            {#if t.label}<text class="token-label" x={t.at[0]} y={t.at[1] + 16 * u}>{t.label}</text>{/if}
          </g>
        {:else if t.kind === 'body'}
          <g class="token body" data-token={t.id} data-token-kind={t.kind} role="img" aria-label={t.label}>
            <circle cx={t.at[0]} cy={t.at[1]} r={6 * u} />
            <path d="M{t.at[0] - 3 * u} {t.at[1] - 3 * u}l{6 * u} {6 * u}M{t.at[0] + 3 * u} {t.at[1] - 3 * u}l{-6 * u} {6 * u}" />
            {#if t.label}<text class="token-label" x={t.at[0]} y={t.at[1] + 14 * u}>{t.label}</text>{/if}
          </g>
        {:else}
          <g class="token {t.kind}" class:lit={game.litToken === t.id} data-token={t.id} data-token-kind={t.kind}>
            <circle cx={t.at[0]} cy={t.at[1]} r={8 * u} />
            {#if t.label}<text class="token-label" x={t.at[0]} y={t.at[1] + 16 * u}>{t.label}</text>{/if}
          </g>
        {/if}
      {/each}
      {#if carry}<circle class="token-ghost" data-carry cx={carry.at[0]} cy={carry.at[1]} r={PARTY_RADIUS * u} />{/if}
    </g>
  </svg>
  {#if menu && menuDoor}
    <div class="door-menu" role="menu" aria-label="Door actions" style="left:{menu.x + 12}px;top:{menu.y + 12}px">
      {#each menuActions as action (action.id)}
        <button type="button" role="menuitem" onclick={() => runDoorAction(action.command)}>{action.label}</button>
      {:else}
        <p>{menuDoor.state === 'locked' ? 'Locked. Ask the Referee in the chat.' : 'Nothing to do here now.'}</p>
      {/each}
    </div>
  {/if}
  {#if carryNote}<div class="route-note" data-route-refused style="left:{carryNote.x}px;top:{carryNote.y - 18}px">{carryNote.text}</div>{/if}
  {#if trapTip}
    <div
      class="hover-name trap-tip"
      role="tooltip"
      style="{trapTip.left ? `right:${trapTip.width - trapTip.x + 14}px` : `left:${trapTip.x + 14}px`};top:{trapTip.y + 10}px"
    >{trapTip.text}</div>
  {:else if hover}<div class="hover-name" style="left:{hover.x + 14}px;top:{hover.y + 10}px">{hover.name}</div>{/if}
  {#if !map}
    <div class="empty" role="status">
      <p>No map yet.</p>
      <p class="note">The Referee makes the first maps and places the party when the campaign starts.</p>
    </div>
  {/if}
</div>

<style>
  .map-stage { position: relative; width: 100%; height: 100%; }
  .empty {
    position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center;
    gap: 4px; pointer-events: none; text-align: center; padding: 24px; font-family: var(--font-story); color: var(--map-label);
  }
  .empty p { margin: 0; max-width: 360px; }
  .empty p:first-child { font-size: 1.4em; }
  .empty .note { font-family: var(--font-ui); opacity: 0.8; }
  svg { width: 100%; height: 100%; display: block; background: var(--map-fog); cursor: grab; touch-action: none; user-select: none; }
  text {
    font-family: var(--font-story); font-size: calc(12px * var(--u)); text-anchor: middle; dominant-baseline: middle;
    pointer-events: none; paint-order: stroke; stroke: var(--map-label-halo); stroke-width: calc(3px * var(--u));
  }
  .grid { fill: none; stroke: var(--map-grid); stroke-width: calc(1px * var(--u)); }
  .pat-line { stroke: var(--map-pattern); fill: none; }
  .pat-dot { fill: var(--map-pattern); }
  .pat-ripple { stroke: var(--map-water-ink); stroke-opacity: 0.35; fill: none; }
  .pat-tuft { stroke: var(--map-grass-ink); fill: none; }
  .pattern, .dim, .fog { pointer-events: none; }
  .wall { fill: none; stroke: var(--map-wall); stroke-width: calc(var(--map-wall-w) * 2px * var(--u)); stroke-linejoin: round; }
  .gap-wall { stroke: var(--map-wall); fill: none; }
  .gap-floor { stroke: var(--map-floor); fill: none; }
  [data-gap].reach { cursor: pointer; }
  [data-gap].reach:hover .gap-floor { stroke: var(--accent); }
  [data-gap]:focus { outline: none; }
  .floor { stroke: none; }
  .t-floor { fill: var(--map-floor); }
  .t-stone { fill: var(--map-stone); }
  .t-cavern { fill: var(--map-cavern); }
  .t-wood { fill: var(--map-wood); }
  .t-water { fill: var(--map-water); }
  .t-grass { fill: var(--map-grass); }
  .t-rock { fill: var(--map-rock); }
  .t-chasm { fill: var(--map-chasm); }
  .floor:focus { outline: none; }
  .floor:focus-visible { stroke: var(--accent); stroke-width: calc(var(--map-line-w) * 1px * var(--u)); }
  .floor.reach { cursor: pointer; }
  .floor.reach:hover { stroke: var(--accent); stroke-width: calc(var(--map-line-w) * 1px * var(--u)); }
  .mask-open { fill: white; }
  .mask-seen { fill: black; stroke: black; stroke-linejoin: round; }
  .fog { fill: var(--map-fog); }
  .dim { fill: var(--map-dim); opacity: var(--map-dim-explored); }
  .dim.known { opacity: var(--map-dim-known); }
  .gap-dim { fill: none; stroke: var(--map-dim); }
  .name { fill: var(--map-label); }
  .name.known { fill: var(--dim); }
  .key { fill: var(--map-ink); font-family: var(--font-ui); font-weight: bold; stroke: none; }
  .key-badge { fill: var(--map-ink-bg); stroke: var(--map-ink); stroke-width: calc(1px * var(--u)); pointer-events: none; }
  .maplink rect { fill: var(--map-ink-bg); stroke: var(--map-known-stroke); stroke-width: calc(var(--map-line-w) * 1px * var(--u)); }
  .maplink path { fill: none; stroke: var(--map-ink); stroke-width: calc(1.5px * var(--u)); }
  .maplink text { fill: var(--map-label); font-style: italic; font-size: calc(11px * var(--u)); }
  .maplink { pointer-events: bounding-box; }
  .maplink.reach { cursor: pointer; }
  .maplink.reach rect { stroke: var(--accent); filter: drop-shadow(0 0 4px var(--map-glow)); }
  .token { pointer-events: none; }
  .token.party.lift { pointer-events: auto; cursor: grab; }
  .token.npc { pointer-events: auto; cursor: pointer; }
  .token.party.carry { opacity: 0.45; cursor: grabbing; }
  .token-ghost { fill: var(--map-token); stroke: var(--accent); stroke-width: calc(var(--map-line-w) * 1px * var(--u)); pointer-events: none; }
  .route {
    fill: none; stroke: var(--accent); stroke-width: calc(var(--map-line-w) * 1.5px * var(--u)); stroke-dasharray: calc(6px * var(--u));
    stroke-linecap: round; stroke-linejoin: round; pointer-events: none;
  }
  .token circle { fill: var(--map-token); stroke: var(--map-token-ink); stroke-width: calc(var(--map-line-w) * 1px * var(--u)); }
  .token.monster circle { fill: var(--map-monster); }
  .token.npc circle { fill: var(--map-npc); }
  .token.body circle { fill: var(--map-token-ink); opacity: 0.6; }
  .token.body path { stroke: var(--bad); stroke-width: calc(var(--map-line-w) * 2px * var(--u)); stroke-linecap: round; }
  .token.lit circle { stroke: var(--accent); stroke-width: calc(var(--map-line-w) * 3px * var(--u)); }
  .token-label { fill: var(--map-label); font-family: var(--font-ui); font-size: calc(11px * var(--u)); }
  .door-menu {
    position: absolute; z-index: 2; display: flex; flex-direction: column; gap: 4px; min-width: 160px;
    background: var(--panel); border: 1px solid var(--edge); border-radius: var(--radius-s); padding: 6px;
  }
  .door-menu button { text-align: left; }
  .door-menu p { margin: 0; color: var(--dim); }
  .route-note {
    position: absolute; z-index: 3; transform: translate(-50%, -100%); pointer-events: none; width: max-content; max-width: 260px; background: var(--panel); border: 1px solid var(--edge);
    border-radius: var(--radius-s); padding: 2px 8px; font-family: var(--font-ui); color: var(--ink);
  }
  .hover-name {
    position: absolute; pointer-events: none; background: var(--panel); border: 1px solid var(--edge); border-radius: var(--radius-s);
    padding: 2px 8px; font-family: var(--font-story); color: var(--ink);
  }
</style>
