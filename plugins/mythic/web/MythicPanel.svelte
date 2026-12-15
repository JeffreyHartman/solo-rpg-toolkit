<!-- The Mythic dock panel: the chaos factor track, the scene form with the scene count, the threads and characters
     lists, and a form for the fate check, meaning, random event and event focus. It reads `state.mythic` and sends Mythic commands. -->
<script lang="ts">
  import { act, game } from '../../../web/src/lib/socket.svelte'
  import MythicList from './MythicList.svelte'

  type ListEntry = { id: string; text: string; lines: number; record: string | null }

  const FATE_CHECK = 'mythic.fate_check'
  const MEANING = 'mythic.meaning'
  const RANDOM_EVENT = 'mythic.random_event'
  const CHAOS = [1, 2, 3, 4, 5, 6, 7, 8, 9]

  let mythic = $derived((game.state as unknown as { mythic?: { chaos_factor: number; scene_count?: number } } | null)?.mythic)
  let busy = $derived(game.refereeBusy)
  let lists = $derived((game.state as unknown as { mythic?: { threads?: ListEntry[]; characters?: ListEntry[] } } | null)?.mythic)
  // The odds come from the procedure menu, so the panel offers what the engine checks.
  let oddsInput = $derived(game.procedures.find((p) => p.name === FATE_CHECK)?.inputs.find((i) => i.name === 'odds'))
  let tableInput = $derived(game.procedures.find((p) => p.name === MEANING)?.inputs.find((i) => i.name === 'table'))
  let expected = $state('')
  let question = $state('')
  let odds = $state('')
  let meaningTable = $state('')
  let eventTable = $state('')

  $effect(() => {
    if (!odds && oddsInput) odds = String(oddsInput.default ?? oddsInput.choices?.[0] ?? '')
    const table = String(tableInput?.default ?? '')
    if (!meaningTable) meaningTable = table
    if (!eventTable) eventTable = table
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

  function startScene(event: SubmitEvent): void {
    event.preventDefault()
    act({ type: 'procedure', name: 'mythic.start_scene', inputs: { expected: expected.trim() } })
    expected = ''
  }

  function roll(event: SubmitEvent, name: string, inputs: Record<string, string>): void {
    event.preventDefault()
    act({ type: 'procedure', name, inputs })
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

  <form aria-label="Scene" onsubmit={startScene}>
    <h3>Scene</h3>
    <p class="count"><span class="dim">Scene count</span> <output aria-label="Scene count">{mythic?.scene_count ?? 0}</output></p>
    <label>
      <span class="dim">Expected</span>
      <textarea rows="2" bind:value={expected} placeholder="The party reaches the ferry."></textarea>
    </label>
    <div class="buttons">
      <button type="button" disabled={busy} onclick={() => act({ type: 'procedure', name: 'mythic.end_scene', inputs: {} })}>End scene</button>
      <button class="primary" type="submit" disabled={busy}>Start scene</button>
    </div>
  </form>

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

  {#snippet tables()}
    {#each tableInput?.choices ?? [] as choice (choice)}<option value={String(choice)}>{tableInput?.labels?.[String(choice)] ?? choice}</option>{/each}
  {/snippet}

  <form aria-label="Meaning" onsubmit={(e) => roll(e, MEANING, { table: meaningTable })}>
    <h3>Meaning</h3>
    <label>
      <span class="dim">Table</span>
      <select bind:value={meaningTable}>{@render tables()}</select>
    </label>
    <div class="buttons">
      <button class="primary" type="submit" disabled={!meaningTable || busy}>Roll</button>
    </div>
  </form>

  <form aria-label="Random event" onsubmit={(e) => roll(e, RANDOM_EVENT, { table: eventTable })}>
    <h3>Random event</h3>
    <label>
      <span class="dim">Meaning</span>
      <select bind:value={eventTable}>{@render tables()}</select>
    </label>
    <div class="buttons">
      <button type="button" disabled={busy} onclick={() => act({ type: 'procedure', name: 'mythic.event_focus', inputs: {} })}>Focus only</button>
      <button class="primary" type="submit" disabled={!eventTable || busy}>Roll</button>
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
  .count { display: flex; justify-content: space-between; margin: 0; font-variant-numeric: tabular-nums; }
  .count output { font-weight: 700; }
  h3 { margin: 0; padding-bottom: 4px; border-bottom: 1px solid var(--edge); font: 600 16px var(--font-story); }
  label { display: grid; grid-template-columns: minmax(0, 6em) minmax(0, 1fr); gap: 8px; align-items: center; }
  textarea, select { width: 100%; box-sizing: border-box; }
  .buttons { display: flex; justify-content: flex-end; gap: 6px; }
</style>
