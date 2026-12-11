<!-- PROTOTYPE (#131), never merge. The module panel: every procedure, track and list of every module, drawn only from plugin data. Three groupings of the same data, switched live: by plugin, by kind, and as a search list. -->
<script lang="ts">
  import ByKind from './ByKind.svelte'
  import ByPlugin from './ByPlugin.svelte'
  import SearchList from './SearchList.svelte'
  import { proto, setVariant, type Grouping } from './modules.svelte'

  const GROUPINGS: { key: Grouping; label: string }[] = [
    { key: 'plugin', label: 'By plugin' },
    { key: 'kind', label: 'By kind' },
    { key: 'search', label: 'Search' },
  ]
</script>

<div class="modules" data-grouping={proto.grouping}>
  <div class="grouping" role="radiogroup" aria-label="Group the procedures">
    {#each GROUPINGS as g (g.key)}
      <button type="button" role="radio" aria-checked={proto.grouping === g.key} class:on={proto.grouping === g.key}
        onclick={() => setVariant(g.key)}>{g.label}</button>
    {/each}
  </div>
  {#if proto.grouping === 'plugin'}
    <ByPlugin />
  {:else if proto.grouping === 'kind'}
    <ByKind />
  {:else}
    <SearchList />
  {/if}
</div>

<style>
  .modules { display: flex; flex-direction: column; gap: 10px; }
  .grouping { display: grid; grid-template-columns: repeat(3, 1fr); border: 1px solid var(--edge); border-radius: var(--radius); overflow: hidden; }
  .grouping button { border: none; border-radius: 0; background: none; padding: 3px 0; font-size: 13.5px; color: var(--dim); }
  .grouping button + button { border-left: 1px solid var(--edge); }
  .grouping button.on { background: var(--accent-fill); color: var(--ink); font-weight: 600; }
</style>
