<!-- The status-line clock and the time editor that a click on it opens. Set time sends one `set_time` command with a count
     of one ruleset time unit. The editor is placed against the nearest positioned parent, the status bar. -->
<script lang="ts">
  import type { TimeUnit } from '@solo-rpg/shared/protocol'
  import { act, game } from './socket.svelte'

  let { clock, time, units }: { clock: string | null; time: number; units: TimeUnit[] } = $props()

  let open = $state(false)
  let count = $state(0)
  let unit = $state('')
  let disabled = $derived(game.refereeBusy)

  /** Fill the editor with the time in the longest unit that divides it, or else in the shortest unit. */
  function start(): void {
    const longest = [...units].sort((a, b) => b.seconds - a.seconds)
    const fit = longest.find((u) => time % u.seconds === 0) ?? longest[longest.length - 1]!
    unit = fit.key
    count = Math.floor(time / fit.seconds)
  }

  function toggle(): void {
    open = !open
    if (open) start()
  }

  function submit(e: SubmitEvent): void {
    e.preventDefault()
    if (Number.isInteger(count) && count >= 0) act({ type: 'set_time', amount: count, unit })
  }
</script>

{#if units.length}
  <span class="time">
    <button class="line" aria-expanded={open} onclick={toggle}>{clock ?? 'time'}</button>
    {#if open}
      <div class="editor" role="dialog" aria-label="Time">
        <form onsubmit={submit}>
          <input type="number" aria-label="Time count" min="0" step="1" bind:value={count} {disabled} />
          <select aria-label="Time unit" bind:value={unit} {disabled}>
            {#each units as u (u.key)}<option value={u.key}>{u.plural}</option>{/each}
          </select>
          <button type="submit" {disabled}>Set time</button>
        </form>
      </div>
    {/if}
  </span>
{:else if clock}
  <span class="dim">{clock}</span>
{/if}

<style>
  .line { background: none; border: none; padding: 0; font: inherit; color: var(--dim); cursor: pointer; }
  .line:hover { text-decoration: underline; }
  .editor {
    /* As wide as the status bar at most, so a narrow center column does not push it under the right dock. */
    position: absolute; top: calc(100% + 8px); left: 0; z-index: 3; max-width: 100%; box-sizing: border-box;
    padding: 8px 12px;
    background: var(--panel-solid); border: 1px solid var(--edge); border-radius: var(--radius); box-shadow: var(--shadow);
  }
  form { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  input[type='number'] { width: 5em; }
</style>
