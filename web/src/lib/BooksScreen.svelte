<!-- The Books screen: one row for each book importer, with its status, its pick, the check of the pick, Import, and the last report. -->
<script lang="ts">
  import BrowseDialog from './BrowseDialog.svelte'
  import type { BookRow } from '@solo-rpg/shared/protocol'
  import { checkBooks, chooseBooks, closeBooks, game, importBooks } from './socket.svelte'

  let browsing = $state<BookRow | null>(null)

  function statusText(row: BookRow): string {
    const { have, total, date } = row.status
    if (have === 0) return 'not imported'
    if (have < total) return `${have} of ${total} books`
    return date ? `imported on ${date}` : 'imported'
  }

  function progressText(id: string): string {
    const step = game.books?.busy[id]
    const progress = game.bookProgress[id]
    const verb = step === 'import' ? 'imported' : 'checked'
    if (!progress || progress.total === 0) return step === 'import' ? 'Importing…' : 'Checking…'
    return `${verb} ${progress.done} of ${progress.total}`
  }

  function fileName(path: string): string {
    return path.split('/').at(-1) ?? path
  }

  function choose(paths: string[]): void {
    if (browsing) chooseBooks(browsing.id, paths)
    browsing = null
  }
</script>

{#if game.booksOpen}
  <main class="books" aria-label="Books">
    <header>
      <h1>Books</h1>
      <button class="linkish" onclick={closeBooks}>Back</button>
    </header>
    <p class="dim intro">
      Import the rule books you own from PDFs on the machine that runs the harness. The text stays on that machine.
    </p>
    {#if game.books}
      {#each game.books.importers as row (row.id)}
        {@const busy = game.books.busy[row.id]}
        {@const found = row.check?.found ?? []}
        <article class="book" aria-label={row.title}>
          <div class="head">
            <h2>{row.title}</h2>
            <span class="status" class:done={row.status.have === row.status.total}>{statusText(row)}</span>
          </div>
          {#if row.status.books?.length && row.status.have < row.status.total}
            <p class="have" aria-label="Imported books of {row.title}">You have: {row.status.books.join(', ')}</p>
          {/if}
          {#if row.pick}
            <p class="pick">
              <span class="dim">From</span>
              {#each row.pick as path (path)}<code>{path}</code>{/each}
            </p>
            {#each row.missing as path (path)}
              <p class="warn" role="alert">{path} is not there. Is the drive mounted?</p>
            {/each}
          {:else}
            <p class="dim pick">No folder chosen yet.</p>
          {/if}
          {#if busy}
            <p class="progress" aria-live="polite">{progressText(row.id)}</p>
          {:else if row.check}
            <div class="check" aria-label="Check of {row.title}">
              {#if found.length}
                <p>Found {found.length} book{found.length === 1 ? '' : 's'}:</p>
                <ul>{#each found as f (f.pdf)}<li>{f.book} <span class="dim">({fileName(f.pdf)})</span></li>{/each}</ul>
              {:else}
                <p>Found none of these books in the pick.</p>
              {/if}
              {#each row.check.refused as line, i (i)}<p class="warn">Refused: {line}</p>{/each}
              {#each row.check.skipped as line, i (i)}<p class="dim">Skipped: {line}</p>{/each}
              {#if row.check.unrecognised.length}
                <details>
                  <summary>{row.check.unrecognised.length} other PDF{row.check.unrecognised.length === 1 ? '' : 's'} not recognised</summary>
                  <ul class="dim">{#each row.check.unrecognised as path (path)}<li>{fileName(path)}</li>{/each}</ul>
                </details>
              {/if}
            </div>
          {/if}
          {#if row.error && !row.missing.length}<p class="err" role="alert">{row.error}</p>{/if}
          <div class="buttons">
            <button disabled={!!busy} onclick={() => (browsing = row)}>Choose…</button>
            {#if row.pick && !row.check && !busy}
              <button onclick={() => checkBooks(row.id)}>Check</button>
            {/if}
            <button class="primary" disabled={!!busy || !found.length} onclick={() => importBooks(row.id)}>
              {row.status.have > 0 ? 'Re-import' : 'Import'}
            </button>
          </div>
          {#if row.report}
            <div class="report" class:failed={!row.report.ok} aria-label="Last import of {row.title}">
              <p class="dim">Last import, {row.report.date}{row.report.ok ? '' : ', with problems'}:</p>
              <ul>{#each row.report.lines as line, i (i)}<li>{line}</li>{/each}</ul>
            </div>
          {/if}
        </article>
      {/each}
    {:else}
      <p class="dim">Loading…</p>
    {/if}
  </main>
  {#if browsing}
    <BrowseDialog title={browsing.title} onchoose={choose} onclose={() => (browsing = null)} />
  {/if}
{/if}

<style>
  .books {
    position: fixed; inset: 0; z-index: 30; overflow: auto; background: var(--page);
    display: flex; flex-direction: column; align-items: center; gap: 16px; padding: 32px 16px;
  }
  .books > * { width: min(720px, 100%); }
  header { display: flex; align-items: baseline; justify-content: space-between; }
  h1 { margin: 0; color: var(--accent); font-family: var(--font-story); font-weight: normal; }
  .intro { margin: 0; }
  .book {
    display: flex; flex-direction: column; gap: 6px; padding: 12px 16px;
    background: var(--panel); border: 1px solid var(--edge); border-radius: var(--radius);
  }
  .head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 8px; }
  h2 { margin: 0; font-size: 1.15em; font-weight: normal; font-family: var(--font-story); }
  .status { font-size: 0.9em; color: var(--dim); border: 1px solid var(--edge); border-radius: 999px; padding: 0 10px; }
  .status.done { color: var(--good); border-color: currentColor; }
  p { margin: 0; }
  .pick { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: baseline; overflow-wrap: anywhere; }
  code { font-size: 0.88em; }
  .progress { color: var(--accent); }
  .check ul, .report ul { margin: 2px 0 0; padding-left: 20px; }
  .check, .report { font-size: 0.95em; }
  .report { border-top: 1px solid var(--edge); padding-top: 6px; overflow-wrap: anywhere; }
  .report.failed { border-top-color: var(--bad); }
  details summary { cursor: pointer; color: var(--dim); }
  .buttons { display: flex; flex-wrap: wrap; gap: 8px; }
  .buttons button:disabled { opacity: 0.5; cursor: default; }
  .linkish { background: none; border: 0; padding: 0; color: var(--dim); text-decoration: underline; }
  .have { font-size: 0.95em; }
  .warn { color: var(--mixed); }
  .err { color: var(--bad); }
</style>
