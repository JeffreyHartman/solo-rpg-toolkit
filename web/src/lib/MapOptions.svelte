<!-- The display options of the map, and the numbered key when it is on. -->
<script lang="ts">
  import { mapOptions } from './mapOptions.svelte'
  import { mapSnap, snapsOn } from './mapSnap.svelte'
  import { activeMap, keyedAreas } from './maps'
  import type { EngineState } from './protocol'

  let { snapshot }: { snapshot: EngineState } = $props()

  let keyed = $derived(keyedAreas(activeMap(snapshot)))
  let active = $derived(activeMap(snapshot))
  let activeId = $derived(snapshot.active_map)
</script>

<section class="map-options">
  <div class="toggles">
    <label><input type="checkbox" bind:checked={mapOptions.names} /> Area names</label>
    <label><input type="checkbox" bind:checked={mapOptions.key} /> Numbered key</label>
    <label><input type="checkbox" bind:checked={mapOptions.hover} /> Name on hover</label>
    <label><input type="checkbox" bind:checked={mapOptions.doorIcons} /> Door icons</label>
    {#if active && activeId && active.grid.type === 'square'}
      <label><input type="checkbox" checked={snapsOn(activeId, active)} onchange={(e) => (mapSnap[activeId] = e.currentTarget.checked)} /> Snap to grid</label>
    {/if}
  </div>
  {#if mapOptions.key}
    <ol class="map-key">
      {#each keyed as k (k.id)}<li value={k.n}>{k.area.name}</li>{/each}
    </ol>
  {/if}
</section>

<style>
  .toggles { display: flex; flex-wrap: wrap; gap: 4px 12px; }
  label { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
  .map-key { margin: 6px 0 0; padding-left: 24px; max-height: 30vh; overflow-y: auto; }
</style>
