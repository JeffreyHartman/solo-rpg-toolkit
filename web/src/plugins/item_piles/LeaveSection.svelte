<!-- PROTOTYPE (#169). "Leave here" for each item of a member, or of the party gear when `member` is null. -->
<script lang="ts">
  import type { EngineState } from '@solo-rpg/shared/protocol'
  import { api } from './bound'

  let { member, state }: { member: Record<string, unknown> | null; state: EngineState } = $props()
  type Row = { name: string; quantity: number }
  let rows = $derived(((member ? member.items : (state.party as Record<string, unknown>).gear) ?? []) as Row[])
  let who = $derived(member ? String(member.name) : 'party')
  let placed = $derived(!!state.active_map)
</script>

{#if rows.length && placed}
  <details class="leave">
    <summary>Leave in a pile here <span class="dim">(Item Piles)</span></summary>
    <div class="items">
      {#each rows as row (row.name)}
        <button onclick={() => api?.act({ type: 'item_piles.leave', who, item: row.name })}>{row.name}</button>
      {/each}
    </div>
  </details>
{/if}

<style>
  .leave { font-size: 12px; padding: 0 6px; }
  summary { cursor: pointer; color: var(--dim); }
  .items { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; }
  .items button { font-size: 12px; padding: 2px 6px; }
</style>
