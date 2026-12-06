<!-- The read-only markdown panel: a Back button and the title search of the records, then one page at a time, drawn by the view of its source. -->
<script lang="ts">
  import type { Page } from '@solo-rpg/shared/protocol'
  import RecordList from './RecordList.svelte'
  import RecordPage from './RecordPage.svelte'
  import RulePage from './RulePage.svelte'
  import { searchRecords } from './reader'
  import { game, pageBack } from './socket.svelte'

  let { page }: { page: Page | null } = $props()
  let query = $state('')

  function search(event: SubmitEvent) {
    event.preventDefault()
    searchRecords(query)
  }
</script>

<section class="reader scroll">
  <form class="bar" role="search" onsubmit={search}>
    <button type="button" disabled={!game.pageBack.length} onclick={pageBack}>Back</button>
    <input type="search" aria-label="Search records" placeholder="Search records" bind:value={query} />
  </form>
  {#if page?.source === 'rule'}
    <RulePage {page} />
  {:else if page?.source === 'record'}
    <RecordPage {page} />
  {:else if page?.source === 'matches' || page?.source === 'search'}
    <RecordList {page} />
  {:else}
    <p class="dim">Click a citation or a link in the chat, or search the records, to read it here.</p>
  {/if}
</section>

<style>
  .reader { height: 100%; }
  .bar { display: flex; gap: 6px; margin-bottom: 10px; }
  .bar input { flex: 1; min-width: 0; }
</style>
