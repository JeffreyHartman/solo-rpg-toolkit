<!-- The procedure menu: every procedure that the player can start; a pick opens its roll form. -->
<script lang="ts">
  import { openRoll, roll } from './roll.svelte'
  import { game } from './socket.svelte'
</script>

<div class="menu">
  <button aria-expanded={roll.menuOpen} disabled={game.refereeBusy || !game.procedures.length}
    onclick={() => (roll.menuOpen = !roll.menuOpen)}>Roll…</button>
  {#if roll.menuOpen}
    <ul role="menu" aria-label="Procedures">
      {#each game.procedures as p (p.name)}
        <li><button role="menuitem" onclick={() => openRoll(p.name)}>{p.label}</button></li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .menu { position: relative; }
  ul {
    position: absolute; bottom: calc(100% + 6px); left: 0; z-index: 5; margin: 0; padding: 4px; list-style: none;
    min-width: 200px; max-height: 50vh; overflow-y: auto;
    background: var(--panel-solid); border: 1px solid var(--edge); border-radius: var(--radius); box-shadow: var(--shadow);
  }
  li button { width: 100%; text-align: left; border: none; background: transparent; }
  li button:hover { background: var(--raise); }
</style>
