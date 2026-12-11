<!-- PROTOTYPE (#131). Grouping 3 of the module panel: one search box over every procedure, one-click roll, meaning table, list entry and track of every module. A query that ends with "?" is a question: each oracle then shows its odds, and a click on a step asks it. -->
<script lang="ts">
  import type { FieldSpec, ModuleProcedure, Track } from '@solo-rpg/shared/protocol'
  import MechanicsCard from '../lib/MechanicsCard.svelte'
  import ModuleList from './ModuleList.svelte'
  import ProcedureForm from './ProcedureForm.svelte'
  import ScaleInput from './ScaleInput.svelte'
  import TrackGauge from './TrackGauge.svelte'
  import { dataOf, fieldsOf, filled, lastCard, quickRolls, run } from './modules.svelte'
  import { game } from '../lib/socket.svelte'

  type Item = { id: string; title: string; from: string } & (
    | { type: 'roll'; procedure: ModuleProcedure; inputs: Record<string, string | number> }
    | { type: 'form'; procedure: ModuleProcedure }
    | { type: 'entry'; spec: FieldSpec; plugin: string; name: string }
    | { type: 'track'; spec: FieldSpec; plugin: string }
  )

  const LIMIT = 30
  let query = $state('')
  let cursor = $state(0)
  let opened = $state<string | null>(null)
  let rolled = $state<string | null>(null)
  let card = $derived(lastCard())

  let items = $derived.by(() => {
    const quick: Item[] = []
    const forms: Item[] = []
    const choices: Item[] = []
    const entries: Item[] = []
    const tracks: Item[] = []
    for (const module of game.modules) {
      for (const p of module.procedures) {
        for (const q of quickRolls(p)) {
          const title = q.label === p.label ? p.label : `${p.label}: ${q.label}`
          quick.push({ type: 'roll', id: `q ${p.name} ${q.label}`, title, from: module.label, procedure: p, inputs: filled(p, q.inputs) })
        }
        if (p.inputs.length) forms.push({ type: 'form', id: `p ${p.name}`, title: p.label, from: module.label, procedure: p })
        else if (!quickRolls(p).length) forms.push({ type: 'roll', id: `p ${p.name}`, title: p.label, from: module.label, procedure: p, inputs: {} })
        // A procedure whose one input is a long choice gives one result for each choice, for example "Meaning: Smell".
        const only = p.inputs.length === 1 && p.inputs[0].groups ? p.inputs[0] : undefined
        for (const choice of only?.choices ?? []) {
          const label = String(choice)
          if (quickRolls(p).some((q) => q.label === label)) continue
          choices.push({ type: 'roll', id: `c ${p.name} ${label}`, title: `${p.label}: ${label}`, from: module.label, procedure: p, inputs: { [only!.name]: label } })
        }
      }
      const fields = fieldsOf(module.plugin)
      for (const spec of fields.tracks) tracks.push({ type: 'track', id: `t ${module.plugin} ${spec.key}`, title: spec.label, from: module.label, spec, plugin: module.plugin })
      for (const spec of fields.lists) {
        for (const row of (dataOf(module.plugin)[spec.key] as Record<string, unknown>[] | undefined) ?? []) {
          const name = String(row[spec.row_key ?? 'name'])
          entries.push({ type: 'entry', id: `e ${module.plugin} ${spec.key} ${name}`, title: name, from: spec.label, spec, plugin: module.plugin, name })
        }
      }
    }
    return { quick, forms, choices, entries, tracks }
  })

  let question = $derived(query.trim().endsWith('?') ? query.trim() : '')
  let oracles = $derived(game.modules.flatMap((m) => m.procedures.filter((p) => p.kind === 'ask').map((p) => ({ p, from: m.label }))))

  let results = $derived.by(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return [...items.tracks, ...items.quick, ...items.forms]
    const all = [...items.quick, ...items.forms, ...items.choices, ...items.entries, ...items.tracks]
    return all.filter((item) => words.every((w) => `${item.title} ${item.from}`.toLowerCase().includes(w))).slice(0, LIMIT)
  })

  $effect(() => {
    query
    cursor = 0
  })

  function activate(item: Item | undefined): void {
    if (!item || item.type === 'track') return
    if (item.type === 'roll') {
      if (game.refereeBusy) return
      run(item.procedure.name, item.inputs)
      rolled = item.id
      setTimeout(() => rolled === item.id && (rolled = null), 900)
    } else {
      opened = opened === item.id ? null : item.id
    }
  }

  function ask(procedure: ModuleProcedure, odds: string): void {
    const scale = procedure.inputs.find((i) => i.display === 'scale')
    const text = procedure.inputs.find((i) => !i.choices && i.type !== 'integer')
    if (!scale || !text) return
    run(procedure.name, filled(procedure, { [scale.name]: odds, [text.name]: question }))
    query = ''
  }

  function key(e: KeyboardEvent): void {
    if (e.key === 'ArrowDown') cursor = Math.min(results.length - 1, cursor + 1)
    else if (e.key === 'ArrowUp') cursor = Math.max(0, cursor - 1)
    else if (e.key === 'Enter') activate(results[cursor])
    else if (e.key === 'Escape') query = ''
    else return
    e.preventDefault()
  }
