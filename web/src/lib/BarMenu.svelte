<!-- A button of the action bar that opens a menu called `name`; a pick closes the menu and runs the entry. -->
<script lang="ts">
  import { game } from './socket.svelte'

  let { label, name, entries }: { label: string; name: string; entries: { id: string; label: string; run: () => void }[] } = $props()

  const id = $props.id()
  let menu: HTMLUListElement | undefined = $state()

  function pick(run: () => void): void {
    menu?.hidePopover()
    run()
  }
</script>

<button popovertarget={id} disabled={game.refereeBusy || !entries.length}>{label}…</button>
<ul {id} popover="auto" role="menu" aria-label={name} bind:this={menu}>
  {#each entries as entry (entry.id)}
    <li><button role="menuitem" disabled={game.refereeBusy} onclick={() => pick(entry.run)}>{entry.label}</button></li>
  {/each}
</ul>

<style>
  /* The button that opens a popover is its anchor. */
  ul {
    position: fixed; inset: auto; position-area: top span-right; position-try-fallbacks: flip-inline; margin: 0 0 6px; padding: 4px;
    list-style: none; min-width: 200px; max-height: 50vh; overflow-y: auto;
    background: var(--panel-solid); border: 1px solid var(--edge); border-radius: var(--radius); box-shadow: var(--shadow);
  }
  li button { width: 100%; text-align: left; border: none; background: transparent; }
  li button:hover { background: var(--raise); }
</style>
