<!-- PROTOTYPE (#131). One list of a module, drawn from its field spec: one line for each entry, an editor that opens under the entry, a box that adds an entry, and the draw button when the spec names a procedure. Each change sends one `set_module_field` command. -->
<script lang="ts">
  import type { FieldSpec, Track } from '@solo-rpg/shared/protocol'
  import { run, setModuleField } from './modules.svelte'
  import { openRecord } from '../lib/reader'
  import { game } from '../lib/socket.svelte'

  let { spec, rows, plugin, only }: {
    spec: FieldSpec
    rows: Record<string, unknown>[]
    plugin: string
    /** Shows this one entry with its editor open, and no heading: for a search result. */
    only?: string
  } = $props()

  let subs = $derived(spec.fields ?? [])
  let rowKey = $derived(spec.row_key ?? 'name')
  let keySpec = $derived(subs.find((s) => s.key === rowKey))
  let trackSubs = $derived(subs.filter((s) => s.type === 'track'))
  let recordSub = $derived(subs.find((s) => s.type === 'record'))
  let editing = $state<string | null>(null)
  let draft = $state('')
  let busy = $derived(game.refereeBusy)
  let shown = $derived(only === undefined ? rows : rows.filter((r) => String(r[rowKey]) === only))

  const ENGINE_NOTES = new Set(['Home', 'State', 'Conventions', '_Campaign'])
  /** The records that an entry can link to, by folder: no index notes, no session notes and no engine notes. */
  let folders = $derived.by(() => {
    const out = new Map<string, string[]>()
    for (const path of game.records) {
      const cut = path.lastIndexOf('/')
      const folder = cut < 0 ? '' : path.slice(0, cut)
      const name = path.slice(cut + 1)
      if (name === '_index' || folder.startsWith('Sessions') || (folder === '' && ENGINE_NOTES.has(name))) continue
      out.set(folder, [...(out.get(folder) ?? []), path])
    }
    return [...out]
  })

  const base = (path: string): string => path.slice(path.lastIndexOf('/') + 1)

  /** A record with the name of the entry, when the entry has no link yet. */
  function suggestion(row: Record<string, unknown>): string | undefined {
    if (!recordSub || row[recordSub.key]) return undefined
    const name = String(row[rowKey]).toLowerCase()
    return folders.flatMap(([, paths]) => paths).find((p) => base(p).toLowerCase() === name)
  }

  function setCell(row: Record<string, unknown>, cell: string, value: unknown, part?: string): void {
    setModuleField(plugin, spec.key, { row: row[rowKey], cell, value, ...(part ? { part } : {}) })
  }

  function rename(row: Record<string, unknown>, next: string): void {
    const name = next.trim()
    if (!name || name === row[rowKey]) return
    setCell(row, rowKey, name)
    editing = name
  }

  function add(event: SubmitEvent): void {
    event.preventDefault()
    const name = draft.trim()
    if (!name) return
    setModuleField(plugin, spec.key, { op: 'add', value: { [rowKey]: name } })
    draft = ''
  }

  function remove(row: Record<string, unknown>): void {
    setModuleField(plugin, spec.key, { op: 'remove', row: row[rowKey] })
    editing = null
  }
</script>

<section class="list" data-field={spec.key} aria-label={spec.label}>
  {#if only === undefined}
    <header>
      <h4>{spec.label}</h4>
      <span class="dim count">{rows.length}</span>
      {#if spec.roll}
        <button type="button" class="draw" disabled={busy || rows.length === 0} onclick={() => run(spec.roll!.procedure)}>Draw</button>
      {/if}
    </header>
  {/if}
  <ul>
    {#each shown as row (String(row[rowKey]))}
      {@const key = String(row[rowKey])}
      {@const link = recordSub ? String(row[recordSub.key] ?? '') : ''}
      {@const open = editing === key || only !== undefined}
      <li class:open>
        <div class="entry" hidden={only !== undefined}>
          <button type="button" class="name" aria-expanded={open} title="Edit {key}" onclick={() => (editing = open ? null : key)}>{key}</button>
          {#each trackSubs as sub (sub.key)}
            {@const cell = row[sub.key] as Track | undefined}
            {#if cell}
              <span class="weight" title="{sub.label}: {cell.value} of {cell.max}" aria-label="{sub.label} {cell.value} of {cell.max}">
                {#each Array.from({ length: cell.max }, (_, i) => i + 1) as n (n)}<i class:filled={n <= cell.value}></i>{/each}
              </span>
            {/if}
          {/each}
          {#if link}
            <button type="button" class="record" title="Open the record {link}" aria-label="Open the record {link}" onclick={() => openRecord(link)}>record</button>
          {/if}
        </div>
        {#if open}
          <div class="editor">
            <label>
              <span class="dim">{keySpec?.label ?? 'Name'}</span>
              <input value={key} aria-label="{keySpec?.label ?? 'Name'} of {key}" disabled={busy}
                onchange={(e) => rename(row, e.currentTarget.value)} />
            </label>
            {#each trackSubs as sub (sub.key)}
              {@const cell = row[sub.key] as Track | undefined}
              {#if cell}
                <div class="cell">
                  <span class="dim">{sub.label}</span>
                  <span class="pick" role="radiogroup" aria-label="{sub.label} of {key}">
                    {#each Array.from({ length: cell.max - (sub.min ?? 0) + 1 }, (_, i) => (sub.min ?? 0) + i) as n (n)}
                      <button type="button" role="radio" aria-checked={n === cell.value} class:on={n === cell.value} disabled={busy}
                        onclick={() => setCell(row, sub.key, n, 'value')}>{n}</button>
                    {/each}
                  </span>
                </div>
              {/if}
            {/each}
            {#if recordSub}
              {@const offer = suggestion(row)}
              <label>
                <span class="dim">{recordSub.label}</span>
                <select aria-label="{recordSub.label} of {key}" value={link} disabled={busy}
                  onchange={(e) => setCell(row, recordSub!.key, e.currentTarget.value)}>
                  <option value="">No record</option>
                  {#each folders as [folder, paths] (folder)}
                    <optgroup label={folder || 'Vault'}>
                      {#each paths as path (path)}<option value={path}>{base(path)}</option>{/each}
                    </optgroup>
                  {/each}
                </select>
              </label>
              {#if offer}
                <button type="button" class="offer" disabled={busy} onclick={() => setCell(row, recordSub!.key, offer)}>
                  Link to the record {offer}
                </button>
              {/if}
            {/if}
            <div class="ends">
              <button type="button" class="remove" disabled={busy} onclick={() => remove(row)}>Remove</button>
              {#if only === undefined}<button type="button" onclick={() => (editing = null)}>Done</button>{/if}
            </div>
          </div>
        {/if}
      </li>
    {:else}
      {#if only === undefined}<li class="dim none">No entry yet.</li>{/if}
    {/each}
  </ul>
  {#if only === undefined && spec.edit !== 'derived'}
    <form class="add" onsubmit={add}>
      <input placeholder="Add to {spec.label.toLowerCase()}" aria-label="Add to {spec.label}" bind:value={draft} disabled={busy} />
      <button type="submit" disabled={busy || !draft.trim()}>Add</button>
    </form>
  {/if}
</section>

<style>
  .list { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
  header { display: flex; align-items: baseline; gap: 6px; }
  h4 { margin: 0; font: 600 15px var(--font-story); }
  .count { font-size: 12.5px; flex: 1; }
  .draw { font-size: 13px; padding: 1px 10px; }
  ul { list-style: none; margin: 0; padding: 0; }
  li { border-top: 1px solid var(--edge); }
  li.open { background: color-mix(in srgb, var(--accent) 7%, transparent); }
  .entry { display: flex; align-items: center; gap: 8px; min-height: 28px; }
  .entry[hidden] { display: none; }
  .name { flex: 1; min-width: 0; text-align: left; border: none; background: none; padding: 2px 0; }
  .name:hover { color: var(--accent); }
  .weight { display: flex; gap: 2px; }
  .weight i { width: 5px; height: 12px; border: 1px solid var(--edge); border-radius: 1px; }
  .weight i.filled { background: var(--accent); border-color: var(--accent); }
  .record { border: none; background: none; padding: 0; font-size: 12.5px; color: var(--accent); text-decoration: underline dotted; }
  .editor { display: flex; flex-direction: column; gap: 6px; padding: 4px 0 8px; }
  .editor label, .cell { display: grid; grid-template-columns: 4.5em minmax(0, 1fr); gap: 8px; align-items: center; font-size: 13.5px; }
  .editor input, .editor select { width: 100%; }
  .pick { display: flex; gap: 3px; }
  .pick button { padding: 0 10px; }
  .pick button.on { background: var(--accent-fill); border-color: var(--accent); font-weight: 600; }
  .offer { align-self: flex-start; margin-left: calc(4.5em + 8px); font-size: 13px; border-style: dashed; border-color: var(--accent); }
  .ends { display: flex; justify-content: space-between; }
  .remove { border-color: transparent; background: transparent; color: var(--bad); font-size: 13px; padding-left: 0; }
  .none { padding: 3px 0; font-size: 13.5px; }
  .add { display: flex; gap: 4px; }
  .add input { flex: 1; min-width: 0; }
  button:disabled { opacity: 0.5; cursor: default; }
</style>
