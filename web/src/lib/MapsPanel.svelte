<!-- The maps that the player knows: each known map and each map that the party went to. A click shows one in the map view with no move of the party. -->
<script lang="ts">
  import { viewMap, viewedMapId } from './mapView.svelte'
  import type { EngineState } from '@solo-rpg/shared/protocol'

  let { state, onrecord }: { state: EngineState; onrecord?: (record: string) => void } = $props()

  let viewed = $derived(viewedMapId(state))
  let known = $derived(Object.entries(state.maps ?? {}).map(([id, map]) => ({ id, map })))
</script>

<ul>
  {#each known as { id, map } (id)}
    <li>
      <button
        type="button"
        class="map"
        data-map={id}
        aria-current={id === state.active_map ? 'true' : undefined}
        aria-pressed={id === viewed}
        onclick={() => viewMap(state, id)}
      >
        <span class="name">{map.name}</span>
        {#if id === state.active_map}<span class="tag dim">party here</span>{/if}
        {#if id === viewed}<span class="tag dim">viewing</span>{/if}
      </button>
      {#if onrecord && map.record}
        <button type="button" class="record" onclick={() => onrecord(map.record!)}>Record</button>
      {/if}
    </li>
  {:else}
    <li class="dim">No map yet.</li>
  {/each}
</ul>

<style>
  ul { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; }
  li { display: flex; gap: 6px; align-items: stretch; }
  .map { flex: 1; display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; text-align: left; }
  .map[aria-current='true'] { border-color: var(--accent); }
  .map[aria-pressed='true'] { background: var(--accent-soft, var(--panel-solid)); }
  .name { font-weight: bold; }
  .tag { font-size: 12px; }
</style>
