<!-- PROTOTYPE (#48). Three looks for the level B map on ?variant=A|B|C, with a state panel and perf checks. -->
<script lang="ts">
  import { onMount, tick } from 'svelte'
  import MapStage from './MapStage.svelte'
  import { load, partyToken, refereeClear, refereePlace, revealNext, viewedMap, visibleArea, world } from './engine.svelte'

  const VARIANTS = { A: 'Survey ink', B: 'Cyanotype', C: 'Lantern' } as const
  type V = keyof typeof VARIANTS
  const keys = Object.keys(VARIANTS) as V[]

  const asked = new URLSearchParams(location.search).get('variant') as V
  let variant = $state<V>(keys.includes(asked) ? asked : 'A')
  const THEME = { A: 'survey', B: 'cyanotype', C: 'lantern' } as const
  $effect(() => {
    document.documentElement.dataset.theme = THEME[variant]
  })
  let stage = $state<ReturnType<typeof MapStage>>()
  let refereeView = $state(false)
  let lightTest = $state(false)
  let showState = $state(true)
  let stats = $state({ visMs: 0 })
  let metrics = $state<Record<string, string>>({})
  let frames: number[] = []
  let live = $state({ avg: 0, worst: 0 })
  let placeArea = $state('')
  let show = $state({ names: true, key: false, hover: true, doorIcons: false })

  let map = $derived(world.ready ? viewedMap() : null)
  let here = $derived(map ? visibleArea(map) : undefined)
  let party = $derived(map ? partyToken(map) : undefined)
  let fogCounts = $derived(
    map ? Object.values(map.areas).reduce((n, a) => ({ ...n, [a.fog]: (n[a.fog] ?? 0) + 1 }), {} as Record<string, number>) : {},
  )
  let mapList = $derived(Object.values(world.maps).filter((m) => m.known))
  let keyList = $derived(map ? Object.values(map.areas).map((a, i) => ({ n: i + 1, a })).filter(({ a }) => a.fog !== 'hidden') : [])

  function go(d: number) {
    variant = keys[(keys.indexOf(variant) + d + keys.length) % keys.length]
    const u = new URL(location.href)
    u.searchParams.set('variant', variant)
    history.replaceState(null, '', u)
  }
  function onkeydown(e: KeyboardEvent) {
    const el = e.target as HTMLElement
    if (el.closest('input, textarea, select, [contenteditable]')) return
    if (e.key === 'ArrowLeft') go(-1)
    if (e.key === 'ArrowRight') go(1)
  }

  const nextFrame = () => new Promise<number>((r) => requestAnimationFrame(() => requestAnimationFrame(r)))

  async function timed(label: string, fn: () => void) {
    const t0 = performance.now()
    fn()
    await tick()
    await nextFrame()
    metrics[label] = `${(performance.now() - t0).toFixed(1)} ms`
  }

  async function bench() {
    if (!stage) return
    const start = stage.getView()
    const box = document.querySelector('.stage')!.getBoundingClientRect()
    const deltas: number[] = []
    let last = performance.now()
    const t0 = last
    const D = 4000
    await new Promise<void>((done) => {
      const step = (now: number) => {
        deltas.push(now - last)
        last = now
        const t = (now - t0) / D
        if (t >= 1) return done()
        const k = 0.25 * Math.pow(16, t < 0.5 ? t * 2 : 2 - t * 2)
        const cx = box.width / 2 + Math.sin(t * Math.PI * 4) * 300
        const cy = box.height / 2 + Math.cos(t * Math.PI * 3) * 200
        stage!.setView({ k, x: cx - (box.width / 2 - start.x) * (k / start.k), y: cy - (box.height / 2 - start.y) * (k / start.k) })
        requestAnimationFrame(step)
      }
      requestAnimationFrame(step)
    })
    stage.setView(start)
    const s = deltas.slice(1).sort((a, b) => a - b)
    const p95 = s[Math.floor(s.length * 0.95)]
    metrics['bench pan+zoom 0.25x-4x'] = `${s.length} frames, avg ${(s.reduce((a, b) => a + b, 0) / s.length).toFixed(1)} ms, p95 ${p95.toFixed(1)} ms, max ${s[s.length - 1].toFixed(1)} ms, over 20 ms: ${s.filter((d) => d > 20).length}`
  }

  onMount(() => {
    let raf = 0
    let last = performance.now()
    const loop = (now: number) => {
      frames.push(now - last)
      last = now
      if (frames.length > 90) frames.shift()
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    const iv = setInterval(() => {
      live = { avg: frames.reduce((a, b) => a + b, 0) / frames.length, worst: Math.max(...frames) }
    }, 500)
    ;(async () => {
      const t0 = performance.now()
      await load()
      const l2 = world.maps['level-2']
      const img = new Image()
      img.src = l2.background.kind === 'image' ? l2.background.src : ''
      await img.decode()
      await Promise.all(Object.values(l2.areas).map((a) => { const m = new Image(); m.src = a.mask!.src; return m.decode() }))
      metrics['load: json + 4000x3000 image + 50 masks decoded'] = `${(performance.now() - t0).toFixed(0)} ms`
      await nextFrame()
      ;(window as unknown as { __mapReady: boolean }).__mapReady = true
    })()
    return () => {
      cancelAnimationFrame(raf)
      clearInterval(iv)
    }
  })
</script>

<svelte:window {onkeydown} />

<main class="page p{variant}">
  {#if map}
    {#key map.id}
      <MapStage bind:this={stage} {map} variant={THEME[variant]} {refereeView} {lightTest} {show} bind:stats />
    {/key}

    <section class="maps" aria-label="Known maps">
      {#each mapList as m (m.id)}
        <button class:on={m.id === world.viewed} onclick={() => (world.viewed = m.id)}>
          {m.name}{#if m.id === world.active}<span class="here-dot" title="The party is here"></span>{/if}
        </button>
      {/each}
      {#if world.viewed !== world.active}
        <button class="back" onclick={() => (world.viewed = world.active)}>Back to the party</button>
      {/if}
      <fieldset class="display">
        <legend>Show</legend>
        <label><input type="checkbox" bind:checked={show.names} /> Names in rooms</label>
        <label><input type="checkbox" bind:checked={show.key} /> Numbered key</label>
        <label><input type="checkbox" bind:checked={show.hover} /> Name on hover</label>
        <label><input type="checkbox" bind:checked={show.doorIcons} /> Door icons</label>
        <label><input type="checkbox" bind:checked={map.grid.snap} /> Snap to grid (this map)</label>
      </fieldset>
      <div class="where">
        {#if here}{map.areas[here].name}{:else}Viewing only. The party is on {world.maps[world.active].name}.{/if}
      </div>
    </section>

    {#if show.key && keyList.length}
      <section class="legend" aria-label="Map key">
        <ol>
          {#each keyList as { n, a } (a.id)}
            <li class:dim={a.fog === 'known'} class:now={a.id === here} value={n}>{a.name}</li>
          {/each}
        </ol>
      </section>
    {/if}

    {#if world.toast}<div class="toast" role="status">{world.toast}</div>{/if}

    <aside class="state" class:closed={!showState}>
      <button class="fold" onclick={() => (showState = !showState)}>{showState ? 'Hide' : 'Prototype state'}</button>
      {#if showState}
        <dl>
          <dt>active map</dt><dd>{world.active}</dd>
          <dt>viewed map</dt><dd>{world.viewed}</dd>
          <dt>party token</dt><dd>{party ? `${party.area} @ ${party.x.toFixed(0)}, ${party.y.toFixed(0)} ft` : 'not on this map'}</dd>
          <dt>grid</dt><dd>{map.grid.type} {map.grid.size} {map.grid.units}, background {map.background.kind}</dd>
          <dt>fog</dt><dd>{Object.entries(fogCounts).map(([k, v]) => `${k} ${v}`).join(', ')}</dd>
          <dt>tokens</dt><dd>{map.tokens.map((t) => `${t.label}@${t.area}`).join(', ') || 'none'}</dd>
          <dt>frame</dt><dd>avg {live.avg.toFixed(1)} ms, worst {live.worst.toFixed(1)} ms</dd>
          {#if lightTest}<dt>visibility</dt><dd>{stats.visMs.toFixed(2)} ms per compute</dd>{/if}
          {#each Object.entries(metrics) as [k, v] (k)}<dt>{k}</dt><dd>{v}</dd>{/each}
        </dl>
        <div class="tools">
          <h3>Referee stand-ins</h3>
          <p class="hint">The real Referee does these. You see a monster only when the party is in its area.</p>
          <label><input type="checkbox" bind:checked={refereeView} /> See as the Referee (secret doors, unseen monsters)</label>
          <div class="row">
            <select bind:value={placeArea} aria-label="Area for the goblin">
              <option value="">Choose an area…</option>
              {#each Object.values(map.areas) as a (a.id)}<option value={a.id}>{a.name} ({a.id}, {a.fog})</option>{/each}
            </select>
            <button disabled={!placeArea} onclick={() => refereePlace(map!, placeArea, 'Goblin')}>Place a goblin</button>
            <button onclick={() => refereeClear(map!)}>Remove monsters</button>
          </div>
          {#if map.background.kind === 'image'}
            <h3>Speed checks</h3>
            <div class="row">
              <button onclick={() => timed('reveal 1 area', () => revealNext(map!, 1))}>Reveal 1</button>
              <button onclick={() => timed('reveal 10 areas', () => revealNext(map!, 10))}>Reveal 10</button>
              <label><input type="checkbox" bind:checked={lightTest} /> Phase 7 light test</label>
            </div>
          {/if}
          <div class="row"><button onclick={bench}>Bench pan and zoom (4 s)</button></div>
        </div>
        <ol class="events">{#each world.events.slice(0, 9) as e, i (i)}<li>{e}</li>{/each}</ol>
      {/if}
    </aside>
  {:else}
    <p class="loading">Loading the maps…</p>
  {/if}

  <div class="switcher" role="toolbar" aria-label="Prototype variant">
    <button onclick={() => go(-1)} aria-label="Previous variant">‹</button>
    <span>{variant} ({VARIANTS[variant]})</span>
    <button onclick={() => go(1)} aria-label="Next variant">›</button>
  </div>
</main>

<style>
  :global(html, body, #app) { margin: 0; height: 100%; overflow: hidden; }
  :global(body) { font: 15px/1.45 "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif; }
  .page { position: fixed; inset: 0; }
  .pA { --ui-bg: #f4f5f0f2; --ui-ink: #23262b; --ui-dim: #66707a; --ui-edge: #b7bfb7; --ui-on: #23262b; --ui-on-ink: #f4f5f0; }
  .pB { --ui-bg: #0d2c4bf0; --ui-ink: #eaf2f8; --ui-dim: #9fbad1; --ui-edge: #3d6a93; --ui-on: #ffd479; --ui-on-ink: #12385e; }
  .pC { --ui-bg: #17120ddd; --ui-ink: #e8dcc2; --ui-dim: #9a8b72; --ui-edge: #3a2f22; --ui-on: #c9a25e; --ui-on-ink: #17120d; }
  .pB { font-family: ui-sans-serif, system-ui, sans-serif; }

  .maps, .state, .legend, .toast {
    position: fixed; background: var(--ui-bg); color: var(--ui-ink); border: 1px solid var(--ui-edge); border-radius: 8px;
  }
  button, select { font: inherit; font-size: 13px; color: var(--ui-ink); background: transparent; border: 1px solid var(--ui-edge); border-radius: 5px; padding: 3px 9px; cursor: pointer; }
  button:disabled { opacity: 0.5; cursor: default; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--ui-on); outline-offset: 1px; }
  select option { color: #111; }

  .maps { top: 12px; left: 12px; padding: 8px; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; max-width: min(420px, calc(100vw - 24px)); }
  .maps button.on { background: var(--ui-on); color: var(--ui-on-ink); border-color: var(--ui-on); }
  .here-dot { display: inline-block; width: 7px; height: 7px; border-radius: 50%; background: currentColor; margin-left: 6px; vertical-align: 1px; }
  .where { width: 100%; font-size: 13px; color: var(--ui-dim); padding: 2px 2px 0; }

  .legend { top: 170px; left: 12px; padding: 6px 12px 6px 4px; font-size: 13px; max-height: 50vh; overflow-y: auto; }
  .legend ol { margin: 0; padding-left: 28px; }
  .legend li.dim { color: var(--ui-dim); }
  .legend li.now { color: var(--ui-on); font-weight: 600; }

  .toast { left: 50%; top: 18px; transform: translateX(-50%); padding: 6px 14px; font-size: 14px; }

  .state { right: 12px; top: 12px; width: min(380px, calc(100vw - 24px)); max-height: calc(100vh - 90px); overflow-y: auto; padding: 8px 12px; font-size: 12.5px; }
  .state.closed { width: auto; }
  .fold { float: right; }
  dl { display: grid; grid-template-columns: 9.5em 1fr; gap: 2px 10px; margin: 30px 0 8px; font-family: ui-monospace, monospace; font-size: 11.5px; }
  dt { color: var(--ui-dim); }
  dd { margin: 0; overflow-wrap: anywhere; }
  .tools { display: flex; flex-direction: column; gap: 6px; border-top: 1px solid var(--ui-edge); padding-top: 8px; }
  .row { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  .row select { max-width: 170px; }
  h3 { font-size: 13px; margin: 6px 0 0; }
  .hint { margin: 0; color: var(--ui-dim); font-size: 12px; }
  .display { width: 100%; border: none; border-top: 1px solid var(--ui-edge); margin: 4px 0 0; padding: 4px 2px 0; display: flex; flex-wrap: wrap; gap: 2px 12px; font-size: 13px; }
  .display legend { color: var(--ui-dim); padding: 0 4px 0 0; }
  .events { font-family: ui-monospace, monospace; font-size: 11px; color: var(--ui-dim); margin: 8px 0 0; padding-left: 18px; }

  .switcher {
    position: fixed; left: 50%; bottom: 14px; transform: translateX(-50%); display: flex; align-items: center; gap: 10px;
    background: #111; color: #fff; border-radius: 999px; padding: 6px 10px; box-shadow: 0 4px 18px #0008;
    font: 13px/1 ui-sans-serif, system-ui, sans-serif; z-index: 10;
  }
  .switcher button { color: #fff; border: none; font-size: 18px; padding: 0 8px; }
  .loading { padding: 24px; }
  @media (max-width: 700px) {
    .state { top: auto; bottom: 64px; max-height: 40vh; }
    .legend { display: none; }
  }
</style>
