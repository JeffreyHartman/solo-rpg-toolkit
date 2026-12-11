<!-- PROTOTYPE (#108), never merge. The chat panel of the three prototype designs: it folds the chat into turns, keeps the scroll at the newest line, and holds the text field. The design on show draws the turns. -->
<script lang="ts">
  import { tick } from 'svelte'
  import Heraldry from './Heraldry.svelte'
  import Ledger from './Ledger.svelte'
  import Marginalia from './Marginalia.svelte'
  import { design } from './design.svelte'
  import { turns as fold } from './model'
  import { game, say } from '../socket.svelte'

  const NEAR_BOTTOM = 24
  const FEEDS = { ledger: Ledger, heraldry: Heraldry, marginalia: Marginalia }

  let draft = $state('')
  let lastSent = ''
  let cardsOnly = $state(false)
  let stuck = $state(true)
  let scroller: HTMLElement | undefined = $state()
  let content: HTMLElement | undefined = $state()
  let input: HTMLTextAreaElement | undefined = $state()
  let lastTop = 0
  let lastHeight = 0
  let lastView = 0

  let turns = $derived(fold(game.chat, game.state, cardsOnly))
  let judgments = $derived(game.state?.judgments?.pending ?? [])
  let Feed = $derived(design.id === 'current' ? Ledger : FEEDS[design.id])

  function toBottom(behavior: ScrollBehavior = 'instant'): void {
    scroller?.scrollTo({ top: scroller.scrollHeight, behavior })
  }

  $effect(() => {
    game.chat.length
    game.chat.at(-1)
    cardsOnly
    design.id
    if (stuck) tick().then(() => toBottom())
  })

  function measure(): void {
    lastHeight = scroller?.scrollHeight ?? 0
    lastView = scroller?.clientHeight ?? 0
  }

  $effect(() => {
    if (!content || !scroller) return
    const observer = new ResizeObserver(() => {
      if (stuck) toBottom()
      measure()
    })
    observer.observe(content)
    observer.observe(scroller)
    return () => observer.disconnect()
  })

  $effect(() => {
    draft
    if (!input) return
    input.style.height = 'auto'
    input.style.height = `${input.scrollHeight}px`
  })

  // A change of the layout (a theme, a font that loads, a row that opens) also moves scrollTop, so only a scroll with no change of size counts as the player's.
  function onscroll(): void {
    const el = scroller!
    const resized = el.scrollHeight !== lastHeight || el.clientHeight !== lastView
    measure()
    if (el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM) stuck = true
    else if (resized && stuck) toBottom()
    else if (el.scrollTop < lastTop - 2) stuck = false
    lastTop = el.scrollTop
  }

  function jump(): void {
    stuck = true
    toBottom('smooth')
  }

  function send(): void {
    const text = draft.trim()
    if (!text) return
    say(text)
    lastSent = text
    draft = ''
    stuck = true
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault()
      send()
    } else if (event.key === 'ArrowUp' && !draft && lastSent) {
      event.preventDefault()
      draft = lastSent
    }
  }
</script>

<section class="chat" data-design={design.id}>
  <div class="lines scroll" bind:this={scroller} {onscroll}>
    <div class="content" bind:this={content}>
      {#if turns.length}
        <Feed {turns} {judgments} />
      {:else}
        <div class="dim">{cardsOnly ? 'No cards yet.' : 'Click a door or an area to move, or tell the Referee what you do.'}</div>
      {/if}
      {#if game.refereeBusy}<div class="busy dim">The Referee is working…</div>{/if}
    </div>
  </div>
  {#if !stuck}
    <button class="jump" onclick={jump}>Jump to latest</button>
  {/if}
  <form onsubmit={(event) => { event.preventDefault(); send() }}>
    <textarea
      bind:this={input}
      bind:value={draft}
      {onkeydown}
      rows="1"
      placeholder="What do you do?"
      aria-label="Free text for the Referee"
    ></textarea>
    <button class="primary" type="submit">Send</button>
    <button type="button" class="filter" aria-pressed={cardsOnly} title="Hide the story text and show only the rolls" onclick={() => (cardsOnly = !cardsOnly)}>Rolls only</button>
  </form>
</section>

<style>
  .chat { position: relative; display: flex; flex-direction: column; gap: 8px; height: 100%; }
  .lines { flex: 1; }
  .busy { font-size: 13px; margin-top: 10px; font-style: italic; }
  .jump { position: absolute; right: 12px; bottom: 56px; border-color: var(--accent); background: var(--panel-solid); }
  form { display: flex; gap: 6px; align-items: flex-end; }
  textarea { flex: 1; min-width: 0; resize: none; max-height: 9em; overflow-y: auto; line-height: 1.4; }
  .filter { font-size: 12.5px; padding: 4px 8px; color: var(--dim); }
  .filter[aria-pressed='true'] { border-color: var(--accent); background: var(--accent-fill); color: var(--ink); }
</style>
