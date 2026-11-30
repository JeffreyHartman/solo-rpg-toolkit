<!-- PROTOTYPE (#54). Four Referee-made maps on ?map=, with view toggles, structure checks, and field use. -->
<script lang="ts">
  import Stage from './Stage.svelte'
  import { check, place } from './layout'
  import type { RefereeMap } from './types'
  import cavern from './maps/cavern.json'
  import town from './maps/town.json'
  import ship from './maps/ship.json'
  import fen from './maps/fen.json'

  const MAPS = { cavern, town, ship, fen } as unknown as Record<string, RefereeMap>
  const keys = Object.keys(MAPS)
  const q = new URLSearchParams(location.search)
  let key = $state(keys.includes(q.get('map') ?? '') ? q.get('map')! : keys[0])
  let proposed = $state(q.get('proposed') !== '0')
  let player = $state(q.get('view') === 'player')
  let names = $state(q.get('names') !== '0')
  let panel = $state(q.get('panel') !== '0')

  let map = $derived(MAPS[key])
  let placed = $derived(place(map))
  let checks = $derived(check(map, placed, map.grid.size))

  // Player view: the party stands in the first area. Areas one open step away are explored, two steps away known.
  let fog = $derived.by(() => {
    if (!player) return null
    const f: Record<string, 'hidden' | 'known' | 'explored'> = Object.fromEntries(map.areas.map((a) => [a.id, 'hidden']))
    let ring = [map.areas[0].id]
    for (let d = 0; d <= 2 && ring.length; d++) {
      for (const id of ring) if (f[id] === 'hidden') f[id] = d <= 1 ? 'explored' : 'known'
      if (d === 2) break
      ring = map.connections
        .filter((c) => !c.door || c.door === 'open')
        .flatMap((c) => (ring.includes(c.a) ? [c.b] : ring.includes(c.b) ? [c.a] : []))
        .filter((id) => f[id] === 'hidden')
    }
    return f
  })

  let usage = $derived({
    areas: map.areas.length,
    'with shape': map.areas.filter((a) => a.shape?.length).length,
    'with terrain': map.areas.filter((a) => a.terrain).length,
    features: map.areas.reduce((n, a) => n + (a.features?.length ?? 0), 0),
    'labeled connections': map.connections.filter((c) => c.label).length + ' / ' + map.connections.length,
    doors: map.connections.filter((c) => c.door).length,
    links: map.links.length,
    'PROPOSED ground': map.ground ?? '-',
    'PROPOSED details': map.areas.reduce((n, a) => n + (a.details?.length ?? 0), 0),
    'PROPOSED feature kinds': map.areas.reduce((n, a) => n + (a.features?.filter((f) => f.kind).length ?? 0), 0),
  })

  function sync() {
    const u = new URL(location.href)
    u.searchParams.set('map', key)
    u.searchParams.set('proposed', proposed ? '1' : '0')
    u.searchParams.set('view', player ? 'player' : 'referee')
    history.replaceState(null, '', u)
  }
  function go(d: number) {
    key = keys[(keys.indexOf(key) + d + keys.length) % keys.length]
    sync()
  }
  function onkeydown(e: KeyboardEvent) {
    if ((e.target as HTMLElement).closest('input,textarea,[contenteditable]')) return
    if (e.key === 'ArrowLeft') go(-1)
    if (e.key === 'ArrowRight') go(1)
  }
</script>

<svelte:window {onkeydown} />

<div class="shell" class:nopanel={!panel}>
  <main>
    {#key key + String(proposed) + String(player)}
      <Stage {map} {placed} {proposed} {fog} {names} />
    {/key}
    <div class="title">{map.name} <span>{map.kind} · {map.size[0]}×{map.size[1]} {map.grid.units} · grid {map.grid.type}</span></div>
  </main>
  {#if panel}
    <aside>
      <h2>View</h2>
      <label><input type="checkbox" bind:checked={player} onchange={sync} /> Player fog (party in the first area)</label>
      <label><input type="checkbox" bind:checked={proposed} onchange={sync} /> Use PROPOSED fields (ground, details, feature kind)</label>
      <label><input type="checkbox" bind:checked={names} /> Names and labels</label>
      <h2>Fields used</h2>
      <table><tbody>
        {#each Object.entries(usage) as [k, v] (k)}<tr class:prop={k.startsWith('PROPOSED')}><td>{k}</td><td>{v}</td></tr>{/each}
      </tbody></table>
      <h2>Engine checks</h2>
      {#if checks.length === 0}<p class="ok">No problems.</p>{/if}
      <ul>
        {#each checks as c, i (i)}<li class={c.level}>{c.level}: {c.text}</li>{/each}
      </ul>
      <h2>Terrain tags</h2>
      <p class="tags">{[...new Set(map.areas.flatMap((a) => [a.terrain, ...(a.details ?? []).map((d) => d.terrain)]).filter(Boolean))].join(', ')}</p>
    </aside>
  {/if}
</div>

<nav class="switcher">
  <button onclick={() => go(-1)} aria-label="Previous map">←</button>
  <span>{keys.indexOf(key) + 1}/{keys.length} · {key}</span>
  <button onclick={() => go(1)} aria-label="Next map">→</button>
</nav>

<style>
  :global(body) { margin: 0; background: #070605; color: #e8dcc2; font-family: ui-sans-serif, system-ui, sans-serif; }
  .shell { display: grid; grid-template-columns: 1fr 320px; height: 100vh; }
  .shell.nopanel { grid-template-columns: 1fr; }
  main { position: relative; min-width: 0; }
  .title { position: absolute; top: 12px; left: 16px; font-family: Georgia, serif; font-size: 20px; color: #e8dcc2; }
  .title span { font-family: ui-sans-serif, system-ui, sans-serif; font-size: 12px; color: #9a8a6c; margin-left: 8px; }
  aside { background: #0e0b08; border-left: 1px solid #3a2f22; padding: 12px 16px; overflow: auto; font-size: 13px; }
  h2 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.08em; color: #c9a25e; margin: 16px 0 6px; }
  label { display: block; margin: 4px 0; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 2px 0; border-bottom: 1px solid #1e1811; }
  td:last-child { text-align: right; color: #c9a25e; }
  tr.prop td { color: #9fb7c4; }
  ul { padding-left: 16px; margin: 0; }
  li.error { color: #e07a64; }
  li.warn { color: #d8b56a; }
  .ok { color: #8fb07a; }
  .tags { color: #bfae8c; }
  .switcher { position: fixed; bottom: 16px; left: calc(50% - 160px); transform: translateX(-50%); display: flex; gap: 10px; align-items: center; background: #f4f1ea; color: #111; padding: 6px 12px; border-radius: 999px; box-shadow: 0 4px 16px #0008; font-size: 13px; z-index: 10; }
  .switcher button { border: 0; background: #111; color: #fff; border-radius: 999px; width: 26px; height: 26px; cursor: pointer; }
</style>
