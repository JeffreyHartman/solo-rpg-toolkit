<!-- The value of one field, drawn by the type of its field spec. The card and the character sheet both use it. -->
<script lang="ts">
  import { cellText } from './cells'
  import type { FieldSpec, Track } from '@solo-rpg/shared/protocol'

  let { spec, value }: { spec: FieldSpec; value: unknown } = $props()

  let track = $derived(spec.type === 'track' ? (value as Track) : null)
  let fill = $derived.by(() => {
    if (!track) return 0
    const low = spec.min ?? 0
    const span = track.max - low
    return span > 0 ? Math.max(0, Math.min(1, (track.value - low) / span)) : 0
  })
  let group = $derived(spec.type === 'group' ? (value as Record<string, unknown>) : null)
  let rows = $derived(spec.type === 'list' && Array.isArray(value) ? (value as Record<string, unknown>[]) : null)

  function rowText(row: Record<string, unknown>): string {
    const cells = (spec.fields ?? []).filter((f) => f.key !== spec.row_key && f.key in row)
    const key = String(row[spec.row_key ?? ''] ?? '')
    return cells.length ? `${key} (${cells.map((f) => `${f.label} ${cellText(f, row[f.key])}`).join(', ')})` : key
  }
</script>

{#if value === undefined || value === null}
  <span class="dim">not set</span>
{:else if track}
  <span class="track">
    <span
      class="bar"
      role="meter"
      aria-label={spec.label}
      aria-valuemin={spec.min}
      aria-valuemax={track.max}
      aria-valuenow={track.value}
    ><span class="fill" style="width:{fill * 100}%"></span></span>
    <span class="num">{track.value}/{track.max}</span>
  </span>
{:else if group}
  <span class="group" class:stacked={spec.stacked} style="--parts:{spec.parts?.length ?? 1}">
    {#each spec.parts ?? [] as part (part.key)}
      <span class="part"><span class="dim">{part.label}</span> <b>{group[part.key] ?? ''}</b></span>
    {/each}
  </span>
{:else if rows}
  <span class="text">{rows.map(rowText).join('; ') || 'none'}</span>
{:else if spec.type === 'boolean'}
  <span>{value ? 'Yes' : 'No'}</span>
{:else if spec.type === 'text'}
  <span class="text">{String(value)}</span>
{:else}
  <span>{String(value)}</span>
{/if}

<style>
  .track { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .bar { flex: 1; min-width: 24px; height: 6px; background: var(--raise); border: 1px solid var(--edge); border-radius: var(--radius-s); overflow: hidden; }
  .fill { display: block; height: 100%; background: var(--accent); }
  .num { font-variant-numeric: tabular-nums; white-space: nowrap; }
  /* Columns shrink to zero, so a narrow dock does not clip the row (finding of #49). */
  .group { display: grid; grid-template-columns: repeat(var(--parts), minmax(0, 1fr)); gap: 2px 6px; }
  .part { display: flex; flex-direction: column; align-items: center; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .part .dim { font-size: 0.8em; }
  .group.stacked { grid-template-columns: minmax(0, 1fr); grid-auto-rows: 1fr; height: 100%; }
  .stacked .part { flex-direction: row; justify-content: space-between; }
  .text { white-space: pre-wrap; }
</style>
