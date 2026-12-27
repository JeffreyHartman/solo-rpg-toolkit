<!-- A sheet as a window over the map: every field, drawn from its spec, with an edit control for each field that is not derived and the roll buttons its spec names, which a dead member does not get, and each list field as its own section below. It is the character sheet of one member, or the party sheet when `who` is `party`. -->
<script lang="ts">
  import FieldEditor from './FieldEditor.svelte'
  import GiveMenu from './GiveMenu.svelte'
  import ListEditor from './ListEditor.svelte'
  import RollButtons from './RollButtons.svelte'
  import type { FieldSpec, Member } from '@solo-rpg/shared/protocol'
  import { isDead } from './death.svelte'
  import { roll } from './roll.svelte'
  import { closeSheet } from './sheet.svelte'
  import { act, game } from './socket.svelte'

  let {
    member,
    fields,
    who = String(member.id),
    title = String(member.name),
  }: {
    /** The values of the fields under their keys. */
    member: Record<string, unknown>
    fields: FieldSpec[]
    /** The `who` of each `set_field` command: a member id, or `party`. */
    who?: string
    title?: string
  } = $props()

  let single = $derived(fields.filter((f) => f.type !== 'list' && !(f.edit === 'derived' && f.type === 'group' && member[f.key] == null)))
  let lists = $derived(fields.filter((f) => f.type === 'list'))
  let carried = $derived((game.state?.items ?? []).filter((i) => i.carrier === who))

  /** The coins of the engine's `coins` group that `who` holds more than 0 of, each with its amount. */
  function heldCoins(spec: FieldSpec): { key: string; label: string; amount: number }[] {
    const held = (member.coins ?? {}) as Record<string, number>
    return (spec.parts ?? []).map((p) => ({ ...p, amount: held[p.key] ?? 0 }))
  }

  function key(e: KeyboardEvent): void {
    // Escape closes an open roll form first; the sheet's listener runs before the form's.
    if (e.key === 'Escape' && !roll.procedure) closeSheet()
  }
</script>

<svelte:window onkeydown={key} />

<div class="sheet" role="dialog" aria-label={title}>
  <header>
    <h2>{title}</h2>
    <button title="Close" aria-label="Close the {who === 'party' ? 'party' : 'character'} sheet" onclick={closeSheet}>✕</button>
  </header>
  <div class="fields">
    {#each single as spec (spec.key)}
      <div class="field" class:stacked={spec.stacked} data-field={spec.key} data-edit={spec.edit}>
        <span class="label dim">{spec.label}</span>
        <FieldEditor {spec} value={member[spec.key]} {who} />
        {#if spec.roll && !isDead(member as Member)}<span class="roll-row"><RollButtons {spec} roll={spec.roll} {who} /></span>{/if}
        {#if spec.key === 'coins'}
          <span class="give-row" style="--parts:{spec.parts?.length ?? 1}">
            {#each heldCoins(spec) as coin (coin.key)}
              <span>{#if coin.amount > 0}<GiveMenu label={coin.label} max={coin.amount} {who}
                ongive={(to, count) => act({ type: 'give', coin: coin.key, amount: count ?? coin.amount, from: who, to })} />{/if}</span>
            {/each}
          </span>
        {/if}
      </div>
    {/each}
    {#each lists as spec (spec.key)}
      {#if spec.key === 'items'}
        <ListEditor {spec} value={carried} {who} items />
      {:else}
        <ListEditor {spec} value={member[spec.key]} {who} />
      {/if}
    {/each}
  </div>
</div>

<style>
  .sheet {
    position: fixed; top: var(--sheet-top); left: 50%; transform: translateX(-50%); z-index: 30;
    width: min(560px, calc(100vw - 24px)); max-height: calc(100vh - var(--sheet-top) - 24px); display: flex; flex-direction: column;
    background: var(--panel-solid); border: 1px solid var(--edge); border-radius: var(--radius); box-shadow: var(--shadow);
  }
  header {
    display: flex; align-items: center; gap: 8px; padding: 6px 6px 6px 14px; border-bottom: 1px solid var(--edge);
    background: color-mix(in srgb, var(--ink) 6%, var(--panel-solid));
  }
  h2 { margin: 0; flex: 1; min-width: 0; font: 600 20px var(--font-story); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  header button { border: none; background: transparent; padding: 0 8px; }
  .fields { overflow-y: auto; padding: 10px 14px 14px; display: flex; flex-direction: column; gap: 8px; }
  .roll-row { grid-column: 2; margin-top: -4px; }
  .give-row { grid-column: 2; margin-top: -4px; display: grid; grid-template-columns: repeat(var(--parts), minmax(0, 1fr)); gap: 2px 6px; }
  .give-row :global(> span > button) { width: 100%; padding-inline: 2px; font-size: 0.8em; }
  .field { display: grid; grid-template-columns: minmax(0, 11em) minmax(0, 1fr); gap: 12px; align-items: center; overflow-wrap: anywhere; }
  .stacked { grid-template-columns: minmax(0, 11em) minmax(0, 1fr) auto; align-items: stretch; }
  .stacked .label { align-self: start; }
  .stacked .roll-row { grid-column: 3; margin-top: 0; }
</style>
