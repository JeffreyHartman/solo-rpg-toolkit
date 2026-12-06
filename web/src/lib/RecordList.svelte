<!-- A list of records to pick from: the records a bare name matches, or the results of a title search. -->
<script lang="ts">
  import type { RecordList } from '@solo-rpg/shared/protocol'
  import { openRecord } from './reader'
  import { pathTarget } from './ruleLinks'

  let { page }: { page: RecordList } = $props()
  let label = $derived(page.source === 'matches' ? `Records called ${page.key}` : `Records with ${page.key.trim()} in the title`)
</script>

<section class="records">
  {#if page.source === 'matches'}
    <p>Several records are called “{page.key}”. Pick one:</p>
  {:else if page.matches.length}
    <p>Records with “{page.key.trim()}” in the title:</p>
  {:else}
    <p class="dim">No record title holds “{page.key.trim()}”.</p>
  {/if}
  {#if page.matches.length}
    <ul aria-label={label}>
      {#each page.matches as match (match.path)}
        <li><button type="button" class="link" onclick={() => openRecord(pathTarget(match.path))}>{match.path}</button></li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  p { margin: 0 0 6px; }
  ul { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; }
  .link { border: none; background: none; padding: 0; color: var(--accent); text-decoration: underline; cursor: pointer; text-align: left; font: inherit; }
</style>
