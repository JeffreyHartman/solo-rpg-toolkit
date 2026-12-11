<!-- PROTOTYPE (#169). The pile in the party's area, from `st.item_piles` (plugin data), with take buttons. -->
<script lang="ts">
  import { game } from '../../lib/socket.svelte'
  import { api } from './bound'

  type Row = { name: string; quantity: number }
  let st = $derived(game.state as Record<string, any> | null)
  let area = $derived.by(() => {
    const map = st?.maps?.[st?.active_map ?? '']
    return map?.tokens?.find((t: { id: string }) => t.id === 'party')?.area ?? null
  })
  let areaName = $derived(area ? (st?.maps?.[st.active_map]?.areas?.[area]?.name ?? area) : null)
  let pile = $derived((area ? st?.item_piles?.piles?.[area] : null) as Row[] | null)
  let elsewhere = $derived(Object.entries((st?.item_piles?.piles ?? {}) as Record<string, Row[]>).filter(([a]) => a !== area))
  let members = $derived((st?.party?.members ?? []) as { name: string }[])
  let to = $state('party')
  let leaked = $derived(st?.item_piles && 'hidden' in st.item_piles)
</script>

<section class="piles">
  <h3>{areaName ?? 'No map'}</h3>
  {#if pile?.length}
    <label class="to">Give to
      <select bind:value={to}>
        <option value="party">the party</option>
        {#each members as m (m.name)}<option value={m.name}>{m.name}</option>{/each}
      </select>
    </label>
    <ul>
      {#each pile as row (row.name)}
        <li>
          <span>{row.name}{row.quantity > 1 ? ` ×${row.quantity}` : ''}</span>
          <button onclick={() => api?.act({ type: 'item_piles.take', item: row.name, to })}>Take</button>
        </li>
      {/each}
    </ul>
    <button class="primary" onclick={() => api?.act({ type: 'item_piles.take_all', to })}>Take all</button>
  {:else}
    <p class="dim">No pile lies here. Use "Leave here" on a sheet to start one.</p>
  {/if}
  {#if elsewhere.length}
    <h4>Piles elsewhere</h4>
    <ul class="dim">
      {#each elsewhere as [a, rows] (a)}
        <li>{st?.maps?.[st.active_map]?.areas?.[a]?.name ?? a}: {rows.map((r) => r.name).join(', ')}</li>
      {/each}
    </ul>
  {/if}
  <h4>Tests of the API</h4>
  <div class="tests">
    <button onclick={() => api?.act({ type: 'item_piles.mark' })}>Mark the pile on the map</button>
    <span class="dim">Runs the Referee command token as the player.</span>
    <button onclick={() => api?.act({ type: 'item_piles.direct_write' })}>Try a direct write</button>
    <span class="dim">Writes the party gear without a command.</span>
  </div>
  <p class="dim small">Hidden piles in the browser: {leaked ? 'yes, the data leaked' : 'none, the server removed them'}.</p>
</section>

<style>
  .piles { display: flex; flex-direction: column; gap: 8px; }
  h3, h4 { margin: 0; }
  h4 { font-size: 13px; margin-top: 6px; }
  ul { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 4px; }
  li { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
  .to { display: flex; gap: 6px; align-items: center; font-size: 13px; }
  .tests { display: grid; grid-template-columns: auto 1fr; gap: 4px 8px; align-items: center; font-size: 12px; }
  p { margin: 0; }
  .small { font-size: 12px; }
</style>
