<!-- PROTOTYPE (#169). Combat Notes around the combat panel: one note for the fight, kept in `state.combat_notes`. -->
<script lang="ts">
  import type { Snippet } from 'svelte'
  import { game } from '../../lib/socket.svelte'
  import { api } from './bound'

  let { original }: { props: Record<string, unknown>; original: Snippet<[Record<string, unknown>?]> } = $props()
  let saved = $derived(((game.state as Record<string, any> | null)?.combat_notes?.notes?.fight ?? '') as string)
  let draft = $state('')
</script>

<div class="notes">
  {@render original()}
  <form onsubmit={(e) => { e.preventDefault(); api?.act({ type: 'combat_notes.note', row: 'fight', text: draft }); draft = '' }}>
    <input bind:value={draft} placeholder={saved || 'A note on this fight'} aria-label="Note on this fight" />
    <button type="submit">Note</button>
  </form>
  {#if saved}<p>Note: {saved}</p>{/if}
  <p class="by">Combat Notes</p>
</div>

<style>
  .notes { display: flex; flex-direction: column; gap: 6px; border: 1px dashed var(--edge); border-radius: var(--radius-s); padding: 6px; }
  form { display: flex; gap: 6px; }
  input { flex: 1; min-width: 0; font-size: 12px; }
  p { margin: 0; font-size: 12px; }
  .by { color: var(--dim); font-size: 11px; text-align: right; }
</style>
