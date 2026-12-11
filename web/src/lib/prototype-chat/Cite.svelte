<!-- PROTOTYPE (#108). The rule a card cites, as a link that opens the rule in the markdown panel. -->
<script lang="ts">
  import type { Citation } from '@solo-rpg/shared/protocol'
  import { openRule } from '../reader'
  import { pagesLabel } from '../ruleLinks'

  let { cite, short = false }: { cite: Citation; short?: boolean } = $props()
  let pages = $derived(pagesLabel(cite.pages))
</script>

<button class="cite" data-rule={cite.rule} title="Read the rule: {cite.book}, {cite.section}" onclick={(event) => { event.stopPropagation(); openRule(cite.rule) }}>
  {short ? cite.section : `${cite.book}, ${cite.section}`}{cite.pages ? `, ${pages}` : ''}
</button>

<style>
  .cite { font: inherit; color: inherit; background: none; border: none; padding: 0; cursor: pointer; text-align: inherit; text-decoration: underline dotted; text-underline-offset: 2px; }
  .cite:hover { color: var(--accent); }
</style>
