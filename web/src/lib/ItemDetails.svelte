<!-- The kind of one item and the fields of that kind, shown under the item's row on a sheet. Each change sends one `set_field` command on the field `items`, with the item id as `row`. -->
<script lang="ts">
  import FieldEditor from './FieldEditor.svelte'
  import type { Item } from '@solo-rpg/shared/protocol'
  import { shownField } from './itemFields'
  import { act, game } from './socket.svelte'

  let { item, who }: { item: Item; who: string } = $props()

  let kinds = $derived(game.fields.item_kinds)
  let kind = $derived(kinds.find((k) => k.key === item.kind))

  function send(cell: string, value: unknown, part?: string): void {
    act({ type: 'set_field', who, field: 'items', row: item.id, cell, value, ...(part ? { part } : {}) })
  }
</script>

<div class="details" role="group" aria-label="{item.name} details">
  <span class="dim">Kind</span>
  <select aria-label="{item.name} Kind" value={item.kind} disabled={game.refereeBusy}
    onchange={(e) => send('kind', e.currentTarget.value)}>
    {#if !kind}<option value={item.kind} disabled>{item.kind}</option>{/if}
    {#each kinds as option (option.key)}<option value={option.key}>{option.label}</option>{/each}
  </select>
  {#each kind?.fields ?? [] as field (field.key)}
    {@const { label, turn } = shownField(field)}
    <span class="dim">{label}</span>
    <FieldEditor spec={field} value={turn(item.data[field.key])} {who} name="{item.name} {label}"
      onsend={(next, part) => send(field.key, turn(next), part)} />
  {/each}
</div>

<style>
  .details {
    display: grid; grid-template-columns: minmax(0, 8em) minmax(0, 1fr); gap: 4px 12px; align-items: center;
    padding: 4px 0 6px 12px; border-left: 2px solid var(--edge);
  }
  .details > :global(input[type='checkbox']) { justify-self: start; }
  select { width: 100%; box-sizing: border-box; }
</style>
