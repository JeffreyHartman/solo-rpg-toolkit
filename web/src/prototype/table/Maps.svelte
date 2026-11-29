<!-- PROTOTYPE (#49). Known maps, "Back to the party", the map key, and the player display options. -->
<script lang="ts">
  import { visibleArea, world } from '../map/engine.svelte'
  import { ui } from './ui.svelte'

  let list = $derived(Object.values(world.maps).filter((m) => m.known))
  let map = $derived(world.maps[world.viewed])
  let here = $derived(map ? visibleArea(map) : undefined)
  let key = $derived(map ? Object.values(map.areas).map((a, i) => ({ n: i + 1, a })).filter(({ a }) => a.fog !== 'hidden') : [])
</script>

<div class="maps">
  <ul class="map-list">
    {#each list as m (m.id)}
      <li>
        <button class:on={m.id === world.viewed} aria-pressed={m.id === world.viewed} onclick={() => (world.viewed = m.id)}>
          {m.name}{#if m.id === world.active}<span class="party-here"> (party)</span>{/if}
        </button>
      </li>
    {/each}
  </ul>
  {#if world.viewed !== world.active}
    <button class="primary" onclick={() => (world.viewed = world.active)}>Back to the party</button>
  {/if}
  <fieldset class="display-opts">
    <legend>Show on the map</legend>
    <label><input type="checkbox" bind:checked={ui.show.names} /> Names in rooms</label>
    <label><input type="checkbox" bind:checked={ui.show.key} /> Numbered key</label>
    <label><input type="checkbox" bind:checked={ui.show.hover} /> Name on hover</label>
    <label><input type="checkbox" bind:checked={ui.show.doorIcons} /> Door icons</label>
    {#if map}<label><input type="checkbox" bind:checked={map.grid.snap} /> Snap to grid on {map.name}</label>{/if}
  </fieldset>
  {#if ui.show.key && key.length}
    <ol class="map-key">
      {#each key as { n, a } (a.id)}<li value={n} class:known={a.fog === 'known'} class:now={a.id === here}>{a.name}</li>{/each}
    </ol>
  {/if}
</div>
