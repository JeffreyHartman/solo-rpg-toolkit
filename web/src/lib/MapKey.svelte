<!-- The numbered key of the active map, shown while the Numbered key option is on. -->
<script lang="ts">
  import { mapOptions } from './mapOptions.svelte'
  import { activeMap, keyedAreas } from './maps'
  import type { EngineState } from '@solo-rpg/shared/protocol'

  let { snapshot }: { snapshot: EngineState } = $props()

  let keyed = $derived(keyedAreas(activeMap(snapshot)))
</script>

{#if mapOptions.key}
  <ol class="map-key">
    {#each keyed as k (k.id)}<li value={k.n}>{k.area.name}</li>{/each}
  </ol>
{/if}

<style>
  .map-key { margin: 0; padding: 8px 12px 8px 36px; max-height: 30vh; overflow-y: auto; background: var(--panel); border: 1px solid var(--edge); border-radius: var(--radius); }
</style>
