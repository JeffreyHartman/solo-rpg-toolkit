<!-- The read-only party card: the party coins and the count of the items that the party carries. A click opens the party sheet. -->
<script lang="ts">
  import type { FieldSpec, Item, Party } from '@solo-rpg/shared/protocol'
  import { openPartySheet } from './sheet.svelte'

  let { party, items, fields }: { party: Party; items: Item[]; fields: FieldSpec[] } = $props()

  let coinSpec = $derived(fields.find((f) => f.key === 'coins' && f.type === 'group'))
  let coins = $derived(
    (coinSpec?.parts ?? []).map((p) => ({ key: p.key, label: p.label, amount: party.coins?.[p.key] ?? 0 })),
  )
  let held = $derived(coins.filter((c) => c.amount !== 0))
  let count = $derived(items.reduce((sum, item) => sum + item.quantity, 0))
</script>

<button class="card" title="Open the party sheet" data-testid="party-card" onclick={openPartySheet}>
  <span class="name">Party gear</span>
  {#if coins.length}
    <span class="field wide">
      <span class="label dim">Coins</span>
      <span class="coins" data-testid="party-coins">
        {#each held as coin (coin.key)}<span title={coin.label}>{coin.amount} {coin.key}</span>{:else}<span class="dim">none</span>{/each}
      </span>
    </span>
  {/if}
  <span class="field">
    <span class="label dim">Items</span>
    <span data-testid="party-items">{count}</span>
  </span>
</button>

<style>
  .card {
    display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 12px; width: 100%;
    text-align: left; padding: 8px 10px; background: var(--raise);
  }
  .name { grid-column: 1 / -1; font: 600 var(--story-size) var(--font-story); }
  .field { display: flex; flex-direction: column; min-width: 0; }
  .field.wide { grid-column: 1 / -1; }
  .label { font-size: 0.8em; }
  .coins { display: flex; flex-wrap: wrap; gap: 0 10px; font-variant-numeric: tabular-nums; }
</style>