</script>

<input
  class="search" type="search" bind:value={query} onkeydown={key}
  placeholder="Find a roll, or type a question?" aria-label="Search the modules"
/>
{#if question}
  <div class="asking" aria-label="Ask {question}">
    <p class="dim">Pick the odds to ask this question.</p>
    {#each oracles as { p, from } (p.name)}
      {@const scale = p.inputs.find((i) => i.display === 'scale')}
      {#if scale?.choices}
        <div class="oracle">
          <span class="title">{p.label}</span><span class="from dim">{from}</span>
          <ScaleInput choices={scale.choices.map(String)} value={String(scale.default ?? '')} label="{p.label} odds"
            disabled={game.refereeBusy} onpick={(odds) => ask(p, odds)} />
        </div>
      {/if}
    {/each}
  </div>
{:else}
  <ul class="results" aria-label="Results">
    {#each results as item, i (item.id)}
      <li class:at={i === cursor} class:open={opened === item.id}>
        {#if item.type === 'track'}
          <TrackGauge spec={item.spec} value={dataOf(item.plugin)[item.spec.key] as Track | undefined} plugin={item.plugin} />
        {:else}
          <button type="button" class="hit" aria-expanded={item.type === 'roll' ? undefined : opened === item.id}
            disabled={item.type === 'roll' && game.refereeBusy} onclick={() => { cursor = i; activate(item) }}>
            <span class="title">{item.title}</span>
            <span class="from dim">{item.from}</span>
            <span class="does" class:done={rolled === item.id}>
              {item.type === 'roll' ? (rolled === item.id ? 'rolled' : 'roll') : item.type === 'form' ? 'form' : 'edit'}
            </span>
          </button>
          {#if opened === item.id && item.type === 'form'}
            <div class="under"><ProcedureForm procedure={item.procedure} focus /></div>
          {:else if opened === item.id && item.type === 'entry'}
            <div class="under">
              <ModuleList spec={item.spec} plugin={item.plugin} only={item.name}
                rows={(dataOf(item.plugin)[item.spec.key] as Record<string, unknown>[] | undefined) ?? []} />
            </div>
          {/if}
        {/if}
      </li>
    {:else}
      <li class="dim none">Nothing has “{query.trim()}” in its name. End a question with “?” to ask an oracle.</li>
    {/each}
  </ul>
{/if}
{#if card}<div class="latest"><MechanicsCard {card} /></div>{/if}

<style>
  .search { width: 100%; font-size: 16px; padding: 7px 10px; border-color: var(--accent); }
  .results { list-style: none; margin: 8px 0 0; padding: 0; }
  .results li { border-top: 1px solid var(--edge); padding: 1px 6px; border-left: 3px solid transparent; }
  .results li.at { border-left-color: var(--accent); background: color-mix(in srgb, var(--accent) 7%, transparent); }
  .results li:has(:global(.track)) { padding: 6px; }
  .hit { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; column-gap: 8px; align-items: baseline; width: 100%; text-align: left; border: none; background: none; padding: 4px 0; }
  .title { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .from { font-size: 12.5px; white-space: nowrap; text-align: right; overflow: hidden; text-overflow: ellipsis; }
  .does { font-size: 12px; color: var(--dim); border: 1px solid var(--edge); border-radius: 999px; padding: 0 8px; }
  .hit:hover .does, li.at .does { border-color: var(--accent); color: var(--ink); }
  .does.done { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }
  .under { padding: 4px 0 10px; }
  .none { padding: 8px 6px; }
  .asking { display: flex; flex-direction: column; gap: 12px; margin-top: 10px; }
  .asking p { margin: 0; font-size: 13.5px; }
  .oracle { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 8px; align-items: baseline; }
  .oracle :global(.scale) { grid-column: 1 / -1; }
  .oracle .from { font-size: 12.5px; }
  /* The latest card stays on show at the bottom edge of the panel while the forms scroll. */
  .latest {
    position: sticky; bottom: -10px; margin: 12px -12px -10px; padding: 8px 12px 10px;
    background: var(--panel-solid); border-top: 1px solid var(--edge); box-shadow: 0 -10px 14px -10px rgb(0 0 0 / 0.55);
  }
  .hit:disabled { opacity: 0.5; cursor: default; }
</style>
