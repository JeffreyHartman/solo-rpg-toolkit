<script lang="ts">
  import { tick } from 'svelte'
  import MechanicsCard from './MechanicsCard.svelte'
  import RuleText from './RuleText.svelte'
  import { linkSegments, unknownKeys } from './ruleLinks'
  import { control, game, say, type ChatEntry } from './socket.svelte'

  const NEAR_BOTTOM = 24

  let draft = $state('')
  let lastSent = ''
  // PROTOTYPE (ticket 131): the out-of-character mode. The toggle keeps it on; the `//` prefix turns it on for one message.
  let ooc = $state(false)
  let oneMessage = false
  let voice = $derived(game.state?.party.members.length === 1 ? `As ${game.state.party.members[0].name}` : 'In character')

  $effect(() => {
    if (!draft.startsWith('//')) return
    draft = draft.slice(2).trimStart()
    if (!ooc) oneMessage = true
    ooc = true
  })

  /** True when the last player message before block `i` is out of character: the note is then the answer, so it shows open. */
  function answersOoc(i: number): boolean {
    for (let at = i - 1; at >= 0; at--) {
      const block = blocks[at]
      if ('entry' in block && block.entry.kind === 'player') return block.entry.ooc === true
    }
    return false
  }

  function toggleOoc(): void {
    ooc = !ooc
    oneMessage = false
    input?.focus()
  }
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

  // Consecutive tool lines fold into one block of harness notes.
  let blocks = $derived.by(() => {
    const out: Block[] = []
    for (const entry of game.chat) {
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

  function send(): void {
    const text = draft.trim()
    if (!text) return
    say(text, ooc)
    lastSent = text
    draft = ''
    stuck = true
    if (oneMessage) ooc = false
    oneMessage = false
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault()
      send()
    } else if (event.key === 'Backspace' && !draft && ooc && oneMessage) {
      ooc = false
      oneMessage = false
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
          <div class="row turn player" class:aside={block.entry.ooc} class:asked={block.entry.ask}>
            <span class="speaker">You</span>
            <div class="said">{#if block.entry.ooc}<span class="tag-ooc">out of character</span>{/if}{block.entry.text}</div>
          </div>
        {:else if block.entry.kind === 'narration' || block.entry.kind === 'status'}
          {@const segments = linkSegments(block.entry.text, game.rules, game.records)}
          {@const unknown = unknownKeys(segments)}
          <div class="row turn {block.entry.kind}"><span class="speaker">Referee</span><div class="said"><RuleText {segments} /></div></div>
          {#if unknown.length}
            <details class="row notes">
              <summary class="dim">Harness notes ({unknown.length})</summary>
              {#each unknown as key (key)}
                <div class="tool problem">The Referee linked the rule '{key}', which no rule index holds.</div>
              {/each}
            </details>
          {/if}
        {:else if block.entry.kind === 'mechanics'}
          <div class="row cardrow"><MechanicsCard card={block.entry.card} /></div>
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
          <details class="row ooc" open={answersOoc(i)}>
            <summary>Out-of-character note</summary>
            {block.entry.text}
          </details>
        {:else if block.entry.kind === 'error' && block.entry.offer}
          {@const offer = block.entry.offer}
          <div class="row error">
            <div class="said">{block.entry.text}</div>
            <button class="offer" disabled={game.control !== null} onclick={() => control(offer.message)}>{offer.label}</button>
          </div>
        {:else if block.entry.kind === 'event' || block.entry.kind === 'error'}
          <div class="row {block.entry.kind}"><div class="said">{block.entry.text}</div></div>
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
  <form class:stepped={ooc} onsubmit={(event) => { event.preventDefault(); send() }}>
    <div class="voices">
      <button type="button" class="voice" aria-pressed={ooc} onclick={toggleOoc}
        title="Out of character: talk to the Referee about the game, not as your character. You can also start a message with //">
        {ooc ? 'Out of character' : voice}
      </button>
      {#if ooc}<span class="dim">This stays out of the story.</span>{/if}
    </div>
    <textarea
      bind:this={input}
      bind:value={draft}
      {onkeydown}
      rows="1"
      placeholder={ooc ? 'Talk about the game, not in it' : 'What do you do?'}
      aria-label={ooc ? 'Out-of-character message for the Referee' : 'Free text for the Referee'}
    ></textarea>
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
  .offer { margin-top: 4px; border-color: var(--bad); }
  .jump { position: absolute; right: 12px; bottom: 56px; border-color: var(--accent); }
  form { display: flex; flex-wrap: wrap; gap: 6px; align-items: flex-end; }
  textarea { flex: 1; min-width: 0; resize: none; max-height: 9em; overflow-y: auto; line-height: 1.4; }
  .voices { flex: 1 0 100%; display: flex; align-items: baseline; gap: 8px; font-size: 12.5px; }
  .voice { padding: 0 9px; border-radius: 999px; color: var(--dim); white-space: nowrap; }
  .voice[aria-pressed='true'] { color: var(--ink); border-style: dashed; border-color: var(--ink); }
  form.stepped textarea { border-style: dashed; border-color: var(--ink); background: transparent; font-style: normal; }
  .player.aside .said { color: var(--ink); font-style: normal; border-left: 2px dashed var(--dim); }
  .tag-ooc { display: block; font-size: 11.5px; font-variant: small-caps; letter-spacing: 0.06em; color: var(--dim); }
  .player.asked .said { color: var(--dim); border-left-color: var(--mixed); }
</style>
