<!-- The roll buttons of one field on the character sheet: one per part of a group, or one for the field. -->
<script lang="ts">
  import type { FieldRoll, FieldSpec } from '@solo-rpg/shared/protocol'
  import { openRoll } from './roll.svelte'
  import { game } from './socket.svelte'

  let { spec, roll, who }: { spec: FieldSpec; roll: FieldRoll; who: string } = $props()

  let procedure = $derived(game.procedures.find((p) => p.name === roll.procedure))

  function start(part?: string): void {
    const filled: Record<string, string> = {}
    if (roll.member) filled[roll.member] = who
    if (roll.part && part) filled[roll.part] = part
    openRoll(roll.procedure, filled)
  }
</script>

{#if procedure}
  {#if spec.type === 'group' && roll.part}
    <span class="rolls" class:stacked={spec.stacked} style="--parts:{spec.parts?.length ?? 1}">
      {#each spec.parts ?? [] as part (part.key)}
        <button aria-label="{procedure.label} {part.label}" title="{procedure.label}: {part.label}"
          disabled={game.refereeBusy} onclick={() => start(part.key)}>Roll</button>
      {/each}
    </span>
  {:else}
    <span class="rolls single">
      <button aria-label="{procedure.label} {spec.label}" title={procedure.label} disabled={game.refereeBusy}
        onclick={() => start()}>Roll {procedure.label}</button>
    </span>
  {/if}
{/if}

<style>
  .rolls { display: grid; grid-template-columns: repeat(var(--parts), minmax(0, 1fr)); gap: 2px 6px; }
  .rolls.stacked { grid-template-columns: auto; grid-auto-rows: 1fr; height: 100%; }
  .rolls.single { display: flex; }
  button { font-size: 12px; padding: 1px 4px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
