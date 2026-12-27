<!-- The main menu: the saved campaigns to open, and the form that makes a new campaign from chosen plugins. -->
<script lang="ts">
  import { untrack } from 'svelte'
  import { game, newCampaign, openBooks, openCampaign } from './socket.svelte'

  let name = $state('')
  let ruleset = $state('')
  let modules = $state<string[]>([])
  let premise = $state('')

  let plugins = $derived(game.library?.plugins)
  let lastError = $derived.by(() => {
    const last = game.chat.at(-1)
    return last?.kind === 'error' ? last.text : ''
  })
  $effect(() => {
    if (!ruleset && plugins?.ruleset.length) ruleset = plugins.ruleset[0]
  })

  let shown = $derived(!!game.library)
  $effect(() => {
    if (!shown) return
    untrack(() => {
      name = ''
      modules = []
      premise = ''
      ruleset = plugins?.ruleset[0] ?? ''
    })
  })

  function submit(event: SubmitEvent): void {
    event.preventDefault()
    newCampaign(name, ruleset, modules, premise.trim() || undefined)
  }
</script>

{#if game.library && plugins}
  <main class="library">
    <section>
      <h2>Open campaign</h2>
      {#each game.library.campaigns as c (c.id)}
        {#if 'reason' in c}
          <div class="row unreadable">
            <b>{c.name}</b>
            <span class="err">Cannot open: {c.reason}</span>
          </div>
        {:else}
          <button class="row" onclick={() => openCampaign(c.id)}>
            <b>{c.name}</b>
            <span class="dim">{c.members.join(', ') || 'no character yet'} · session {c.session} · {c.plugins.join(', ')}</span>
          </button>
        {/if}
      {:else}
        <p class="dim">No saved campaigns.</p>
      {/each}
      <h2 class="later">Books</h2>
      <p class="dim hint">Import the rule books you own, so the rules show here in full.</p>
      <button class="books" onclick={openBooks}>Open Books</button>
    </section>
    <form onsubmit={submit}>
      <h2>New campaign</h2>
      <label>Name <input bind:value={name} required /></label>
      <label>Ruleset
        <select bind:value={ruleset}>
          {#each plugins.ruleset as p (p)}<option>{p}</option>{/each}
        </select>
      </label>
      <fieldset>
        <legend>Modules</legend>
        {#each plugins.module as p (p)}
          <label class="check"><input type="checkbox" value={p} bind:group={modules} /> {p}</label>
        {:else}<span class="dim">None installed.</span>{/each}
      </fieldset>
      <label>Premise (optional)
        <input bind:value={premise} placeholder="Find the lost bell in the drowned abbey" />
        <span class="dim hint">One line about the first adventure. Leave it empty and the Referee writes one.</span>
      </label>
      <button class="primary" disabled={!name.trim() || !ruleset}>Create</button>
    </form>
    {#if lastError}<p class="err">{lastError}</p>{/if}
  </main>
{/if}

<style>
  .library { position: fixed; inset: 0; overflow: auto; display: flex; flex-wrap: wrap; gap: 24px; padding: 24px; background: var(--page); }
  section, form { flex: 1 1 320px; display: flex; flex-direction: column; gap: 8px; max-width: 480px; }
  .row { display: flex; flex-direction: column; text-align: left; }
  .unreadable { border: 1px dashed var(--edge); border-radius: var(--radius); padding: 4px 10px; overflow-wrap: anywhere; }
  label, fieldset { display: flex; flex-direction: column; gap: 2px; border: 0; padding: 0; }
  label.check { flex-direction: row; align-items: center; gap: 8px; }
  label.check input { width: auto; margin: 0; }
  .hint { font-size: 0.9em; }
  .err { color: var(--bad); }
  .later { margin-top: 16px; }
  .books { align-self: flex-start; }
</style>
