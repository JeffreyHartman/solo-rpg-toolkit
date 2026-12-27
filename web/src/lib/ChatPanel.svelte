<script lang="ts">
  import { tick } from 'svelte'
  import MechanicsCard from './MechanicsCard.svelte'
  import RefereeText from './RefereeText.svelte'
  import { unknownRules } from './ruleLinks'
  import { control, game, say, type ChatEntry } from './socket.svelte'

  const NEAR_BOTTOM = 24

  let draft = $state('')
  let ooc = $state(false)
  let lastSent = ''
  let cardsOnly = $state(false)
  let stuck = $state(true)
  let scroller: HTMLElement | undefined = $state()
  let content: HTMLElement | undefined = $state()
  let input: HTMLTextAreaElement | undefined = $state()
  let lastTop = 0

  type Block = { entry: ChatEntry } | { tools: Extract<ChatEntry, { kind: 'tool' }>[] }

  const CARD_KINDS = new Set<ChatEntry['kind']>(['mechanics', 'session', 'round', 'event', 'error'])

  // A failed tool row that a later tool row of the same turn follows was retried, so it shows muted. A player line or
  // a session start ends a turn.
  let retried = $derived.by(() => {
    const out = new Set<ChatEntry>()
    let later = false
    for (const entry of game.chat.toReversed()) {
      if (entry.kind === 'player' || entry.kind === 'session') later = false
      else if (entry.kind === 'tool') {
        if (later && entry.outcome === 'failed') out.add(entry)
        later = true
      }
    }
    return out
  })

  const isProblem = (tool: ChatEntry): boolean =>
    tool.kind === 'tool' && (tool.outcome === 'denied' || (tool.outcome === 'failed' && !retried.has(tool)))

  const HELD_KINDS = new Set(['mechanics', 'event', 'round'])

  // Consecutive tool lines fold into one block of harness notes.
  let blocks = $derived.by(() => {
    const out: Block[] = []
    // From the first card whose 3D dice still roll, the engine's cards and lines wait, so they do not tell the result early.
    let holding = false
    for (const entry of game.chat) {
      if (entry.kind === 'mechanics' && entry.held) holding = true
      if (holding && HELD_KINDS.has(entry.kind)) continue
      if (cardsOnly && !CARD_KINDS.has(entry.kind)) continue
      const tail = out.at(-1)
      if (entry.kind === 'tool' && tail && 'tools' in tail) tail.tools.push(entry)
      else if (entry.kind === 'tool') out.push({ tools: [entry] })
      else out.push({ entry })
    }
    return out
  })

  function toBottom(behavior: ScrollBehavior = 'instant'): void {
    scroller?.scrollTo({ top: scroller.scrollHeight, behavior })
  }

  $effect(() => {
    game.chat.length
    game.chat.at(-1)
    cardsOnly
    if (stuck) tick().then(() => toBottom())
  })

  // Fonts loading, cards and folds opening change the height without any scroll event.
  $effect(() => {
    if (!content) return
    const observer = new ResizeObserver(() => stuck && toBottom())
    observer.observe(content)
    return () => observer.disconnect()
  })

  $effect(() => {
    draft
    if (!input) return
    input.style.height = 'auto'
    input.style.height = `${input.scrollHeight}px`
  })

  function onscroll(): void {
    const el = scroller!
    if (el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM) stuck = true
    else if (el.scrollTop < lastTop - 2) stuck = false
    lastTop = el.scrollTop
  }

  function jump(): void {
    stuck = true
    toBottom('smooth')
  }

  const OOC_PREFIX = '//'

  function send(): void {
    const text = draft.trim()
    const prefixed = text.startsWith(OOC_PREFIX)
    const body = prefixed ? text.slice(OOC_PREFIX.length).trim() : text
    if (!body) return
    say(body, ooc || prefixed)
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

<section class="chat">
  <div class="filter" role="group" aria-label="Show">
    <button aria-pressed={!cardsOnly} onclick={() => (cardsOnly = false)}>Everything</button>
    <button aria-pressed={cardsOnly} onclick={() => (cardsOnly = true)}>Cards only</button>
  </div>
  <div class="lines scroll" bind:this={scroller} {onscroll}>
    <div class="content" bind:this={content}>
      {#each blocks as block, i (i)}
        {#if 'tools' in block}
          <details class="row notes">
            <summary class="dim">
              Harness notes ({block.tools.length}){block.tools.some((t) => t.outcome === 'running') ? '…' : ''}
              {#if block.tools.some(isProblem)}<span class="tag bad">problem</span>{/if}
            </summary>
            {#each block.tools as tool, j (j)}
              <div class="tool {tool.outcome}" class:problem={isProblem(tool)} title={tool.error ?? ''}>
                {tool.label}{tool.outcome === 'running' ? '…' : ''}
                {#if tool.outcome === 'denied'}<span class="tag">denied</span>{/if}
                {#if tool.outcome === 'failed'}<span class="tag">failed</span>{/if}
              </div>
            {/each}
          </details>
        {:else if block.entry.kind === 'player'}
          <div class="row turn player" class:ooc-player={block.entry.ooc}>
            <span class="speaker">You{#if block.entry.ooc}<span class="ooc-tag">out of character</span>{/if}</span><div class="said">{block.entry.text}</div>
          </div>
        {:else if block.entry.kind === 'narration' || block.entry.kind === 'answer' || block.entry.kind === 'status'}
          {@const unknown = unknownRules(block.entry.text, game.rules)}
          <div class="row turn {block.entry.kind}">
            <span class="speaker">Referee{#if block.entry.kind === 'answer'}<span class="ooc-tag">out of character</span>{/if}</span><div class="said"><RefereeText text={block.entry.text} /></div>
          </div>
          {#if unknown.length}
            <details class="row notes">
              <summary class="dim">Harness notes ({unknown.length})</summary>
              {#each unknown as key (key)}
                <div class="tool problem">The Referee linked the rule '{key}', which no rule index holds.</div>
              {/each}
            </details>
          {/if}
        {:else if block.entry.kind === 'mechanics'}
          <div class="row cardrow"><MechanicsCard card={block.entry.card} damage={block.entry.damage} /></div>
        {:else if block.entry.kind === 'round'}
          <div class="row round" role="separator" aria-label="Round {block.entry.round}"><span>Round {block.entry.round}</span></div>
        {:else if block.entry.kind === 'session'}
          {@const card = block.entry.card}
          <div class="row"><div class="session" aria-label="Session {card.session} starts">
            <b>Session {card.session} starts</b>
            {#if card.map}<div>{card.map} · {card.area}</div>{/if}
            {#each card.members as member (member.name)}
              <div class="member">
                <span>{member.name}</span>
                {#if member.hp}<span class="dim">HP {member.hp.value}/{member.hp.max}</span>{/if}
                {#if member.conditions.length}<span class="bad">{member.conditions.join(', ')}</span>{/if}
              </div>
            {/each}
          </div></div>
        {:else if block.entry.kind === 'ooc'}
          <details class="row ooc">
            <summary>Out-of-character note</summary>
            <RefereeText text={block.entry.text} />
          </details>
        {:else if block.entry.kind === 'event' || block.entry.kind === 'error'}
          {@const offer = block.entry.offer}
          <div class="row {block.entry.kind}">
            <div class="said">{block.entry.text}</div>
            {#if offer}
              <button class="offer" disabled={game.control !== null} onclick={() => control(offer.message)}>
                {offer.message === 'compact' && game.control === 'compact' ? 'Compacting…' : offer.label}
              </button>
            {/if}
          </div>
        {/if}
      {:else}
        <div class="dim">
          {cardsOnly ? 'No cards yet.' : 'Click a door or an area to move, or tell the Referee what you do.'}
        </div>
      {/each}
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
      placeholder={ooc ? 'Out of character…' : 'What do you do?'}
      aria-label="Free text for the Referee"
    ></textarea>
    <button
      type="button"
      class="ooc-toggle"
      aria-pressed={ooc}
      title="Out of character: talk to the Referee about the game. Or start the message with //."
      aria-label="Out of character"
      onclick={() => (ooc = !ooc)}
    >OOC</button>
    <button class="primary" type="submit">Send</button>
  </form>
</section>

<style>
  .chat { position: relative; display: flex; flex-direction: column; gap: 8px; height: 100%; }
  .filter { display: flex; gap: 6px; }
  .filter button[aria-pressed='true'] { border-color: var(--accent); background: var(--accent-fill); }
  .lines { flex: 1; }
  .content { display: flex; flex-direction: column; gap: 6px; }
  .turn { display: grid; grid-template-columns: 4.5rem 1fr; gap: 8px; }
  .speaker { font-variant: small-caps; letter-spacing: 0.06em; font-size: 13px; color: var(--dim); text-align: right; padding-top: 1px; }
  .said { white-space: pre-wrap; min-width: 0; }
  .narration .said { font-family: var(--font-story); font-size: var(--story-size); line-height: 1.5; }
  .player .said { color: var(--accent); font-style: italic; border-left: 2px solid var(--accent); padding-left: 8px; }
  .ooc-tag { display: block; font-size: 11px; line-height: 1.1; }
  .ooc-player .said, .answer .said { color: var(--dim); font-style: normal; border-left: 2px dashed var(--dim); padding-left: 8px; }
  .status .said { color: var(--dim); font-style: italic; }
  .status, .tool, .event, .busy, .ooc, .notes { font-size: 13px; color: var(--dim); }
  .event, .error, .notes, .ooc, .cardrow { margin-left: calc(4.5rem + 8px); }
  .notes summary, .ooc summary { cursor: pointer; }
  .tool::before { content: '⚙ '; }
  .tool.denied, .tool.problem, .error { color: var(--bad); }
  .round { display: flex; align-items: center; gap: 8px; margin-top: 6px; font-size: 12px; font-variant: small-caps; letter-spacing: 0.08em; color: var(--dim); }
  .round::before, .round::after { content: ''; flex: 1; border-top: 1px solid var(--edge); }
  .session { border: 1px solid var(--accent); border-radius: var(--radius-s); padding: 4px 6px; font-size: 13px; }
  .session .member { display: flex; gap: 8px; }
  .session .bad { color: var(--bad); }
  .tag { margin-left: 6px; font-variant: small-caps; }
  .offer { margin-top: 4px; }
  .offer:disabled { opacity: 0.5; cursor: default; }
  .error .offer { border-color: var(--bad); }
  .jump { position: absolute; right: 12px; bottom: 56px; border-color: var(--accent); }
  form { display: flex; gap: 6px; align-items: flex-end; }
  .ooc-toggle[aria-pressed='true'] { border-color: var(--accent); background: var(--accent-fill); }
  textarea { flex: 1; min-width: 0; resize: none; max-height: 9em; overflow-y: auto; line-height: 1.4; }
</style>
