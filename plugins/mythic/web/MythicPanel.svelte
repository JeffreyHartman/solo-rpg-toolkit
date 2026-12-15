<!-- The Mythic dock panel: the chaos factor track, the threads and characters lists, and the fate check form. It reads `state.mythic` and sends Mythic commands. -->
<script lang="ts">
  import { act, game } from '../../../web/src/lib/socket.svelte'
  import MythicList from './MythicList.svelte'

  type ListEntry = { id: string; text: string; lines: number; record: string | null }

  const FATE_CHECK = 'mythic.fate_check'
  const CHAOS = [1, 2, 3, 4, 5, 6, 7, 8, 9]

  let mythic = $derived((game.state as unknown as { mythic?: { chaos_factor: number } } | null)?.mythic)
  let busy = $derived(game.refereeBusy)
  let lists = $derived((game.state as unknown as { mythic?: { threads?: ListEntry[]; characters?: ListEntry[] } } | null)?.mythic)
  // The odds come from the procedure menu, so the panel offers what the engine checks.
  let oddsInput = $derived(game.procedures.find((p) => p.name === FATE_CHECK)?.inputs.find((i) => i.name === 'odds'))
  let question = $state('')
  let odds = $state('')

  $effect(() => {
    if (!odds && oddsInput) odds = String(oddsInput.default ?? oddsInput.choices?.[0] ?? '')
  })

  function oddsLabel(key: string): string {
    if (key === '50_50') return '50/50'
    const words = key.replaceAll('_', ' ')
    return words.charAt(0).toUpperCase() + words.slice(1)
  }

  function ask(event: SubmitEvent): void {
    event.preventDefault()
    act({ type: 'procedure', name: FATE_CHECK, inputs: { question: question.trim(), odds } })
    question = ''
  }
</script>

<div class="mythic">
  <div class="chaos" role="group" aria-label="Chaos factor">
    <span class="dim">Chaos factor</span>
    <div class="track">
      {#each CHAOS as value (value)}
        <button
          type="button"
          class:on={mythic?.chaos_factor === value}
          aria-pressed={mythic?.chaos_factor === value}
          title="Set the chaos factor to {value}"
          disabled={busy}
          onclick={() => mythic?.chaos_factor !== value && act({ type: 'mythic.set_chaos', value })}
        >{value}</button>
      {/each}
    </div>
  </div>

  <MythicList list="threads" title="Threads" noun="thread" draw="mythic.draw_thread" entries={lists?.threads ?? []} />
  <MythicList list="characters" title="Characters" noun="character" draw="mythic.draw_character" entries={lists?.characters ?? []} />

  <form aria-label="Fate check" onsubmit={ask}>
    <h3>Fate check</h3>
    <label>
      <span class="dim">Question</span>
      <textarea rows="2" bind:value={question} placeholder="Is the door locked?"></textarea>
    </label>
    <label>
      <span class="dim">Odds</span>
      <select bind:value={odds}>
        {#each oddsInput?.choices ?? [] as choice (choice)}<option value={String(choice)}>{oddsLabel(String(choice))}</option>{/each}
      </select>
    </label>
    <div class="buttons">
      <button class="primary" type="submit" disabled={!question.trim() || !odds || busy}>Ask</button>
    </div>
  </form>
</div>

<style>
  .mythic { display: flex; flex-direction: column; gap: 14px; padding: 10px 12px; }
  .chaos { display: flex; flex-direction: column; gap: 4px; }
  .track { display: grid; grid-template-columns: repeat(9, minmax(0, 1fr)); gap: 3px; }
  .track button { padding: 4px 0; font-variant-numeric: tabular-nums; color: var(--dim); }
  .track button.on { color: var(--ink); font-weight: 700; border-color: var(--accent); background: color-mix(in srgb, var(--accent) 22%, transparent); }
  form { display: flex; flex-direction: column; gap: 6px; }
  h3 { margin: 0; padding-bottom: 4px; border-bottom: 1px solid var(--edge); font: 600 16px var(--font-story); }
  label { display: grid; grid-template-columns: minmax(0, 6em) minmax(0, 1fr); gap: 8px; align-items: center; }
  textarea, select { width: 100%; box-sizing: border-box; }
  .buttons { display: flex; justify-content: flex-end; }
</style>
