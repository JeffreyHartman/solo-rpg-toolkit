<!-- The browse dialog of the Books screen: walks the server's disk one folder at a time and picks a folder or some PDFs in it. -->
<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { browse, game } from './socket.svelte'

  let { title, onchoose, onclose }: { title: string; onchoose: (paths: string[]) => void; onclose: () => void } = $props()

  let typed = $state('')
  // Set while the player types a path, so a listing that arrives then does not replace the typed text.
  let typing = $state(false)
  let picked = $state<string[]>([])

  let listing = $derived(game.folder)
  let ready = $derived(listing && listing.error === undefined ? listing : null)

  onMount(() => {
    game.folder = null
    browse()
  })

  $effect(() => {
    if (!listing) return
    picked = []
    if (!untrack(() => typing)) typed = listing.path
  })

  function inside(folder: string, name: string): string {
    return folder.endsWith('/') ? folder + name : `${folder}/${name}`
  }

  function go(event: SubmitEvent): void {
    event.preventDefault()
    typing = false
    if (typed.trim()) browse(typed.trim())
  }
</script>

<div class="scrim" role="presentation" onclick={onclose}></div>
<div class="browse" role="dialog" aria-label="Choose books for {title}">
  <header>
    <h3>Choose books for {title}</h3>
    <button type="button" aria-label="Close the browse dialog" onclick={onclose}>✕</button>
  </header>
  <form class="path" onsubmit={go}>
    <input aria-label="Folder path" bind:value={typed} oninput={() => (typing = true)} spellcheck="false" placeholder="/media/drive/RPG" />
    <button>Go</button>
  </form>
  {#if listing?.error}
    <p class="err" role="alert">{listing.error}</p>
  {/if}
  {#if ready}
    <ul class="entries scroll" aria-label="Folder {ready.path}">
      {#if ready.parent}
        <li><button class="entry" onclick={() => browse(ready.parent ?? undefined)}><span class="icon">↑</span> Up</button></li>
      {/if}
      {#each ready.folders as name (name)}
        <li><button class="entry" onclick={() => browse(inside(ready.path, name))}><span class="icon">▸</span> {name}</button></li>
      {/each}
      {#each ready.pdfs as name (name)}
        <li>
          <label class="entry pdf">
            <input type="checkbox" value={inside(ready.path, name)} bind:group={picked} />
            {name}
          </label>
        </li>
      {/each}
      {#if !ready.folders.length && !ready.pdfs.length}<li class="dim">No folders or PDFs here.</li>{/if}
    </ul>
    {#if ready.truncated}<p class="dim note">This folder is large; only the first entries show. Type a path to go deeper.</p>{/if}
  {/if}
  <footer>
    <button onclick={onclose}>Cancel</button>
    {#if picked.length}
      <button class="primary" onclick={() => onchoose(picked)}>Choose {picked.length} PDF{picked.length === 1 ? '' : 's'}</button>
    {:else}
      <button class="primary" disabled={!ready} onclick={() => ready && onchoose([ready.path])}>Choose this folder</button>
    {/if}
  </footer>
</div>

<style>
  .scrim { position: fixed; inset: 0; z-index: 40; background: color-mix(in srgb, var(--page) 60%, transparent); }
  .browse {
    position: fixed; top: 48px; left: 50%; transform: translateX(-50%); z-index: 41;
    width: min(560px, calc(100vw - 32px)); max-height: calc(100vh - 96px);
    display: flex; flex-direction: column; gap: 8px; padding: 0 14px 12px;
    background: var(--panel-solid); border: 1px solid var(--accent); border-radius: var(--radius); box-shadow: var(--shadow);
  }
  header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  h3 { margin: 10px 0 0; font-weight: normal; }
  .path { display: flex; gap: 6px; }
  .path input { flex: 1; min-width: 0; font-size: 0.9em; }
  .entries { list-style: none; margin: 0; padding: 0; border: 1px solid var(--edge); border-radius: var(--radius-s); flex: 1; }
  .entries li + li { border-top: 1px solid var(--edge); }
  .entry {
    display: flex; align-items: center; gap: 8px; width: 100%; text-align: left;
    background: none; border: 0; border-radius: 0; padding: 5px 10px; overflow-wrap: anywhere;
  }
  button.entry:hover { background: var(--raise); }
  .pdf input { margin: 0; width: auto; }
  .icon { color: var(--accent); width: 1em; flex: none; }
  .note { margin: 0; font-size: 0.9em; }
  footer { display: flex; justify-content: flex-end; gap: 8px; }
  footer button:disabled { opacity: 0.5; cursor: default; }
  .err { color: var(--bad); margin: 0; }
</style>
