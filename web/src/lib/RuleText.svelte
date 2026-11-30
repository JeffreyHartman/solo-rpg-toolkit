<!-- Chat text with its wiki links: a known rule key is a citation link that opens the rule, a record link opens the record, and a link that nothing matches is plain text. -->
<script lang="ts">
  import { openRecord, openRule } from './reader'
  import type { Segment } from './ruleLinks'

  let { segments }: { segments: Segment[] } = $props()
</script>

{#each segments as segment, i (i)}{#if 'rule' in segment}<button
      class="rulelink" data-rule={segment.rule.rule} title="{segment.rule.book}, {segment.rule.section}"
      onclick={() => openRule(segment.rule.rule)}>{segment.rule.section}</button
    >{:else if 'record' in segment}<button
      class="rulelink recordlink" data-record={segment.record} onclick={() => openRecord(segment.record)}>{segment.label}</button
    >{:else}{segment.text}{/if}{/each}

<style>
  .rulelink {
    font: inherit; color: var(--accent); background: none; border: none; padding: 0; cursor: pointer;
    text-decoration: underline dotted; text-underline-offset: 3px;
  }
  .recordlink { text-decoration-style: solid; }
</style>
