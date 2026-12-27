<!-- The light status line, always in view, and the light editor that a click on it opens. Each change sends one `light` command.
     The editor is placed against the nearest positioned parent, the status bar. `known` is the ruleset's light sources, and
     `unit` the time unit that the line and the editor show the time left in, rounded up. On a `settlement`, no light is no darkness. -->
<script lang="ts">
  import type { LightSource, Member, StatusLine } from '@solo-rpg/shared/protocol'
  import { living } from './death.svelte'
  import { act, game } from './socket.svelte'

  let { sources, members, known, unit, settlement }: {
    sources: LightSource[]; members: Member[]; known: string[]; unit: StatusLine['light_unit']; settlement: boolean
  } = $props()

  let open = $state(false)
  let opener = $state<HTMLElement>()
  let typed = $state<string | null>(null)
  let newSource = $derived(typed ?? known[0] ?? '')
  let newBearer = $state('')
  let disabled = $derived(game.refereeBusy)
  let dark = $derived(!sources.length && !settlement)
  let line = $derived(sources.map(label).join(', ') || (dark ? 'darkness' : 'none'))
  let bearers = $derived(living(members))
  let bearer = $derived((bearers.find((m) => m.id === newBearer) ?? bearers[0])?.id ?? '')
  let plural = $derived(unit?.plural ?? 'seconds')

  function inUnit(seconds: number): number {
    return unit ? Math.ceil(seconds / unit.seconds) : seconds
  }

  function label(s: LightSource): string {
    const name = members.find((m) => m.id === s.bearer)?.name ?? 'nobody'
    return `${s.source} ${inUnit(s.remaining.value)}/${inUnit(s.remaining.max)} (${name})`
  }

  function light(e: SubmitEvent): void {
    e.preventDefault()
    if (newSource.trim() && bearer) act({ type: 'light', op: 'light', who: bearer, source: newSource.trim() })
  }

  function setBearer(s: LightSource, value: string): void {
    act({ type: 'light', op: 'set', id: s.id, cell: 'bearer', value })
  }

  function correct(s: LightSource, part: 'value' | 'max', value: number): void {
    act({ type: 'light', op: 'set', id: s.id, cell: 'remaining', part, value })
  }

  // Stopped here, so one Escape closes the editor and not also a character sheet, whose listener is on the window.
  function onkeydown(e: KeyboardEvent): void {
    if (!open || e.key !== 'Escape') return
    e.stopPropagation()
    open = false
    opener?.focus()
  }
</script>

<svelte:document {onkeydown} />

<span class="light">
  <button bind:this={opener} class="line" class:dark aria-expanded={open} onclick={() => (open = !open)}>
    light: {line}
  </button>
  {#if open}
    <div class="editor" role="dialog" aria-label="Light">
      {#each sources as s (s.id)}
        <div class="row" aria-label="Light source {s.source} {s.id}">
          <span class="name">{s.source}</span>
          <select aria-label="{s.source} bearer" value={s.bearer} {disabled}
            onchange={(e) => setBearer(s, e.currentTarget.value)}>
            {#each bearers as m (m.id)}<option value={m.id}>{m.name}</option>{/each}
          </select>
          <input type="number" aria-label="{s.source} {plural} left" min="0" max={inUnit(s.remaining.max)}
            value={inUnit(s.remaining.value)} {disabled} onchange={(e) => correct(s, 'value', Number(e.currentTarget.value))} />
          <span class="dim">of</span>
          <input type="number" aria-label="{s.source} burn time" min="1" value={inUnit(s.remaining.max)} {disabled}
            onchange={(e) => correct(s, 'max', Number(e.currentTarget.value))} />
          <span class="dim">{plural}</span>
          <button aria-label="Remove {s.source}" {disabled} onclick={() => act({ type: 'light', op: 'remove', id: s.id })}>
            Remove
          </button>
        </div>
      {:else}
        <p class="dim">No light source burns.</p>
      {/each}
      <form class="row" onsubmit={light}>
        <input aria-label="New light source" list="light-sources" value={newSource} {disabled}
          oninput={(e) => (typed = e.currentTarget.value)} />
        <datalist id="light-sources">{#each known as name (name)}<option value={name}></option>{/each}</datalist>
        <select aria-label="New light bearer" value={bearer} {disabled} onchange={(e) => (newBearer = e.currentTarget.value)}>
          {#each bearers as m (m.id)}<option value={m.id}>{m.name}</option>{/each}
        </select>
        <button type="submit" disabled={disabled || !bearers.length}>Light</button>
      </form>
    </div>
  {/if}
</span>

<style>
  .line { background: none; border: none; padding: 0; font: inherit; color: var(--dim); cursor: pointer; text-align: left; }
  .line:hover { text-decoration: underline; }
  .line.dark { color: var(--bad); }
  .editor {
    /* As wide as the status bar at most, so a narrow center column does not push it under the right dock. */
    position: absolute; top: calc(100% + 8px); left: 0; z-index: 3; width: min(480px, 100%); box-sizing: border-box;
    display: flex; flex-direction: column; gap: 6px; padding: 8px 12px;
    background: var(--panel-solid); border: 1px solid var(--edge); border-radius: var(--radius); box-shadow: var(--shadow);
  }
  .row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
  .name { flex: 1; }
  form input:not([type]) { flex: 1 1 6em; min-width: 0; }
  input[type='number'] { width: 3.5em; }
  p { margin: 0; }
</style>
