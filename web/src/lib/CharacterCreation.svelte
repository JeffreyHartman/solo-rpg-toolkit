<!-- The creation form: the roll of the ability scores when the ruleset has one, then one field per input of the ruleset's creation procedure. The engine checks the values. -->
<script lang="ts">
  import { untrack } from 'svelte'
  import type { CreationForm, CreationInput } from '@solo-rpg/shared/protocol'
  import { act, game, say } from './socket.svelte'

  // `inline` sits in the flow of the campaign screen; otherwise the form floats over the table. With `oncancel`, a
  // Back button closes the form, for a party whose characters died.
  let { form, inline = false, oncancel }: { form: CreationForm | null; inline?: boolean; oncancel?: () => void } = $props()

  let values = $state<Record<string, string>>({})
  // The server's error count when the form was sent; a later error is the engine's answer to it.
  let sentAt = $state<number | null>(null)

  const kept = $derived(form?.roll?.kept)
  const locked = $derived(form?.roll !== undefined && !kept)
  let method = $derived(kept?.method ?? form?.roll?.methods[0]?.id)

  function choices(input: CreationInput): string[] | undefined {
    return form?.allowed?.[input.name] ?? input.choices?.map(String)
  }

  // A roll brings a new form, which keeps what the player typed and a class that the new scores still allow.
  $effect(() => {
    const before = untrack(() => values)
    const fresh: Record<string, string> = {}
    for (const input of form?.inputs ?? []) {
      const value = before[input.name] ?? ''
      const offered = choices(input)
      fresh[input.name] = offered && !offered.includes(value) ? offered[0] ?? '' : value
    }
    values = fresh
  })

  const ready = $derived(!locked && (form?.inputs.every((i) => !i.required || values[i.name]?.trim()) ?? false))
  const refusal = $derived(sentAt !== null && game.errorCount > sentAt ? game.lastError : '')

  function rollScores(): void {
    sentAt = game.errorCount
    act({ type: form!.roll!.command, method })
  }

  function signed(modifier: number): string {
    return modifier < 0 ? `${modifier}` : `+${modifier}`
  }

  function submit(event: SubmitEvent): void {
    event.preventDefault()
    if (!form) return
    const inputs: Record<string, string | number> = {}
    for (const input of form.inputs) {
      const value = values[input.name] ?? ''
      inputs[input.name] = input.type === 'integer' ? Number(value) : value
    }
    sentAt = game.errorCount
    act({ type: 'procedure', name: form.procedure, inputs })
  }

  function askForIdeas(): void {
    const labels = form!.inputs.map((i) => `${i.label}: ${values[i.name] || '(empty)'}`).join('; ')
    say(`Help me make my character. The creation form so far: ${labels}. Suggest a few ideas for the empty parts.`)
  }
</script>

{#if form}
  <form class="panel creation" class:inline aria-labelledby="creation-title" onsubmit={submit}>
    <h3 id="creation-title">Create your character</h3>
    {#if form.roll}
      <div class="row roll">
        <label>
          Ability scores
          <select bind:value={method}>
            {#each form.roll.methods as { id, label } (id)}<option value={id}>{label}</option>{/each}
          </select>
        </label>
        <button type="button" class:primary={locked} disabled={game.refereeBusy} onclick={rollScores}>{kept ? 'Roll again' : 'Roll scores'}</button>
      </div>
      {#if kept}
        <ul class="scores" aria-label="Rolled scores">
          {#each kept.scores as { label, score, modifier } (label)}
            <li><span class="dim">{label}</span> <b>{score}</b> <span class="dim">{modifier === undefined ? '' : signed(modifier)}</span></li>
          {/each}
        </ul>
      {/if}
    {/if}
    <fieldset disabled={locked}>
      {#each form.inputs as input (input.name)}
        {@const offered = choices(input)}
        <label>
          {input.label}
          {#if offered}
            <select bind:value={values[input.name]}>
              {#each offered as choice (choice)}<option value={choice}>{choice}</option>{/each}
            </select>
          {:else if input.type === 'text'}
            <textarea rows="3" bind:value={values[input.name]}></textarea>
          {:else if input.type === 'integer'}
            <input type="number" step="1" bind:value={values[input.name]} />
          {:else}
            <input bind:value={values[input.name]} />
          {/if}
        </label>
      {/each}
    </fieldset>
    {#if refusal}<p class="refusal" role="alert">{refusal}</p>{/if}
    <div class="row">
      {#if oncancel}<button type="button" onclick={oncancel}>Back</button>{/if}
      <button type="button" disabled={game.refereeBusy} onclick={askForIdeas}>Ask the Referee for ideas</button>
      <button class="primary" disabled={!ready || game.refereeBusy}>{form.label}</button>
    </div>
  </form>
{:else}
  <div class="panel creation" class:inline role="status">
    <h3>Create your character</h3>
    <p class="dim">
      The ruleset of this campaign has no creation procedure, so the browser has no form to draw. Ask the Referee to
      make your character.
    </p>
  </div>
{/if}

<style>
  .creation { position: fixed; top: 12px; left: 50%; transform: translateX(-50%); width: min(420px, calc(100vw - 24px)); display: flex; flex-direction: column; gap: 6px; background: var(--panel); border: 1px solid var(--edge); border-radius: var(--radius); padding: 8px 12px; z-index: 2; }
  .creation.inline { position: static; transform: none; width: auto; }
  label { display: flex; flex-direction: column; }
  fieldset { display: flex; flex-direction: column; gap: 6px; margin: 0; padding: 0; border: 0; min-width: 0; }
  fieldset:disabled, button:disabled { opacity: 0.5; }
  .roll { align-items: flex-end; }
  .roll label { flex: 1; min-width: 0; }
  .scores { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 2px 6px; }
  .scores li { display: flex; flex-direction: column; align-items: center; }
  .scores .dim { font-size: 0.8em; min-height: 1.5em; }
  .row { display: flex; gap: 6px; justify-content: space-between; }
  .refusal { margin: 0; color: var(--bad); }
  h3, p { margin: 0; }
</style>
