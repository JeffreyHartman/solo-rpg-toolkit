<!-- One rule in the markdown panel: its citation, then the section from the rules library, or the server's message with the folder for the book. -->
<script lang="ts">
  import { pagesLabel } from './ruleLinks'
  import { renderMarkdown } from './markdown'
  import type { RulePage } from '@solo-rpg/shared/protocol'
  import { openRule } from './reader'
  import { openBooks } from './socket.svelte'

  let { page }: { page: RulePage } = $props()
  let pages = $derived(pagesLabel(page.pages))
</script>

<article class="rule" data-rule={page.key} aria-label="Rule {page.section}">
  <header>
    <h2>{page.section}</h2>
    <p class="dim">{page.book}, {pages}</p>
  </header>
  {#if page.text !== null}
    <div class="markdown">{@html renderMarkdown(page.text)}</div>
  {:else}
    <p class="missing">
      {page.message}
      {#if page.folder}
        To read it here, <button class="link" onclick={openBooks}>import your books</button>, or put the book as markdown files in
        <code>{page.folder}</code>.
      {/if}
    </p>
  {/if}
  {#if page.uses.length}
    <p class="uses dim">Uses:
      {#each page.uses as used (used.rule)}
        <button class="link" data-rule={used.rule} onclick={() => openRule(used.rule)}>{used.section}</button>
      {/each}
    </p>
  {/if}
</article>

<style>
  header h2 { margin: 0; font-size: 17px; }
  header p { margin: 0 0 8px; font-size: 12.5px; }
  .missing { border: 1px dashed var(--edge); border-radius: var(--radius-s); padding: 8px; color: var(--dim); }
  .markdown { font-family: var(--font-story); line-height: 1.5; }
  .markdown :global(h1), .markdown :global(h2), .markdown :global(h3), .markdown :global(h4) { font-family: var(--font-ui); margin: 12px 0 4px; font-size: 15px; }
  /* A block table scrolls sideways inside the panel when it is wider than the panel. */
  .markdown :global(table) { display: block; max-width: 100%; overflow-x: auto; border-collapse: collapse; font-family: var(--font-ui); font-size: 13px; }
  .markdown :global(th), .markdown :global(td) { border: 1px solid var(--edge); padding: 2px 6px; }
  .markdown :global(th) { white-space: nowrap; }
  /* The header above already names the section that the text starts with. */
  .markdown > :global(:first-child:is(h1, h2, h3, h4, h5, h6)) { display: none; }
  .markdown :global(pre) { white-space: pre-wrap; background: var(--raise); padding: 6px; border-radius: var(--radius-s); }
  .uses { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: baseline; font-size: 13px; }
  .link { border: none; background: none; padding: 0; color: var(--accent); text-decoration: underline; cursor: pointer; }
</style>
