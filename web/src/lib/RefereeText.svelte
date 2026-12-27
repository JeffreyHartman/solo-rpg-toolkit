<!-- Markdown text of the Referee, for the chat and the campaign screen. At the table, its wiki links open the rule or the record that they name. The campaign screen has no reader, so there they are plain text. -->
<script lang="ts">
  import { renderRecord } from './markdown'
  import { followLink } from './reader'
  import { game } from './socket.svelte'

  let { text }: { text: string } = $props()

  // While text streams in, the first dash of a list looks like the underline of a heading, so it waits for the text after it.
  const HALF_LIST = /\n[-=]+\s*$/
  let html = $derived(renderRecord(text.replace(HALF_LIST, ''), game.rules, game.records, game.atTable))
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="markdown" onclick={followLink}>{@html html}</div>

<style>
  .markdown { white-space: normal; overflow-wrap: break-word; }
  .markdown :global(:is(p, ul, ol, blockquote, table, pre)) { margin: 0 0 6px; }
  .markdown > :global(:last-child) { margin-bottom: 0; }
  .markdown :global(p) { white-space: pre-line; }
  .markdown :global(:is(ul, ol)) { padding-left: 1.4em; }
  .markdown :global(li > :is(p, ul, ol)) { margin: 0; }
  .markdown :global(:is(h1, h2, h3, h4, h5, h6)) { margin: 10px 0 2px; font: 600 13px var(--font-ui); }
  .markdown > :global(:first-child) { margin-top: 0; }
  .markdown :global(blockquote) { border-left: 2px solid var(--edge); padding-left: 8px; }
  .markdown :global(table) { display: block; overflow-x: auto; border-collapse: collapse; font-family: var(--font-ui); font-size: 13px; }
  .markdown :global(:is(th, td)) { border: 1px solid var(--edge); padding: 2px 6px; }
  .markdown :global(pre) { white-space: pre-wrap; background: var(--raise); padding: 6px; border-radius: var(--radius-s); }
  .markdown :global(a) { color: var(--accent); text-underline-offset: 3px; }
  .markdown :global(a[data-rule]) { text-decoration-style: dotted; }
</style>
