<!-- The campaign screen between the library and the table (ADR 0007): the title and the offers on the left, the sessions on the right. -->
<script lang="ts">
  import { game, listCampaigns, openTable } from './socket.svelte'

  let members = $derived(game.state?.party.members.map((m) => m.name).join(', ') || 'No character yet')
  // The last line of the table, for example the error of a failed start or the note that End session wrote.
  let lastLine = $derived.by(() => {
    const last = game.chat.at(-1)
    return last?.kind === 'error' || last?.kind === 'event' ? last : null
  })

  function noteTitle(note: string): string {
    const stem = note.split('/').at(-1)?.replace(/\.md$/, '') ?? note
    return stem.includes(' - ') ? stem.slice(stem.indexOf(' - ') + 3) : stem
  }
</script>

{#if game.campaign && !game.atTable && !game.library}
  <main class="campaign">
    <section class="go">
      <h1>{game.campaign.name}</h1>
      <p class="dim">{members}</p>
      {#each game.campaign.offers as offer, i (offer.message)}
        <button class:primary={i === 0} class="big" onclick={() => openTable(offer.message)}>{offer.label}</button>
      {/each}
      <p class="dim hint">
        {#if game.campaign.open}
          Session {game.campaign.session} is still open.
        {:else if game.campaign.session > 1}
          Session {game.campaign.session - 1} is closed.
        {/if}
      </p>
      {#if game.refereeBusy}<p class="dim">The Referee is working…</p>{/if}
      {#if lastLine}<p class:err={lastLine.kind === 'error'}>{lastLine.text}</p>{/if}
      <button class="linkish" onclick={listCampaigns}>Back to the library</button>
    </section>
    <section class="sessions">
      <h2>Sessions</h2>
      <ol aria-label="Sessions">
        {#each game.campaign.sessions as s (s.number)}
          <li>
            <b>Session {s.number}</b>
            <span class="dim">
              {#if s.open}open{:else if s.note}{noteTitle(s.note)}{:else}no session note{/if}
            </span>
          </li>
        {:else}
          <li class="dim">No sessions played yet.</li>
        {/each}
      </ol>
    </section>
  </main>
{/if}

<style>
  .campaign { position: fixed; inset: 0; overflow: auto; display: flex; flex-wrap: wrap; gap: 48px; padding: 48px 24px; background: var(--page); justify-content: center; }
  section { flex: 1 1 320px; max-width: 480px; display: flex; flex-direction: column; gap: 10px; }
  h1 { margin: 0; color: var(--accent); font-family: var(--font-story); font-weight: normal; }
  h2 { margin: 0; font-weight: normal; }
  .big { padding: 10px 16px; font-size: 1.1em; align-self: flex-start; }
  .hint { margin: 0; }
  .linkish { background: none; border: 0; padding: 0; color: var(--dim); text-decoration: underline; align-self: flex-start; }
  ol { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
  li { display: flex; gap: 12px; border-bottom: 1px solid var(--edge); padding-bottom: 6px; }
  .err { color: var(--bad); }
</style>
