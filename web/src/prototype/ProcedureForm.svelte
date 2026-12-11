<!-- PROTOTYPE (#131). The input form of one module procedure, drawn from its input specs, inside the module panel. "Roll" runs it as a direct action, and "Pin" keeps the inputs as a one-click button. -->
<script lang="ts">
  import { untrack } from 'svelte'
  import type { ModuleProcedure } from '@solo-rpg/shared/protocol'
  import GroupedPicker from './GroupedPicker.svelte'
  import ScaleInput from './ScaleInput.svelte'
  import { filled, pin, run } from './modules.svelte'
  import { game } from '../lib/socket.svelte'

  let {
    procedure, given = {}, focus = false, verb,
  }: {
    procedure: ModuleProcedure
    given?: Record<string, string | number>
    /** Puts the cursor in the first text input when the form shows. */
    focus?: boolean
    verb?: string
  } = $props()

  let values = $state<Record<string, string | number>>({})
  let form: HTMLFormElement | undefined = $state()

  // The form starts again only when the procedure or the given inputs change, not on each new game state.
  let start = $derived(`${procedure.name} ${JSON.stringify(given)}`)
  $effect.pre(() => {
    start
    values = untrack(() => filled(procedure, given))
  })

  $effect(() => {
    if (focus) form?.querySelector<HTMLInputElement>('input[data-free]')?.focus()
  })

  let ready = $derived(procedure.inputs.every((i) => !i.required || String(values[i.name] ?? '').trim()))

  function submit(event: SubmitEvent): void {
    event.preventDefault()
    const inputs: Record<string, string | number> = {}
    for (const input of procedure.inputs) inputs[input.name] = input.type === 'integer' ? Number(values[input.name]) : String(values[input.name] ?? '')
    run(procedure.name, inputs)
    for (const input of procedure.inputs) if (!input.choices && input.type !== 'integer') values[input.name] = ''
  }
</script>

<form bind:this={form} onsubmit={submit} aria-label={procedure.label}>
  {#each procedure.inputs as input (input.name)}
    <div class="field">
      <span class="name dim">{input.label}</span>
      {#if input.display === 'scale' && input.choices}
        <ScaleInput choices={input.choices.map(String)} value={String(values[input.name])} label={input.label}
          onpick={(choice) => (values[input.name] = choice)} />
      {:else if input.groups}
        <GroupedPicker groups={input.groups} value={String(values[input.name])} label={input.label}
          onpick={(choice) => (values[input.name] = choice)} />
      {:else if input.choices}
        <select aria-label={input.label} bind:value={values[input.name]}>
          {#each input.choices as choice (choice)}<option value={choice}>{choice}</option>{/each}
        </select>
      {:else if input.type === 'integer'}
        <input type="number" step="1" aria-label={input.label} bind:value={values[input.name]} />
      {:else}
        <input data-free aria-label={input.label} placeholder={input.placeholder ?? ''} bind:value={values[input.name]} />
      {/if}
    </div>
  {/each}
  <div class="buttons">
    {#if procedure.inputs.length}
      <button type="button" class="pin" title="Keep these inputs as a one-click button" onclick={() => pin(procedure, { ...values })}>Pin</button>
    {/if}
    <!-- A scene procedure that takes an input is a step of play more than a roll, so its button has the name of the procedure. -->
    <button class="primary" type="submit" disabled={!ready || game.refereeBusy}>
      {verb ?? (procedure.kind === 'scene' && procedure.inputs.length ? procedure.label : 'Roll')}
    </button>
  </div>
</form>

<style>
  form { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .field { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .name { font-size: 12.5px; }
  input, select { width: 100%; }
  .buttons { display: flex; justify-content: flex-end; gap: 6px; }
  .pin { border-color: transparent; background: transparent; color: var(--dim); font-size: 13px; }
  .pin:hover { color: var(--ink); border-color: var(--edge); }
  button:disabled { opacity: 0.5; cursor: default; }
</style>
