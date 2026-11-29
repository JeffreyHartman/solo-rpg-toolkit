<!-- PROTOTYPE (#49). Three visual directions on ?direction=A|B|C, each with any of three themes on ?theme=. -->
<script lang="ts">
  import { onMount } from 'svelte'
  import MapStage from '../map/MapStage.svelte'
  import { load, onEvent, viewedMap, visibleArea, world } from '../map/engine.svelte'
  import Campaign from './Campaign.svelte'
  import Chat from './Chat.svelte'
  import Dock from './Dock.svelte'
  import Maps from './Maps.svelte'
  import Pack from './Pack.svelte'
  import Panel from './Panel.svelte'
  import Rules from './Rules.svelte'
  import Sheet from './Sheet.svelte'
  import { action, game, longTurn, reaction, startTable } from './game.svelte'
  import { apply, layout, type PanelId, type Preset } from './layout.svelte'
  import { ui } from './ui.svelte'

  const DIRECTIONS = { A: 'Two docks', B: 'Notebook', C: 'Rail', D: 'Notebook, one page a side' } as const
  const THEMES = { lantern: 'Lantern', survey: 'Survey ink', cyanotype: 'Cyanotype' } as const
  type D = keyof typeof DIRECTIONS
  type T = keyof typeof THEMES
  const DEFAULT_THEME: Record<D, T> = { A: 'lantern', B: 'survey', C: 'cyanotype', D: 'survey' }
  const keys = Object.keys(DIRECTIONS) as D[]

  function presets(d: D): Preset {
    const H = innerHeight
    if (d === 'A')
      return {
        mode: { left: 'stack', right: 'stack' },
        width: { left: 320, right: 440 },
        left: ['sheet', 'inventory', 'maps'],
        right: ['chat', 'rules'],
        collapsed: ['inventory', 'rules'],
        float: [{ id: 'shop', x: 330, y: H - 260, w: 300, h: 220 }],
      }
    if (d === 'D')
      return {
        mode: { left: 'single', right: 'single' },
        width: { left: 470, right: 390 },
        left: ['chat', 'maps'],
        right: ['sheet', 'inventory', 'rules', 'shop'],
        active: { left: 'chat', right: 'sheet' },
        float: [],
      }
    if (d === 'B')
      return {
        mode: { left: 'tabs', right: 'tabs' },
        width: { left: 470, right: 390 },
        left: ['chat', 'maps'],
        right: ['sheet', 'inventory', 'rules', 'shop'],
        collapsed: ['maps', 'inventory', 'shop'],
        float: [],
      }
    return {
      mode: { left: 'rail', right: 'rail' },
      width: { left: 370, right: 370 },
      left: [],
      right: ['sheet', 'inventory', 'rules', 'maps', 'shop'],
      active: { right: 'sheet' },
      float: [{ id: 'chat', x: 16, y: Math.round(H * 0.42), w: 480, h: Math.round(H * 0.58) - 16 }],
    }
  }

  const q = new URLSearchParams(location.search)
  let direction = $state<D>(keys.includes(q.get('direction') as D) ? (q.get('direction') as D) : 'A')
  let theme = $state<T>((q.get('theme') as T) in THEMES ? (q.get('theme') as T) : DEFAULT_THEME[direction])
  let screen = $state<'campaign' | 'table'>(q.get('screen') === 'table' ? 'table' : 'campaign')
  let showProto = $state(false)
  let toastMsg = $state('')
  let toastTimer: ReturnType<typeof setTimeout> | undefined

  apply(presets(direction))
  if (screen === 'table') startTable('resume')

  let map = $derived(world.ready ? viewedMap() : null)
  let here = $derived(map ? visibleArea(map) : undefined)
  let floats = $derived(Object.values(layout.panels).filter((p) => p.dock === 'float'))

  function sync() {
    const u = new URL(location.href)
    u.searchParams.set('direction', direction)
    u.searchParams.set('theme', theme)
    u.searchParams.set('screen', screen)
    history.replaceState(null, '', u)
  }
  function go(step: number) {
    direction = keys[(keys.indexOf(direction) + step + keys.length) % keys.length]
    theme = DEFAULT_THEME[direction]
    apply(presets(direction))
    sync()
  }
  function onkeydown(e: KeyboardEvent) {
    if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return
    if (e.key === 'ArrowLeft') go(-1)
    if (e.key === 'ArrowRight') go(1)
  }
  function start(kind: 'resume' | 'new' | 'norecap') {
    startTable(kind)
    screen = 'table'
    sync()
  }
  function toast(m: string) {
    toastMsg = m
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => (toastMsg = ''), 2800)
  }

  const areaName = (id: string) => world.maps[world.active]?.areas[id]?.name ?? id
  onEvent((e) => {
    if (e.startsWith('toast: ')) return toast(e.slice(7))
    const moved = e.match(/^direct action: party (.+)$/)
    if (moved) return action(`Party moved: ${moved[1].split(' > ').map(areaName).join(' > ')}`)
    const door = e.match(/^direct action: door \S+ (\w+)$/)
    if (door) return action(`Door ${door[1] === 'open' ? 'opened' : 'closed'}`)
    if (e.startsWith('direct action: link')) return action(`Took the stairs to ${world.maps[world.active].name}`)
    if (e.startsWith('wake: party entered')) {
      game.thinking = true
      const name = areaName(e.split('/').pop()!)
      setTimeout(() => {
        game.log.push({ id: Date.now(), kind: 'referee', text: `You come into ${name.toLowerCase()}. The lantern light finds the walls slowly.`, notes: [e] })
        game.thinking = false
      }, 700)
    }
  })

  // Puts the party in the guard room so the map agrees with the fake session 3 log.
  async function setup() {
    await load()
    const m = world.maps['level-1']
    for (const a of ['e1', 'c1', 'r1']) m.areas[a].fog = 'explored'
    for (const a of ['c2', 'c3', 'c5']) m.areas[a].fog = 'known'
    Object.assign(m.tokens[0], { area: 'r1', x: 125, y: 125 })
  }
  onMount(() => {
    setup()
  })

  $effect(() => {
    document.documentElement.dataset.theme = theme
  })
