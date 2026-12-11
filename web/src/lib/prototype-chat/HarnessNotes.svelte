<!-- PROTOTYPE (#108). The tool calls of a Referee turn, folded into one line. -->
<script lang="ts">
  import type { ToolEntry } from './model'

  let { tools }: { tools: ToolEntry[] } = $props()
  let problem = $derived(tools.some((t) => t.outcome === 'denied' || t.outcome === 'failed'))
</script>

<details class="notes">
  <summary>Harness notes ({tools.length}){tools.some((t) => t.outcome === 'running') ? '…' : ''}{#if problem} <span class="bad">problem</span>{/if}</summary>
  {#each tools as tool, i (i)}
    <div class:bad={tool.outcome === 'denied' || tool.outcome === 'failed'} title={tool.error ?? ''}>
      {tool.label}{tool.outcome === 'running' ? '…' : ''}{tool.outcome === 'denied' ? ' (denied)' : ''}{tool.outcome === 'failed' ? ' (failed)' : ''}
    </div>
  {/each}
</details>

<style>
  .notes { font-size: 12.5px; color: var(--dim); }
  summary { cursor: pointer; }
  .bad { color: var(--bad); }
</style>
