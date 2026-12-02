<!-- A `list` field on the character sheet as a table: one row per entry, one column per sub-field, and a form row that adds an entry. Each change sends one `set_field` command. -->
<script lang="ts">
  import FieldEditor from './FieldEditor.svelte'
  import FieldValue from './FieldValue.svelte'
  import type { FieldSpec } from './protocol'
  import { act, game } from './socket.svelte'

  let { spec, value, who }: { spec: FieldSpec; value: unknown; who: string } = $props()

  let subs = $derived(spec.fields ?? [])
  let rowKey = $derived(spec.row_key ?? '')
  let rows = $derived(Array.isArray(value) ? (value as Record<string, unknown>[]) : [])
  let editable = $derived(spec.edit !== 'derived')
  let draft = $state<Record<string, unknown>>({})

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

  function addOnEnter(e: KeyboardEvent): void {
    if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return
    // The browser fires the cell's change event after this keydown, and the draft takes the value from it.
    setTimeout(() => {
      if (!game.refereeBusy) add()
    })
  }

  function setCell(key: unknown, sub: FieldSpec, next: unknown, part?: string): void {
    act({ type: 'set_field', who, field: spec.key, row: key, cell: sub.key, value: next, ...(part ? { part } : {}) })
  }
</script>

<section class="list" data-field={spec.key} data-edit={spec.edit}>
  <h3>{spec.label}</h3>
  <div>
    <table>
      <thead>
        <tr>
          {#each subs as sub (sub.key)}<th class="dim">{sub.label}</th>{/each}
          {#if editable}<th></th>{/if}
        </tr>
      </thead>
      <tbody>
        {#each rows as row (String(row[rowKey]))}
          {@const key = row[rowKey]}
          <tr aria-label={String(key)}>
            {#each subs as sub (sub.key)}
              <td data-cell={sub.key}>
                {#if editable}
                  <FieldEditor spec={sub} value={row[sub.key]} {who} name="{key} {sub.label}"
                    onsend={(next, part) => setCell(key, sub, next, part)} />
                {:else}
                  <FieldValue spec={sub} value={row[sub.key]} />
                {/if}
              </td>
            {/each}
            {#if editable}
              <td><button type="button" title="Remove {key}" aria-label="Remove {key}" disabled={game.refereeBusy}
                onclick={() => act({ type: 'set_field', who, field: spec.key, op: 'remove', row: key })}>✕</button></td>
            {/if}
          </tr>
        {:else}
          <tr><td class="dim" colspan={subs.length + 1}>none</td></tr>
        {/each}
      </tbody>
      {#if editable}
        <tfoot>
          <tr class="new" onkeydown={addOnEnter}>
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
  tfoot tr { border-top: 1px dashed var(--edge); }
  td:last-child { width: 1%; white-space: nowrap; }
  button { padding: 0 8px; }
</style>
