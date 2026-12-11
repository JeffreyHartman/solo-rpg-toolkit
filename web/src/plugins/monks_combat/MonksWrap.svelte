<!-- PROTOTYPE (#169). Monk's Combat Details around the combat panel: a turn bar, hidden foes, and its own buttons. -->
<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { Combat } from '@solo-rpg/shared/protocol'
  import { game } from '../../lib/socket.svelte'
  import { api } from './bound'

  let { props, original }: { props: Record<string, unknown>; original: Snippet<[Record<string, unknown>?]> } = $props()

  let combat = $derived(props.combat as Combat)
  let monks = $derived((game.state as Record<string, any> | null)?.monks_combat as { hidden_rows: string[]; turn: string | null } | undefined)
  let hidden = $derived(new Set(monks?.hidden_rows ?? []))
  let shown = $derived({ ...props, combat: { ...combat, rows: combat.rows.filter((r) => !hidden.has(r.id)) } })
  let foes = $derived(combat.rows.filter((r) => !r.out && !hidden.has(r.id)))
  let pick = $state('')
</script>

<div class="monks">
  <div class="turn" class:party={monks?.turn === 'party'}>
    {monks?.turn === 'party' ? "The party's turn" : monks?.turn === 'monsters' ? "The monsters' turn" : 'Waiting for initiative'}
  </div>
  {@render original(shown)}
  {#if hidden.size}
    <p class="dim">{hidden.size} {hidden.size === 1 ? 'foe stays' : 'foes stay'} hidden until the monsters' first turn.</p>
  {/if}
  <div class="tools">
    <button onclick={() => api?.open('party')}>Open the party sheet</button>
    {#if foes.length}
      <select bind:value={pick} aria-label="Foe to mark defeated">
        <option value="">Foe…</option>
        {#each foes as f (f.id)}<option value={f.id}>{f.name} {f.id}</option>{/each}
      </select>
      <button disabled={!pick} onclick={() => api?.act({ type: 'monks_combat.defeat', row: pick })}>Mark defeated</button>
    {/if}
  </div>
  <p class="by">Monk's Combat Details</p>
</div>

<style>
  .monks { display: flex; flex-direction: column; gap: 6px; }
  .turn { font-weight: 700; padding: 4px 8px; border-radius: var(--radius-s); background: color-mix(in srgb, var(--bad) 16%, transparent); color: var(--bad); }
  .turn.party { background: color-mix(in srgb, var(--good) 16%, transparent); color: var(--good); }
  .tools { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; font-size: 12px; }
  .tools button, .tools select { font-size: 12px; }
  p { margin: 0; font-size: 12px; }
  .by { color: var(--dim); font-size: 11px; text-align: right; }
</style>
