<!-- The offer after the last living character dies: make a new character, end the session, or play on with the Referee. None of them is forced. -->
<script lang="ts">
  import type { Member } from '@solo-rpg/shared/protocol'
  import { nextSteps } from './death.svelte'
  import { control, game } from './socket.svelte'

  let { dead }: { dead: Member[] } = $props()

  let names = $derived(dead.map((m) => m.name).join(' and '))
</script>

<section class="panel fallen" aria-labelledby="fallen-title" data-testid="fallen-offer">
  <h3 id="fallen-title"><span class="mark" aria-hidden="true">☠</span> {names} {dead.length === 1 ? 'is' : 'are'} dead</h3>
  <p>No living character is left in the party. What comes next is your choice.</p>
  <div class="choices">
    <button class="primary" disabled={game.refereeBusy} onclick={() => (nextSteps.choice = 'create')}>
      Make a new character
    </button>
    <button disabled={game.refereeBusy || game.control !== null} onclick={() => control('end_session')}>End the session</button>
    <button onclick={() => (nextSteps.choice = 'play_on')}>Play on</button>
  </div>
  <p class="dim">Play on to keep the story going with the Referee, for example as {dead.length === 1 ? `${names}'s` : 'their'} ghost.</p>
</section>

<style>
  .fallen {
    position: fixed; top: 64px; left: 50%; transform: translateX(-50%); width: min(440px, calc(100vw - 24px)); z-index: 2;
    display: flex; flex-direction: column; gap: 8px; background: var(--panel-solid); border: 1px solid var(--bad);
    border-radius: var(--radius); padding: 12px 14px; box-shadow: var(--shadow);
  }
  h3 { margin: 0; font: 600 calc(var(--story-size) * 1.2) var(--font-story); }
  .mark { color: var(--bad); }
  p { margin: 0; }
  .choices { display: flex; flex-wrap: wrap; gap: 6px; }
  .dim { font-size: 13px; }
</style>
