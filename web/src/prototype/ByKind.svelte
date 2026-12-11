<!-- PROTOTYPE (#131). Grouping 2 of the module panel: one tab for each kind of procedure across all modules, with every form of the kind open, and one tab for the tracks and lists. The tracks stay on show above the tabs. -->
<script lang="ts">
  import { PROCEDURE_KINDS, type ProcedureKind, type Track } from '@solo-rpg/shared/protocol'
  import MechanicsCard from '../lib/MechanicsCard.svelte'
  import ModuleList from './ModuleList.svelte'
  import ProcedureForm from './ProcedureForm.svelte'
  import QuickRow from './QuickRow.svelte'
  import TrackGauge from './TrackGauge.svelte'
  import { KIND_LABELS, dataOf, fieldsOf, lastCard, moduleOf } from './modules.svelte'
  import { game } from '../lib/socket.svelte'

  const STATE = 'state'
  let tab = $state<ProcedureKind | typeof STATE>('ask')
  let all = $derived(game.modules.flatMap((m) => m.procedures))
  let kinds = $derived(PROCEDURE_KINDS.filter((k) => all.some((p) => p.kind === k)))
  let here = $derived(all.filter((p) => p.kind === tab))
  let card = $derived(lastCard())
  let lists = $derived(game.modules.reduce((n, m) => n + fieldsOf(m.plugin).lists.length, 0))
</script>

<div class="tracks">
  {#each game.modules as module (module.plugin)}
    {#each fieldsOf(module.plugin).tracks as spec (spec.key)}
      <TrackGauge {spec} value={dataOf(module.plugin)[spec.key] as Track | undefined} plugin={module.plugin} />
    {/each}
  {/each}
</div>
<div class="tabs" role="tablist" aria-label="Kinds of procedure">
  {#each kinds as kind (kind)}
    <button type="button" role="tab" aria-selected={tab === kind} class:on={tab === kind} onclick={() => (tab = kind)}>
      {KIND_LABELS[kind]}
    </button>
  {/each}
  {#if lists}
    <button type="button" role="tab" aria-selected={tab === STATE} class:on={tab === STATE} onclick={() => (tab = STATE)}>
      Lists
    </button>
  {/if}
</div>
<div class="body" role="tabpanel">
  {#if tab === STATE}
    {#each game.modules as module (module.plugin)}
      {#each fieldsOf(module.plugin).lists as spec (spec.key)}
        <ModuleList {spec} rows={(dataOf(module.plugin)[spec.key] as Record<string, unknown>[] | undefined) ?? []} plugin={module.plugin} />
      {/each}
    {/each}
  {:else}
    {#each here as p (p.name)}
      <article class="procedure" data-procedure={p.name}>
        <header>
          <h4>{p.label}</h4>
          <span class="from dim">{moduleOf(p)?.label}</span>
        </header>
        <QuickRow procedures={[p]} named={false} />
        <ProcedureForm procedure={p} />
      </article>
    {/each}
  {/if}
</div>
{#if card && tab !== STATE}<div class="latest"><MechanicsCard {card} /></div>{/if}

<style>
  .tracks { display: flex; flex-direction: column; gap: 6px; }
  .tabs { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0; border-bottom: 1px solid var(--edge); margin-top: 10px; }
  .tabs button { border: none; border-bottom: 3px solid transparent; border-radius: 0; background: none; padding: 4px 6px; color: var(--dim); }
  .tabs button.on { color: var(--ink); font-weight: 600; border-bottom-color: var(--accent); }
  .body { display: flex; flex-direction: column; gap: 14px; padding-top: 12px; }
  .procedure { display: flex; flex-direction: column; gap: 8px; padding-bottom: 12px; border-bottom: 1px solid var(--edge); }
  header { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
  h4 { margin: 0; font: 600 17px var(--font-story); }
  .from { font-size: 12.5px; text-align: right; }
  /* The latest card stays on show at the bottom edge of the panel while the forms scroll. */
  .latest {
    position: sticky; bottom: -10px; margin: 0 -12px -10px; padding: 8px 12px 10px;
    background: var(--panel-solid); border-top: 1px solid var(--edge); box-shadow: 0 -10px 14px -10px rgb(0 0 0 / 0.55);
  }
</style>
