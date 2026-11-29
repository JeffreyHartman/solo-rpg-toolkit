<!-- PROTOTYPE (#49). The chat stream: stick to the bottom until the reader scrolls up, a growing input, a cards-only filter. -->
<script lang="ts">
  import { tick } from 'svelte'
  import Card from './Card.svelte'
  import { game, send } from './game.svelte'
  import { ui } from './ui.svelte'

  let scroller = $state<HTMLElement>()
  let stuck = $state(true)
  let unseen = $state(0)
  let draft = $state('')
  let last = ''
  let seen = 0

  let shown = $derived(ui.cardsOnly ? game.log.filter((e) => e.kind === 'card' || e.kind === 'action') : game.log)
  let tailLen = $derived.by(() => {
    const t = game.log[game.log.length - 1]
    return game.log.length * 100000 + (t?.kind === 'referee' ? t.text.length : 0)
  })

  let content = $state<HTMLElement>()
  let lastTop = 0

  $effect(() => {
    void tailLen
    void shown.length
    if (!scroller) return
    if (stuck) {
      tick().then(() => scroller!.scrollTo({ top: scroller!.scrollHeight }))
      seen = game.log.length
    } else unseen = game.log.length - seen
  })

  // Content also grows when fonts load or a card opens, which fires no scroll event.
  $effect(() => {
    if (!content) return
    const ro = new ResizeObserver(() => stuck && scroller!.scrollTo({ top: scroller!.scrollHeight }))
    ro.observe(content)
    return () => ro.disconnect()
  })

  function onscroll() {
    const el = scroller!
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 24
    if (atBottom) {
      stuck = true
      unseen = 0
      seen = game.log.length
    } else if (el.scrollTop < lastTop - 2) stuck = false
    lastTop = el.scrollTop
  }
  function jump() {
    stuck = true
    scroller!.scrollTo({ top: scroller!.scrollHeight, behavior: 'smooth' })
  }
  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (!draft.trim() || game.thinking) return
      last = draft.trim()
      send(last)
      draft = ''
      stuck = true
    } else if (e.key === 'ArrowUp' && !draft) {
      e.preventDefault()
      draft = last
    }
  }
</script>

<div class="chat" class:cards-only={ui.cardsOnly}>
  <div class="chat-filter" role="group" aria-label="Show">
    <button aria-pressed={!ui.cardsOnly} onclick={() => (ui.cardsOnly = false)}>Everything</button>
    <button aria-pressed={ui.cardsOnly} onclick={() => (ui.cardsOnly = true)}>Rolls and actions</button>
  </div>
  <div class="chat-scroll" bind:this={scroller} {onscroll}>
    <div bind:this={content}>
    {#each shown as e (e.id)}
      {#if e.kind === 'session'}
        <p class="entry session">{e.text}</p>
      {:else if e.kind === 'recap'}
        <section class="entry recap" aria-label="Recap of session {e.session}">
          <h3>Last time</h3>
          {#each e.text as line, i (i)}<p>{line}</p>{/each}
        </section>
      {:else if e.kind === 'referee'}
        <div class="entry referee" class:streaming={e.streaming}>
          <span class="speaker">Referee</span>
          <div class="said">
            {#each e.text.split('\n\n') as para, i (i)}<p>{para}</p>{/each}
            {#if e.notes?.length}
              <details class="notes"><summary>Harness notes</summary><ul>{#each e.notes as note, i (i)}<li>{note}</li>{/each}</ul></details>
            {/if}
          </div>
        </div>
      {:else if e.kind === 'player'}
        <div class="entry player"><span class="speaker">You</span><div class="said"><p>{e.text}</p></div></div>
      {:else if e.kind === 'ooc'}
        <details class="entry ooc"><summary>Out of character</summary><p>{e.text}</p></details>
      {:else if e.kind === 'action'}
        <p class="entry action"><span class="action-mark" aria-hidden="true">✓</span>{e.text}</p>
      {:else if e.kind === 'card'}
        <div class="entry carded"><Card card={e.card} /></div>
      {/if}
    {/each}
    {#if game.thinking}<p class="entry thinking" role="status">The Referee is thinking</p>{/if}
    </div>
  </div>
  {#if !stuck}
    <button class="jump" onclick={jump}>{unseen > 0 ? `${unseen} new below` : 'Jump to latest'}</button>
  {/if}
  <form class="chat-input" onsubmit={(e) => e.preventDefault()}>
    <textarea bind:value={draft} {onkeydown} rows="1" placeholder="Say what you do" aria-label="Say what you do"></textarea>
    <button
      type="button"
      class="send"
      disabled={game.thinking}
      onclick={() => onkeydown(new KeyboardEvent('keydown', { key: 'Enter' }))}
    >{game.thinking ? 'Wait' : 'Send'}</button>
  </form>
</div>
