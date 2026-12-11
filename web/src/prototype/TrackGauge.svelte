<!-- PROTOTYPE (#131). One track of a module, drawn from its field spec: a notch for each value when the track is short, and a number when it is long. A click on a notch, or on − and +, sends one `set_module_field` command. -->
<script lang="ts">
  import type { FieldSpec, Track } from '@solo-rpg/shared/protocol'
  import { setModuleField } from './modules.svelte'
  import { game } from '../lib/socket.svelte'

  let { spec, value, plugin, big = false }: { spec: FieldSpec; value: Track | undefined; plugin: string; big?: boolean } = $props()

  const MAX_NOTCHES = 12
  let low = $derived(spec.min ?? 0)
  let track = $derived(value ?? { value: low, max: low })
  let notches = $derived(Array.from({ length: Math.max(0, track.max - low + 1) }, (_, i) => low + i))
  let locked = $derived(spec.edit === 'derived' || game.refereeBusy)

  function set(next: number): void {
    if (next < low || next > track.max || next === track.value) return
    setModuleField(plugin, spec.key, { part: 'value', value: next })
  }
</script>

<div class="track" class:big data-field={spec.key} role="group" aria-label="{spec.label}: {track.value} of {track.max}">
  <span class="label">{spec.label}</span>
  <span class="number" aria-hidden="true">{track.value}</span>
  {#if notches.length <= MAX_NOTCHES}
    <span class="notches" style="--count:{notches.length}">
      {#each notches as n (n)}
        <button type="button" class="notch" class:filled={n <= track.value} class:here={n === track.value}
          aria-label="Set {spec.label} to {n}" title="{spec.label} {n}" disabled={locked} onclick={() => set(n)}>
          {#if big}<span>{n}</span>{/if}
        </button>
      {/each}
    </span>
  {:else}
    <span class="dim">of {track.max}</span>
  {/if}
  {#if spec.edit !== 'derived'}
    <span class="steps">
      <button type="button" aria-label="Lower {spec.label}" disabled={locked || track.value <= low} onclick={() => set(track.value - 1)}>−</button>
      <button type="button" aria-label="Raise {spec.label}" disabled={locked || track.value >= track.max} onclick={() => set(track.value + 1)}>+</button>
    </span>
  {/if}
</div>

<style>
  .track { display: grid; grid-template-columns: auto auto minmax(0, 1fr) auto; align-items: center; gap: 8px; }
  .label { font-size: 13.5px; }
  .number { font: 700 20px/1 var(--font-story); color: var(--accent); min-width: 1ch; text-align: right; }
  .notches { display: grid; grid-template-columns: repeat(var(--count), minmax(0, 1fr)); gap: 2px; }
  .notch { height: 14px; padding: 0; border-radius: var(--radius-s); background: var(--raise); }
  .notch.filled { background: color-mix(in srgb, var(--accent) 45%, var(--raise)); border-color: color-mix(in srgb, var(--accent) 55%, var(--edge)); }
  .notch.here { background: var(--accent); border-color: var(--accent); }
  .notch:disabled { cursor: default; }
  .steps { display: flex; gap: 2px; }
  .steps button { padding: 0 8px; line-height: 20px; }
  .steps button:disabled { opacity: 0.4; cursor: default; }

  .big { grid-template-columns: minmax(0, 1fr) auto; row-gap: 6px; }
  .big .label { font: 600 15px var(--font-story); }
  .big .number { display: none; }
  .big .notches { grid-column: 1 / -1; grid-row: 2; gap: 3px; }
  .big .notch { height: 30px; font: 600 14px var(--font-story); color: var(--dim); }
  .big .notch.here { color: var(--accent-ink); font-size: 18px; }
  .big .steps { grid-column: 2; grid-row: 1; }
</style>
