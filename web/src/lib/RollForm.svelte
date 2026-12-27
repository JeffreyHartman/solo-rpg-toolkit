<!-- The form of a procedure that the player starts: its inputs, filled from the roll button, for the player to confirm before the engine rolls. -->
<script lang="ts">
  import type { MenuProcedure } from '@solo-rpg/shared/protocol'
  import { living } from './death.svelte'
  import { closeRoll } from './roll.svelte'
  import { act, game } from './socket.svelte'

  let { procedure, filled }: { procedure: MenuProcedure; filled: Record<string, string | number> } = $props()

  // A number input gives a number, or null when it is empty.
  let values = $state<Record<string, string | number | null>>({})
  let target = $state<number | null>(null)
  let members = $derived(living(game.state?.party.members ?? []))

  $effect(() => {
    const fresh: Record<string, string> = {}
    for (const input of procedure.inputs) {
      const first = input.type === 'member' ? members[0]?.id : input.choices?.[0]
      fresh[input.name] = String(filled[input.name] ?? input.default ?? first ?? '')
    }
    values = fresh
    target = null
  })

  const ready = $derived(procedure.inputs.every((i) => !i.required || String(values[i.name] ?? '').trim()))

  function submit(event: SubmitEvent): void {
    event.preventDefault()
    const inputs: Record<string, string | number> = {}
    for (const input of procedure.inputs) {
      const value = values[input.name] ?? ''
      inputs[input.name] = input.type === 'integer' ? Number(value) : value
    }
    if (procedure.target && target !== null) inputs.target = target
    act({ type: 'procedure', name: procedure.name, inputs })
    closeRoll()
  }

  function key(e: KeyboardEvent): void {
    if (e.key === 'Escape') closeRoll()
  }
</script>

<svelte:window onkeydown={key} />

<div class="roll" role="dialog" aria-label={procedure.label}><form onsubmit={submit}>
  <header>
    <h3>{procedure.label}</h3>
    <button type="button" title="Close" aria-label="Close the roll form" onclick={closeRoll}>✕</button>
  </header>
  {#each procedure.inputs as input (input.name)}
    <label>
      <span class="dim">{input.label}</span>
      {#if input.choices}
        <select bind:value={values[input.name]}>
          {#each input.choices as choice (choice)}<option value={String(choice)}>{input.labels?.[String(choice)] ?? choice}</option>{/each}
        </select>
      {:else if input.type === 'member'}
        <select bind:value={values[input.name]}>
          {#each members as m (m.id)}<option value={m.id}>{m.name}</option>{/each}
        </select>
      {:else if input.type === 'text'}
        <textarea rows="2" bind:value={values[input.name]}></textarea>
      {:else if input.type === 'integer'}
        <input type="number" step="1" bind:value={values[input.name]} />
      {:else}
        <input bind:value={values[input.name]} />
      {/if}
    </label>
  {/each}
  {#if procedure.target}
    <label>
      <span class="dim">Target number</span>
      <input type="number" step="1" placeholder="only when the sheet has none" bind:value={target} />
    </label>
  {/if}
  <div class="buttons">
    <button type="button" onclick={closeRoll}>Cancel</button>
    <button class="primary" type="submit" disabled={!ready || game.refereeBusy}>Roll</button>
  </div>
</form></div>

<style>
  .roll {
    position: fixed; top: calc(var(--sheet-top) + 24px); left: 50%; transform: translateX(-50%); z-index: 31;
    width: min(360px, calc(100vw - 24px)); padding: 0 12px 10px;
    background: var(--panel-solid); border: 1px solid var(--accent); border-radius: var(--radius); box-shadow: var(--shadow);
  }
  form { display: flex; flex-direction: column; gap: 6px; }
  header { display: flex; align-items: center; gap: 8px; padding: 6px 0; border-bottom: 1px solid var(--edge); }
  h3 { margin: 0; flex: 1; font: 600 17px var(--font-story); }
  header button { border: none; background: transparent; padding: 0 6px; }
  label { display: grid; grid-template-columns: minmax(0, 9em) minmax(0, 1fr); gap: 8px; align-items: center; }
  input, select, textarea { width: 100%; box-sizing: border-box; }
  .buttons { display: flex; justify-content: flex-end; gap: 6px; margin-top: 4px; }
</style>
