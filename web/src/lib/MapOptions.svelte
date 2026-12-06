<!-- The display option checkboxes of the map, in the popover of the top bar. -->
<script lang="ts">
  import { mapOptions } from './mapOptions.svelte'
  import { mapSnap, snapsOn } from './mapSnap.svelte'
  import { activeMap } from './maps'
  import type { EngineState } from '@solo-rpg/shared/protocol'

  let { snapshot }: { snapshot: EngineState } = $props()

  let active = $derived(activeMap(snapshot))
  let activeId = $derived(snapshot.active_map)
</script>

<section class="map-options">
  <label><input type="checkbox" bind:checked={mapOptions.names} /> Area names</label>
  <label><input type="checkbox" bind:checked={mapOptions.key} /> Numbered key</label>
  <label><input type="checkbox" bind:checked={mapOptions.hover} /> Name on hover</label>
  <label><input type="checkbox" bind:checked={mapOptions.doorIcons} /> Door icons</label>
  {#if active && activeId && active.grid.type === 'square'}
    <label><input type="checkbox" checked={snapsOn(activeId, active)} onchange={(e) => (mapSnap[activeId] = e.currentTarget.checked)} /> Snap to grid</label>
  {/if}
</section>

<style>
  .map-options { display: flex; flex-direction: column; gap: 6px; }
  label { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
</style>
