<!-- PROTOTYPE (#131). Grouping 1 of the module panel: one section for each module, with its tracks, its one-click buttons, its procedures (a click opens the form under the row), its latest card and its lists. -->
<script lang="ts">
  import type { Track } from '@solo-rpg/shared/protocol'
  import MechanicsCard from '../lib/MechanicsCard.svelte'
  import ModuleList from './ModuleList.svelte'
  import ProcedureForm from './ProcedureForm.svelte'
  import QuickRow from './QuickRow.svelte'
  import TrackGauge from './TrackGauge.svelte'
  import { dataOf, fieldsOf, lastCard, run } from './modules.svelte'
  import { game } from '../lib/socket.svelte'

  // The first yes or no question of the campaign starts open, because the player asks one most often.
  let open = $state<string | null>(game.modules.flatMap((m) => m.procedures).find((p) => p.kind === 'ask')?.name ?? null)
</script>

{#each game.modules as module (module.plugin)}
  {@const fields = fieldsOf(module.plugin)}
  {@const data = dataOf(module.plugin)}
  {@const card = lastCard(module.plugin)}
  <section class="module" data-module={module.plugin} aria-label={module.label}>
    <header>
      <h3>{module.label}</h3>
      {#each fields.facts as fact (fact.key)}
        {#if data[fact.key] !== '' && data[fact.key] !== undefined}
          <span class="fact"><span class="dim">{fact.label}</span> {data[fact.key]}</span>
        {/if}
      {/each}
    </header>
    {#each fields.tracks as spec (spec.key)}
      <TrackGauge {spec} value={data[spec.key] as Track | undefined} plugin={module.plugin} />
    {/each}
    <QuickRow procedures={module.procedures} />
    {#if card}<div class="latest"><MechanicsCard {card} /></div>{/if}
    <ul class="procedures">
      {#each module.procedures as p (p.name)}
        {@const shown = open === p.name}
        <li class:shown>
          {#if p.inputs.length}
            <button type="button" class="row" aria-expanded={shown} onclick={() => (open = shown ? null : p.name)}>
              <span class="label">{p.label}</span><span class="about dim">{p.about}</span>
            </button>
            {#if shown}<div class="form"><ProcedureForm procedure={p} focus /></div>{/if}
          {:else}
            <button type="button" class="row" disabled={game.refereeBusy} title="Rolls at once" onclick={() => run(p.name)}>
              <span class="label">{p.label}</span><span class="about dim">{p.about}</span>
            </button>
          {/if}
        </li>
      {/each}
    </ul>
    {#each fields.lists as spec (spec.key)}
      <ModuleList {spec} rows={(data[spec.key] as Record<string, unknown>[] | undefined) ?? []} plugin={module.plugin} />
    {/each}
  </section>
{/each}

<style>
  .module { display: flex; flex-direction: column; gap: 10px; padding-bottom: 14px; }
  .module + :global(.module) { border-top: 3px double var(--edge); padding-top: 12px; }
  header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 12px; }
  h3 { margin: 0; font: 600 19px var(--font-story); flex: 1 0 100%; }
  .fact { font-size: 13.5px; }
  .procedures { list-style: none; margin: 0; padding: 0; }
  .procedures li { border-top: 1px solid var(--edge); }
  .procedures li.shown { border-left: 3px solid var(--accent); padding-left: 8px; background: color-mix(in srgb, var(--accent) 6%, transparent); }
  .row { display: flex; flex-direction: column; width: 100%; text-align: left; border: none; background: none; padding: 5px 0; }
  .row:hover .label { color: var(--accent); }
  .label { font-weight: 600; }
  .about { font-size: 12.5px; line-height: 1.3; }
  .form { padding: 2px 0 10px; }
  .row:disabled { opacity: 0.5; cursor: default; }
</style>