</script>

<svelte:window {onkeydown} />

{#snippet body(id: PanelId)}
  {#if id === 'chat'}<Chat />
  {:else if id === 'sheet'}<Sheet />
  {:else if id === 'rules'}<Rules />
  {:else if id === 'maps'}<Maps />
  {:else if id === 'inventory'}<Pack />
  {:else if id === 'shop'}<Pack market />
  {/if}
{/snippet}

<div class="app dir-{direction} theme-{theme}" class:dir-B={direction === 'D'}>
  {#if screen === 'campaign'}
    <Campaign onstart={start} />
  {:else}
    <div class="map-layer">
      {#if map}
        {#key map.id}
          <MapStage {map} variant={theme} show={ui.show} />
        {/key}
      {/if}
    </div>

    <header class="topbar">
      <button class="linkish" onclick={() => { screen = 'campaign'; sync() }}>{game.campaign}</button>
      <span class="topbar-session">Session {game.session}</span>
      {#if map}
        <span class="topbar-where">
          {#if here}{map.name}, {map.areas[here].name}{:else}Viewing {map.name}. <button class="linkish" onclick={() => (world.viewed = world.active)}>Back to the party</button>{/if}
        </span>
      {/if}
    </header>

    <Dock side="left" {body} />
    <Dock side="right" {body} />
    {#each floats as p (p.id)}
      <Panel panel={p}>{@render body(p.id)}</Panel>
    {/each}

    {#if layout.tabDrag}
      <div class="tab-ghost" style="left:{layout.tabDrag.x + 12}px;top:{layout.tabDrag.y + 8}px" class:flip={layout.tabDrag.x > innerWidth / 2}>
        {layout.panels[layout.tabDrag.id].title}: {layout.tabDrag.to ? `dock ${layout.tabDrag.to.side}` : 'float'}
      </div>
    {/if}
    {#if toastMsg}<div class="toast" role="status">{toastMsg}</div>{/if}
  {/if}
</div>

<div class="proto-bar" role="toolbar" aria-label="Prototype controls">
  <button onclick={() => go(-1)} aria-label="Previous direction">‹</button>
  <span class="proto-name">{direction} ({DIRECTIONS[direction]})</span>
  <button onclick={() => go(1)} aria-label="Next direction">›</button>
  <select bind:value={theme} onchange={sync} aria-label="Theme">
    {#each Object.entries(THEMES) as [k, v] (k)}<option value={k}>{v}</option>{/each}
  </select>
  <button onclick={() => (showProto = !showProto)} aria-expanded={showProto}>Test</button>
  {#if showProto}
    <div class="proto-pop">
      <label><input type="checkbox" bind:checked={game.sessionOpen} /> Session 3 still open</label>
      <button onclick={() => { screen = 'campaign'; sync() }}>Campaign screen</button>
      <button onclick={() => { if (screen !== 'table') start('resume'); longTurn() }}>Stream a long turn</button>
      <button onclick={() => { if (screen !== 'table') start('resume'); reaction() }}>Referee rolls reaction</button>
      <button onclick={() => apply(presets(direction))}>Reset layout</button>
      <div class="proto-state">
        <b>Layout</b>
        {#each Object.values(layout.panels) as p (p.id)}
          <div>{p.id}: {p.dock}{p.collapsed ? ', collapsed' : ''}{p.dock !== 'float' && layout.mode[p.dock] !== 'stack' && layout.active[p.dock] !== p.id ? ', tab closed' : ''}</div>
        {/each}
        <div>modes: left {layout.mode.left}, right {layout.mode.right}</div>
        <div>log entries: {game.log.length}</div>
      </div>
    </div>
  {/if}
</div>

