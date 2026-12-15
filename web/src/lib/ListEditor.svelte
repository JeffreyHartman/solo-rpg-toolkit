<!-- A `list` field on the character sheet as a table: one row per entry, one column per sub-field, and a form row that adds an entry. Each change sends one `set_field` command. A row key that is no column, such as an item id, is never shown: the first column names the row. Each row of the engine's `items` list has a "Give to..." button, and opens to the kind of its item and the fields of that kind. -->
<script lang="ts">
  import FieldEditor from './FieldEditor.svelte'
  import FieldValue from './FieldValue.svelte'
  import GiveMenu from './GiveMenu.svelte'
  import ItemDetails from './ItemDetails.svelte'
  import type { FieldSpec, Item } from '@solo-rpg/shared/protocol'
  import { act, game } from './socket.svelte'

  let { spec, value, who, items = false }: {
    spec: FieldSpec
    value: unknown
    who: string
    /** The list is the engine's `items` list: each row has a "Give to..." button and opens to its kind. */
    items?: boolean
  } = $props()

  let subs = $derived(spec.fields ?? [])
  let rowKey = $derived(spec.row_key ?? '')
  let nameKey = $derived(subs.some((sub) => sub.key === rowKey) ? rowKey : (subs[0]?.key ?? rowKey))
  let rows = $derived(Array.isArray(value) ? (value as Record<string, unknown>[]) : [])
  let editable = $derived(spec.edit !== 'derived')
  let draft = $state<Record<string, unknown>>({})
  // An item row opens only when the ruleset gives a choice of kind or a field to fill.
  let opens = $derived(items && (game.fields.item_kinds.length > 1 || game.fields.item_kinds.some((k) => k.fields.length > 0)))
  /** The keys of the open item rows. */
  let open = $state<Record<string, boolean>>({})

  function empty(sub: FieldSpec): unknown {
    if (sub.type === 'track') return { value: sub.min ?? 0, max: sub.min ?? 0 }
    if (sub.type === 'integer') return sub.default ?? 0
    if (sub.type === 'boolean') return false
    if (sub.type === 'choice') return sub.choices?.[0] ?? ''
    return ''
  }

  function reset(): void {
    draft = Object.fromEntries(subs.map((sub) => [sub.key, empty(sub)]))
  }

  $effect.pre(() => {
    if (subs.some((sub) => !(sub.key in draft))) reset()
  })

  function setDraft(sub: FieldSpec, next: unknown, part?: string): void {
    draft[sub.key] = part ? { ...(draft[sub.key] as object), [part]: next } : next
  }

  function add(): void {
    act({ type: 'set_field', who, field: spec.key, op: 'add', value: { ...draft } })
    reset()
  }

  let table: HTMLTableElement | undefined = $state()
  /** The row count when the keyboard added a row, until the new row arrives. */
  let addedAt = $state<number | null>(null)

  function cells(tr: Element): HTMLElement[] {
    return [...tr.querySelectorAll<HTMLElement>('input, select')].filter((el) => !(el as HTMLInputElement).disabled)
  }

  function focusCell(el: HTMLElement | undefined): void {
    el?.focus()
    if (el instanceof HTMLInputElement) el.select()
  }

  function onEnter(e: KeyboardEvent): void {
    const target = e.target
    if (e.key !== 'Enter' || !(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return
    const tr = target.closest('tr')
    if (!tr || !table?.contains(tr)) return
    e.preventDefault()
    const row = cells(tr)
    const at = row.indexOf(target)
    if (at < row.length - 1) return focusCell(row[at + 1])
    if (!tr.classList.contains('new')) {
      const next = tr.nextElementSibling ?? table.querySelector('tfoot tr.new')
      return focusCell(cells(next ?? tr)[0])
    }
    // The browser fires the cell's change event after this keydown, and the draft takes the value from it.
    setTimeout(() => {
      if (game.refereeBusy) return
      const name = draft[nameKey]
      if (typeof name === 'string' ? name.trim() === '' : name === undefined) return
      addedAt = rows.length
      add()
      focusCell(cells(tr)[0])
    })
  }

  // The new-item row scrolls to the bottom edge, so the row added above it stays in view.
  $effect(() => {
    if (addedAt === null || rows.length <= addedAt) return
    addedAt = null
    table?.querySelector('tfoot tr.new')?.scrollIntoView({ block: 'nearest' })
  })

  function setCell(key: unknown, sub: FieldSpec, next: unknown, part?: string): void {
    act({ type: 'set_field', who, field: spec.key, row: key, cell: sub.key, value: next, ...(part ? { part } : {}) })
  }
</script>

<section class="list" data-field={spec.key} data-edit={spec.edit}>
  <h3>{spec.label}</h3>
  <div>
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
    <table bind:this={table} onkeydown={onEnter}>
      <thead>
        <tr>
          {#each subs as sub (sub.key)}<th class="dim">{sub.label}</th>{/each}
          {#if editable}<th></th>{/if}
        </tr>
      </thead>
      <tbody>
        {#each rows as row (String(row[rowKey]))}
          {@const key = row[rowKey]}
          {@const name = String(row[nameKey])}
          <tr aria-label={name}>
            {#each subs as sub (sub.key)}
              <td data-cell={sub.key}>
                {#if editable}
                  <FieldEditor spec={sub} value={row[sub.key]} {who} name="{name} {sub.label}"
                    onsend={(next, part) => setCell(key, sub, next, part)} />
                {:else}
                  <FieldValue spec={sub} value={row[sub.key]} />
                {/if}
              </td>
            {/each}
            {#if editable}
              <td>
                {#if opens}
                  <button type="button" title="{open[String(key)] ? 'Close' : 'Open'} {name}" aria-label="{open[String(key)] ? 'Close' : 'Open'} {name}"
                    aria-expanded={Boolean(open[String(key)])} onclick={() => (open[String(key)] = !open[String(key)])}>{open[String(key)] ? '▾' : '▸'}</button>
                {/if}
                {#if items}<GiveMenu label={name} max={Number(row.quantity)} {who}
                  ongive={(to, count) => act({ type: 'give', item: key, to, ...(count === null ? {} : { quantity: count }) })} />{/if}
                <button type="button" title="Remove {name}" aria-label="Remove {name}" disabled={game.refereeBusy}
                  onclick={() => act({ type: 'set_field', who, field: spec.key, op: 'remove', row: key })}>✕</button>
              </td>
            {/if}
          </tr>
          {#if opens && open[String(key)]}
            <tr class="details"><td colspan={subs.length + 1}><ItemDetails item={row as unknown as Item} {who} /></td></tr>
          {/if}
        {:else}
          <tr><td class="dim" colspan={subs.length + 1}>none</td></tr>
        {/each}
      </tbody>
      {#if editable}
        <tfoot>
          <tr class="new">
            {#each subs as sub (sub.key)}
              <td><FieldEditor spec={sub} value={draft[sub.key]} {who} name="New {spec.label} {sub.label}"
                onsend={(next, part) => setDraft(sub, next, part)} /></td>
            {/each}
            <td><button type="button" title="Add to {spec.label}" aria-label="Add to {spec.label}" disabled={game.refereeBusy} onclick={add}>+</button></td>
          </tr>
        </tfoot>
      {/if}
    </table>
  </div>
</section>

<style>
  h3 { margin: 4px 0 6px; font: 600 1em var(--font-story); }
  table { width: 100%; border-collapse: collapse; table-layout: auto; }
  th { text-align: left; font-weight: normal; font-size: 0.8em; padding: 0 4px 2px; }
  td { padding: 2px 4px; vertical-align: middle; }
  tbody tr { border-top: 1px solid var(--edge); }
  tbody tr.details { border-top: none; }
  tr.details td { width: auto; white-space: normal; }
  tfoot tr { border-top: 1px dashed var(--edge); }
  td:last-child { width: 1%; white-space: nowrap; }
  button { padding: 0 8px; }
</style>
