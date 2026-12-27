<!-- The "Give to..." button of one row: it opens the list of the other carriers, the party and each living member but `who`, and asks how many when `max` is above 1. A pick calls `ongive` with the carrier id and the count, or null for all of it. -->
<script lang="ts">
  import { living } from './death.svelte'
  import { game } from './socket.svelte'

  let { label, max, who, ongive }: { label: string; max: number; who: string; ongive: (to: string, count: number | null) => void } = $props()

  let open = $state(false)
  let count = $state(1)
  let button: HTMLButtonElement | undefined = $state()
  let menu: HTMLDivElement | undefined = $state()
  let place = $state('')

  let carriers = $derived([
    { id: 'party', name: 'The party' },
    ...living(game.state?.party.members ?? []).map((m) => ({ id: m.id, name: m.name })),
  ].filter((c) => c.id !== who))

  // The menu is a popover in the top layer, so the scroll box and the transform of the sheet do not clip it.
  function toggle(): void {
    if (!button || !menu) return
    if (open) return menu.hidePopover()
    count = max
    const at = button.getBoundingClientRect()
    const right = `right: ${window.innerWidth - at.right}px;`
    place = at.bottom > window.innerHeight * 0.6 ? `${right} bottom: ${window.innerHeight - at.top + 4}px;` : `${right} top: ${at.bottom + 4}px;`
    menu.showPopover()
  }

  function pick(to: string): void {
    const n = Math.min(max, Math.max(1, Math.trunc(count) || 1))
    ongive(to, n === max ? null : n)
    menu?.hidePopover()
  }
</script>

<button type="button" bind:this={button} title="Give {label} to…" aria-label="Give {label} to…" aria-expanded={open}
  disabled={game.refereeBusy || !carriers.length} onclick={toggle}>Give to…</button>
<!-- The sheet table moves the focus on Enter, which must not happen in this menu. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="menu" popover="auto" bind:this={menu} style={place} onkeydown={(e) => e.stopPropagation()}
  ontoggle={(e) => (open = (e as ToggleEvent).newState === 'open')}>
  {#if open}
    {#if max > 1}
      <label>How many <input type="number" min="1" {max} bind:value={count} aria-label="How many {label}" /> of {max}</label>
    {/if}
    <ul role="menu" aria-label="Give {label} to">
      {#each carriers as c (c.id)}
        <li><button type="button" role="menuitem" onclick={() => pick(c.id)}>{c.name}</button></li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .menu {
    position: fixed; inset: auto; margin: 0; padding: 4px; min-width: 160px; color: inherit;
    background: var(--panel-solid); border: 1px solid var(--edge); border-radius: var(--radius); box-shadow: var(--shadow);
  }
  label { display: flex; align-items: center; gap: 6px; padding: 4px; font-size: 0.9em; white-space: nowrap; }
  input { width: 4em; }
  ul { margin: 0; padding: 0; list-style: none; }
  li button { width: 100%; text-align: left; border: none; background: transparent; }
  li button:hover { background: var(--raise); }
</style>
