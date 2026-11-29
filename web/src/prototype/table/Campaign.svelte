<!-- PROTOTYPE (#49). The campaign screen between the library and the table (ADR 0007). -->
<script lang="ts">
  import { game, RECAP, sheet } from './game.svelte'

  let { onstart }: { onstart: (kind: 'resume' | 'new' | 'norecap') => void } = $props()

  const SESSIONS = [
    { n: 1, line: 'Odile took the job from the ferryman and walked to the hill.' },
    { n: 2, line: 'The hillside cairn hid a stair. A storm drove her back to town.' },
    { n: 3, line: RECAP[0] },
  ]
</script>

<main class="campaign">
  <div class="campaign-card">
    <p class="campaign-ruleset">{game.ruleset}</p>
    <h1>{game.campaign}</h1>
    <p class="campaign-party">{sheet.name}, {sheet.cls} {sheet.level}</p>

    <div class="campaign-go">
      {#if game.sessionOpen}
        <button class="primary big" onclick={() => onstart('resume')}>Resume session 3</button>
        <p class="campaign-hint">Session 3 is still open. The Referee picks up the same conversation.</p>
      {:else}
        <button class="primary big" onclick={() => onstart('new')}>Start session 4</button>
        <button onclick={() => onstart('norecap')}>Start without recap</button>
        <p class="campaign-hint">Session 3 closed. Its write-up is in the vault.</p>
      {/if}
    </div>

    <ol class="campaign-sessions" aria-label="Sessions">
      {#each SESSIONS as s (s.n)}
        <li value={s.n}><span class="session-n">Session {s.n}</span> {s.line}</li>
      {/each}
    </ol>
    <button class="linkish">Back to the library</button>
  </div>
</main>
