<!-- PROTOTYPE (#108). The answer controls of a pending judgment call: one button for each option, or a text field when the call has no options. -->
<script lang="ts">
  import type { JudgmentCall } from '@solo-rpg/shared/protocol'
  import { answerJudgment, game } from '../socket.svelte'

  let { judgment, mark = '' }: { judgment: JudgmentCall; mark?: string } = $props()
  let typed = $state('')

  function sendTyped(event: SubmitEvent): void {
    event.preventDefault()
    if (typed.trim()) answerJudgment(judgment.id, typed.trim())
  }
</script>

{#if judgment.options.length}
  <div class="answers">
    {#each judgment.options as option (option)}
      <button class:primary={option === judgment.suggestion} disabled={game.refereeBusy} onclick={() => answerJudgment(judgment.id, option)}>
        {#if option === judgment.suggestion && mark}<span class="mark" aria-hidden="true">{mark}</span>{/if}{option}
      </button>
    {/each}
  </div>
{:else}
  <form class="answers" onsubmit={sendTyped}>
    <input bind:value={typed} placeholder={judgment.suggestion} aria-label="Your answer" />
    <button class="primary" type="submit" disabled={game.refereeBusy}>Answer</button>
    <button type="button" disabled={game.refereeBusy} onclick={() => answerJudgment(judgment.id, judgment.suggestion)}>Accept suggestion</button>
  </form>
{/if}

<style>
  .answers { display: flex; flex-wrap: wrap; gap: 6px; }
  input { flex: 1; min-width: 0; }
  .mark { margin-right: 5px; }
  button:disabled { opacity: 0.5; cursor: default; }
</style>
