<!-- One Mythic Adventure List in the Mythic panel: its entries with their lines, Draw, and the add, edit and remove forms. An entry linked to a record opens it in the markdown panel. -->
<script lang="ts">
  import { openRecord } from '../../../web/src/lib/reader'
  import { recordMatches } from '../../../web/src/lib/ruleLinks'
  import { act, game } from '../../../web/src/lib/socket.svelte'
  import { MAX_ENTRY_LINES, MAX_LINES } from '../server/limits'
  import type { ListEntry } from '../server/list-entry'

  let { list, title, noun, draw, entries }: {
    list: 'threads' | 'characters'
    title: string
    noun: string
    draw: string
    entries: ListEntry[]
  } = $props()

  const LINES = Array.from({ length: MAX_ENTRY_LINES }, (_, i) => i + 1)

  let busy = $derived(game.refereeBusy)
  let used = $derived(entries.reduce((sum, e) => sum + e.lines, 0))
  let text = $state('')
  let lines = $state(1)
  let record = $state('')
  let editing = $state<string | null>(null)
  let draft = $state({ text: '', lines: 1, record: '' })

  function linked(entry: ListEntry): boolean {
    return entry.record !== null && recordMatches(entry.record, game.records).length > 0
  }

  function add(event: SubmitEvent): void {
    event.preventDefault()
    act({ type: 'mythic.add_entry', list, text: text.trim(), lines, record: record.trim() || null })
    text = ''
    lines = 1
    record = ''
  }

  function edit(entry: ListEntry): void {
    editing = entry.id
    draft = { text: entry.text, lines: entry.lines, record: entry.record ?? '' }
  }

  function save(event: SubmitEvent, entry: ListEntry): void {
    event.preventDefault()
    act({ type: 'mythic.edit_entry', list, id: entry.id, text: draft.text.trim(), lines: draft.lines, record: draft.record.trim() || null })
    editing = null
  }
</script>

<section class="list" aria-label={title}>
  <header>
    <h3>{title}</h3>
    <span class="dim count">{used}/{MAX_LINES} lines</span>
    <button type="button" disabled={busy || used === 0} onclick={() => act({ type: 'procedure', name: draw, inputs: {} })}>Draw</button>
  </header>
  <ol>
    {#each entries as entry (entry.id)}
      <li>
        {#if editing === entry.id}
          <form class="edit" aria-label="Edit {entry.text}" onsubmit={(e) => save(e, entry)}>
            <input aria-label="Text" bind:value={draft.text} />
            <select aria-label="Lines" bind:value={draft.lines}>
              {#each LINES as n (n)}<option value={n} disabled={used - entry.lines + n > MAX_LINES}>{n}</option>{/each}
            </select>
            <input aria-label="Record" list="mythic-records-{list}" bind:value={draft.record} placeholder="Record" />
            <button class="primary" type="submit" disabled={busy || !draft.text.trim()}>Save</button>
            <button type="button" onclick={() => (editing = null)}>Cancel</button>
          </form>
        {:else}
          {#if linked(entry)}
            <button type="button" class="text link" title="Open {entry.record}" onclick={() => openRecord(entry.record!)}>{entry.text}</button>
          {:else}
            <span class="text">{entry.text}</span>
          {/if}
          <span class="dim lines" title="{entry.lines} of the {MAX_LINES} lines">×{entry.lines}</span>
          <button type="button" aria-label="Edit {entry.text}" disabled={busy} onclick={() => edit(entry)}>Edit</button>
          <button type="button" aria-label="Remove {entry.text}" disabled={busy} onclick={() => act({ type: 'mythic.remove_entry', list, id: entry.id })}>×</button>
        {/if}
      </li>
    {:else}
      <li class="dim">No {noun}s yet.</li>
    {/each}
  </ol>
  <form class="add" aria-label="Add a {noun}" onsubmit={add}>
    <input aria-label="New {noun}" bind:value={text} placeholder="New {noun}" />
    <select aria-label="Lines" bind:value={lines}>
      {#each LINES as n (n)}<option value={n} disabled={used + n > MAX_LINES}>{n}</option>{/each}
    </select>
    <input aria-label="Record" list="mythic-records-{list}" bind:value={record} placeholder="Record" />
    <button type="submit" disabled={busy || !text.trim() || used + lines > MAX_LINES}>Add</button>
  </form>
  <datalist id="mythic-records-{list}">
    {#each game.records as path (path)}<option value={path}></option>{/each}
  </datalist>
</section>

<style>
  .list { display: flex; flex-direction: column; gap: 6px; }
  header { display: flex; align-items: baseline; gap: 8px; padding-bottom: 4px; border-bottom: 1px solid var(--edge); }
  h3 { margin: 0; flex: 1; font: 600 16px var(--font-story); }
  .count { font-variant-numeric: tabular-nums; font-size: 0.85em; }
  ol { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 3px; }
  li { display: flex; align-items: center; gap: 6px; }
  .text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .lines { font-variant-numeric: tabular-nums; }
  li button { padding: 1px 6px; }
  li button.link { padding: 0; font: inherit; color: var(--accent); background: none; border: none; text-align: left; cursor: pointer; text-decoration: underline dotted; }
  form { display: grid; grid-template-columns: 3.5em minmax(0, 1fr) auto; gap: 4px; flex: 1; }
  form.edit { grid-template-columns: 3.5em minmax(0, 1fr) auto auto; }
  form > input:first-child { grid-column: 1 / -1; }
  input, select { width: 100%; box-sizing: border-box; min-width: 0; }
</style>
