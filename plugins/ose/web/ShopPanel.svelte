<!-- The shop dock panel: the buyer, the gp at hand, and the equipment list in three groups, each row with its damage, AC or AC bonus and a "Buy" button. It reads `state.ose.shop` and sends `ose.buy`. -->
<script lang="ts">
  import { living } from '../../../web/src/lib/death.svelte'
  import { act, game } from '../../../web/src/lib/socket.svelte'
  import { shownField } from '../../../web/src/lib/itemFields'
  import { shopOf, type ShopRow } from '../server/shop-view'

  /** The field of each kind that a row shows, and how. */
  const STATS: Record<string, { field: string; text: (value: unknown) => string }> = {
    weapon: { field: 'damage', text: (damage) => String(damage) },
    armour: { field: 'ac', text: (ac) => `AC ${String(ac)}` },
    shield: { field: 'bonus', text: (bonus) => `+${String(bonus)} AC` },
  }

  function statOf(row: ShopRow): string {
    const stat = STATS[row.kind]
    const field = stat && game.fields.item_kinds.find((k) => k.key === row.kind)?.fields.find((f) => f.key === stat.field)
    return field ? stat.text(shownField(field).turn(row.data?.[field.key])) : ''
  }

  const GROUPS = [
    { title: 'Weapons', kinds: ['weapon'] },
    { title: 'Armour and shields', kinds: ['armour', 'shield'] },
    { title: 'Gear', kinds: ['item'] },
  ]

  let rows = $derived(shopOf(game.state) ?? [])
  let buyers = $derived(living(game.state?.party.members ?? []))
  let chosen = $state('')
  let buyer = $derived(buyers.find((m) => m.id === chosen) ?? buyers[0])
  let own = $derived(buyer?.coins?.gp ?? 0)
  let shared = $derived(game.state?.party.coins?.gp ?? 0)
</script>

<div class="shop">
  <label>
    <span class="dim">Buyer</span>
    <select value={buyer?.id} onchange={(e) => (chosen = e.currentTarget.value)}>
      {#each buyers as member (member.id)}<option value={member.id}>{member.name}</option>{/each}
    </select>
  </label>
  <dl aria-label="Gold at hand">
    <div><dt class="dim">Buyer</dt><dd>{own} gp</dd></div>
    <div><dt class="dim">Party</dt><dd>{shared} gp</dd></div>
  </dl>
  {#each GROUPS as { title, kinds } (title)}
    <section>
      <h3>{title}</h3>
      <table aria-label={title}>
        <tbody>
          {#each rows.filter((r) => kinds.includes(r.kind)) as row (row.name)}
            <tr aria-label={row.name}>
              <td>{row.name}{#if row.count > 1}{' '}<span class="dim">×{row.count}</span>{/if}</td>
              <td class="stat dim">{statOf(row)}</td>
              <td class="price">{row.price} gp</td>
              <td>
                <button type="button" aria-label="Buy {row.name}" disabled={game.refereeBusy || !buyer || row.price > own + shared}
                  onclick={() => act({ type: 'ose.buy', item: row.name, quantity: 1, buyer: buyer!.id })}>Buy</button>
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </section>
  {/each}
</div>

<style>
  .shop { display: flex; flex-direction: column; gap: 10px; }
  label { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px; align-items: center; }
  dl { display: flex; gap: 16px; margin: 0; font-variant-numeric: tabular-nums; }
  dl div { display: flex; gap: 6px; }
  dd { margin: 0; }
  h3 { margin: 4px 0 6px; font: 600 1em var(--font-story); }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 2px 4px; vertical-align: middle; }
  tbody tr { border-top: 1px solid var(--edge); }
  td:not(:first-child) { width: 1%; white-space: nowrap; }
  .stat, .price { font-variant-numeric: tabular-nums; }
  .price { text-align: right; }
  button { padding: 0 8px; }
  button:disabled { opacity: 0.5; cursor: default; }
</style>
