<!-- One vault record in the markdown panel. Its wiki links open the record or the rule that they name. -->
<script lang="ts">
  import { renderRecord } from './markdown'
  import type { RecordPage } from '@solo-rpg/shared/protocol'
  import { openRecord, openRule } from './reader'
  import { game } from './socket.svelte'

  let { page }: { page: RecordPage } = $props()
  let html = $derived(renderRecord(page.text, game.rules, game.records))

  function follow(event: MouseEvent) {
    const link = (event.target as Element).closest('a[data-record], a[data-rule]')
    if (!(link instanceof HTMLElement)) return
    event.preventDefault()
    if (link.dataset.record !== undefined) openRecord(link.dataset.record)
    else if (link.dataset.rule !== undefined) openRule(link.dataset.rule)
  }
</script>

<article class="record" data-record={page.path} aria-label="Record {page.name}">
  <header>
    <h2>{page.name}</h2>
    <p class="dim">{page.path}</p>
  </header>
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="markdown" onclick={follow}>{@html html}</div>
</article>

<style>
  header h2 { margin: 0; font-size: 17px; }
  header p { margin: 0 0 8px; font-size: 12.5px; }
  .markdown { font-family: var(--font-story); line-height: 1.5; }
  .markdown :global(h1), .markdown :global(h2), .markdown :global(h3), .markdown :global(h4) { font-family: var(--font-ui); margin: 12px 0 4px; font-size: 15px; }
  /* A block table scrolls sideways inside the panel when it is wider than the panel. */
  .markdown :global(table) { display: block; max-width: 100%; overflow-x: auto; border-collapse: collapse; font-family: var(--font-ui); font-size: 13px; }
  .markdown :global(th), .markdown :global(td) { border: 1px solid var(--edge); padding: 2px 6px; }
  .markdown :global(th) { white-space: nowrap; }
  /* The header above already names the record that the text starts with. */
  .markdown > :global(h1:first-child) { display: none; }
  .markdown :global(pre) { white-space: pre-wrap; background: var(--raise); padding: 6px; border-radius: var(--radius-s); }
  .markdown :global(a) { color: var(--accent); }
</style>
