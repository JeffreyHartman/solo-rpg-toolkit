<!-- PROTOTYPE (#49). Fake pack and market panels so the layout plans for phase 3 items. -->
<script lang="ts">
  import { action, inventory, shop } from './game.svelte'

  let { market = false }: { market?: boolean } = $props()
  let weight = $derived(inventory.reduce((n, i) => n + i.qty * i.wt, 0))
</script>

{#if market}
  <div class="pack">
    <p class="pack-note">Phase 3 placeholder. The shop opens in a town.</p>
    <ul class="pack-list">
      {#each shop as s (s.name)}
        <li><span>{s.name}</span><span class="pack-num">{s.price}</span><button onclick={() => action(`Bought: ${s.name} for ${s.price}`)}>Buy</button></li>
      {/each}
    </ul>
  </div>
{:else}
  <div class="pack">
    <ul class="pack-list">
      {#each inventory as it (it.name)}
        <li class:worn={it.worn}>
          <span>{it.name}{#if it.qty > 1}<span class="pack-qty"> ×{it.qty}</span>{/if}</span>
          <span class="pack-num">{it.qty * it.wt} lb</span>
          {#if it.qty > 1 || !it.worn}
            <button aria-label="Use one {it.name}" onclick={() => { it.qty = Math.max(0, it.qty - 1); action(`Pack: used 1 ${it.name}, ${it.qty} left`) }}>Use</button>
          {:else}<span></span>{/if}
        </li>
      {/each}
    </ul>
    <p class="pack-total">Carried: {weight} lb</p>
  </div>
{/if}
