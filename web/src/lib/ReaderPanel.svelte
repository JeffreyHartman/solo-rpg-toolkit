<!-- The read-only markdown panel: one page at a time, drawn by the view of its source. -->
<script lang="ts">
  import type { Page } from './protocol'
  import RulePage from './RulePage.svelte'

  let { page }: { page: Page | null } = $props()
</script>

<section class="reader scroll">
  {#if page?.source === 'rule'}
    <RulePage {page} />
  {:else}
    <p class="dim">Click the citation on a card, or a rule link in the chat, to read the rule here.</p>
  {/if}
</section>

<style>
  .reader { height: 100%; }
</style>
