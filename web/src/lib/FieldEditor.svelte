<!-- The edit control of one field on the character sheet, drawn by the type of its field spec. Each change sends one `set_field` command, or calls `onsend` when one is given. -->
<script lang="ts">
  import FieldValue from './FieldValue.svelte'
  import type { FieldSpec, Track } from '@solo-rpg/shared/protocol'
  import { act, game } from './socket.svelte'

  let {
    spec,
    value,
    who,
    onrename,
    name = spec.label,
    onsend,
  }: {
    spec: FieldSpec
    value: unknown
    who: string
    onrename?: (name: string) => void
    /** The accessible name of the control, when the label of the spec alone does not say which field it is. */
    name?: string
    onsend?: (value: unknown, part?: string) => void
  } = $props()

  let disabled = $derived(game.refereeBusy)
  let track = $derived(spec.type === 'track' ? (value as Track | undefined) : undefined)
  let group = $derived(spec.type === 'group' ? ((value as Record<string, unknown> | undefined) ?? {}) : {})

  function send(next: unknown, part?: string): void {
    if (onsend) return onsend(next, part)
    act({ type: 'set_field', who, field: spec.key, value: next, ...(part ? { part } : {}) })
    if (spec.key === 'name' && typeof next === 'string' && next.trim()) onrename?.(next.trim())
  }

  function text(e: Event): string {
    return (e.currentTarget as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).value
  }
</script>

{#if spec.edit === 'derived'}
  <span class="readonly" aria-readonly="true"><FieldValue {spec} {value} /></span>
{:else if spec.type === 'track'}
  {#if track}
    <span class="track">
      <FieldValue {spec} {value} />
      <input type="number" aria-label="{name} value" min={spec.min} max={spec.max_derived ? track.max : undefined} value={track.value} {disabled}
        onchange={(e) => send(Number(text(e)), 'value')} />
      <span class="dim">of</span>
      {#if spec.max_derived}
        <span aria-label="{name} maximum" aria-readonly="true">{track.max}</span>
      {:else}
        <input type="number" aria-label="{name} maximum" min={spec.min} value={track.max} {disabled}
          onchange={(e) => send(Number(text(e)), 'max')} />
      {/if}
    </span>
  {:else}
    <FieldValue {spec} {value} />
  {/if}
{:else if spec.type === 'group'}
  <span class="group" style="--parts:{spec.parts?.length ?? 1}">
    {#each spec.parts ?? [] as part (part.key)}
      <label class="part"><span class="dim">{part.label}</span>
        <input type="number" aria-label="{name} {part.label}" value={group[part.key] ?? ''} {disabled}
          onchange={(e) => send(Number(text(e)), part.key)} />
      </label>
    {/each}
  </span>
{:else if spec.type === 'boolean'}
  <input type="checkbox" aria-label={name} checked={Boolean(value)} {disabled}
    onchange={(e) => send((e.currentTarget as HTMLInputElement).checked)} />
{:else if spec.type === 'choice'}
  <select aria-label={name} value={value ?? ''} {disabled} onchange={(e) => send(text(e))}>
    {#if value === undefined || value === null}<option value="" disabled>not set</option>{/if}
    {#each spec.choices ?? [] as choice (choice)}<option>{choice}</option>{/each}
  </select>
{:else if spec.type === 'integer'}
  <input type="number" aria-label={name} value={value ?? ''} {disabled} onchange={(e) => send(Number(text(e)))} />
{:else if spec.type === 'text'}
  <textarea aria-label={name} rows="3" value={String(value ?? '')} {disabled} onchange={(e) => send(text(e))}></textarea>
{:else}
  <input aria-label={name} value={String(value ?? '')} {disabled} onchange={(e) => send(text(e))} />
{/if}

<style>
  input[type='number'] { width: 5em; }
  input:not([type]), textarea, select { width: 100%; box-sizing: border-box; }
  textarea { resize: vertical; }
  .track { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .track > :global(.track) { flex: 1; }
  .group { display: grid; grid-template-columns: repeat(var(--parts), minmax(0, 1fr)); gap: 2px 6px; }
  .part { display: flex; flex-direction: column; align-items: center; min-width: 0; }
  .part .dim { font-size: 0.8em; }
  .part input { width: 100%; box-sizing: border-box; text-align: center; }
  .readonly { opacity: 0.85; }
</style>
