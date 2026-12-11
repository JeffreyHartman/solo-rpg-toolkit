<!-- PROTOTYPE (#131). The one-click buttons of some procedures: each runs its procedure at once with the inputs it fills. -->
<script lang="ts">
  import type { ModuleProcedure } from '@solo-rpg/shared/protocol'
  import { filled, quickRolls, run } from './modules.svelte'
  import { game } from '../lib/socket.svelte'

  let { procedures, named = true }: {
    procedures: ModuleProcedure[]
    /** Puts the procedure label before a button label that does not say which procedure it runs. */
    named?: boolean
  } = $props()

  let buttons = $derived(procedures.flatMap((p) => quickRolls(p).map((q) => ({ p, q }))))
</script>

{#if buttons.length}
  <div class="quick" role="group" aria-label="One-click rolls">
    {#each buttons as { p, q } (p.name + q.label)}
      <button type="button" disabled={game.refereeBusy} title="{p.label}: {q.label}. Rolls at once."
        onclick={() => run(p.name, filled(p, q.inputs))}>
        {#if named && q.label !== p.label}<span class="of dim">{p.label}</span>{/if}{q.label}
      </button>
    {/each}
  </div>
{/if}

<style>
  .quick { display: flex; flex-wrap: wrap; gap: 4px; }
  button { padding: 2px 9px; font-size: 13.5px; border-radius: 999px; }
  .of { font-size: 12px; margin-right: 5px; }
  button:disabled { opacity: 0.5; cursor: default; }
</style>
