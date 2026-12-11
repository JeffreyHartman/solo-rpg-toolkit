<!-- PROTOTYPE (#108), never merge. The Marginalia design: a turn is a page of story. The player's line and the narration come first, and the rolls of the turn stand under them as short sentences, like the notes at the foot of a page. A round that is not among the last turns folds into one line of marks. A click on a sentence shows its numbers. -->
<script lang="ts">
  import type { JudgmentCall } from '@solo-rpg/shared/protocol'
  import Cite from './Cite.svelte'
  import Glyph from './Glyph.svelte'
  import HarnessNotes from './HarnessNotes.svelte'
  import JudgmentAnswer from './JudgmentAnswer.svelte'
  import Prose from './Prose.svelte'
  import { hpShare, type Item, type Strike, type Turn } from './model'
  import { control, game } from '../socket.svelte'

  let { turns, judgments }: { turns: Turn[]; judgments: JudgmentCall[] } = $props()

  /** A round folds by default when it is older than this many turns. */
  const OPEN_TURNS = 3

  type Round = Extract<Item, { kind: 'round' }>
  type Note = Exclude<Item, { kind: 'narration' | 'round' | 'phase' }>
  interface Block {
    head: Round | null
    lines: Note[]
  }

  let toggled = $state<Record<string, boolean>>({})
  let open = $state<Record<string, boolean>>({})

  let opening = $derived(turns.findIndex((turn) => turn.items.some((item) => item.kind === 'narration')))

  const story = (turn: Turn) => turn.items.filter((item) => item.kind === 'narration')

  /** The rolls and events of a turn, split at each round header. */
  function blocks(turn: Turn): Block[] {
    const out: Block[] = []
    for (const item of turn.items) {
      if (item.kind === 'narration' || item.kind === 'phase') continue
      if (item.kind === 'round') out.push({ head: item, lines: [] })
      else if (out.length) out.at(-1)!.lines.push(item)
      else out.push({ head: null, lines: [item] })
    }
    return out.filter((block) => block.head || block.lines.length)
  }

  const strikes = (block: Block): Strike[] => block.lines.filter((line) => line.kind === 'strike')
  const isFight = (line: Note): boolean => line.kind === 'strike' || line.kind === 'deed'

  function folded(t: number, b: number): boolean {
    const byDefault = t < turns.length - OPEN_TURNS
    return toggled[`${t}.${b}`] ? !byDefault : byDefault
  }

  /** What a folded round cost each side: "goblin m1 slain, Wren −3". */
  function toll(block: Block): string {
    return strikes(block)
      .filter((s) => s.down || (s.side === 'foes' && s.damage))
      .map((s) => (s.down ? `${s.target} ${s.side === 'party' ? 'slain' : 'down'}` : `${s.target} −${s.damage!.amount}`))
      .join(', ')
  }

  const cap = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)
  const span = (list: number[]): string => (list.length > 1 ? `turns ${list[0]} to ${list.at(-1)}` : `turn ${list[0]}`)

  function star(n: number, outer: number, inner: number): string {
    const points: string[] = []
    for (let i = 0; i < n * 2; i++) {
      const r = i % 2 ? inner : outer
      const a = (Math.PI * i) / n - Math.PI / 2
      points.push(`${(5 + r * Math.cos(a)).toFixed(2)},${(5 + r * Math.sin(a)).toFixed(2)}`)
    }
    return points.join(' ')
  }
  const STAR = star(6, 4.8, 2.2)
</script>

{#snippet pip(strike: Strike)}
  <svg class="pip {strike.side}" viewBox="0 0 10 10" aria-hidden="true">
    {#if strike.crit}<polygon class="ink" points={STAR} />
    {:else if strike.hit}<circle class="ink" cx="5" cy="5" r="3.600" />
    {:else}<circle cx="5" cy="5" r="3.200" />{/if}
  </svg>{#if strike.down}<span class="dead {strike.side}">†</span>{/if}
{/snippet}

<div class="marginalia">
  {#each turns as turn, t (t)}
    <section class="turn" class:opening={t === opening} data-turn={t}>
      {#if turn.player}<p class="said">{turn.player}</p>{/if}
      {#each story(turn) as item, n (n)}
        <p class="story" class:aside={item.aside}><Prose text={item.text} /></p>
      {/each}
      {#each blocks(turn) as block, b (b)}
        {@const shut = !!block.head && folded(t, b)}
        <div class="notes" class:first={b === 0} class:plain={!turn.player && !story(turn).length}>
          {#if block.head}
            <button class="round" aria-expanded={!shut} data-round={block.head.round} onclick={() => (toggled[`${t}.${b}`] = !toggled[`${t}.${b}`])}>
              <b>Round {block.head.round}</b>
              {#if block.head.initiative}
                <span class="init">{block.head.initiative.first === 'party' ? 'the party first' : 'the monsters first'}, {Math.max(block.head.initiative.party, block.head.initiative.foes)} to {Math.min(block.head.initiative.party, block.head.initiative.foes)}</span>
              {/if}
              <span class="pips">{#each strikes(block) as strike, k (k)}{@render pip(strike)}{/each}</span>
            </button>
            {#if shut && toll(block)}<p class="toll">{toll(block)}</p>{/if}
          {/if}
          {#each block.lines as line, l (l)}
            {@const key = `${t}.${b}.${l}`}
            {#if shut && isFight(line)}
              <!-- folded into the marks of the round -->
            {:else if line.kind === 'strike'}
              <button class="gloss strike {line.side} tone-{line.card.tone}" aria-expanded={!!open[key]}
                data-strike={line.crit ? 'crit' : line.down ? 'down' : line.hit ? 'hit' : 'miss'} onclick={() => (open[key] = !open[key])}>
                <span class="mark"><Glyph name="sword" size={15} /></span>
                <span class="text">
                  <b>{cap(line.actor)}</b>
                  <span class="verb">{line.hit ? 'hits' : 'misses'}</span>
                  {line.target}{#if line.crit}&nbsp;with a <span class="verb">natural 20</span>{:else if line.fumble}&nbsp;with a <span class="verb">natural 1</span>{/if},
                  <span class="num">{line.total}{line.need === null ? '' : ` against ${line.need}`}</span>{#if line.damage}, for <b class="verb">{line.damage.amount}</b>{/if}.
                  {#if line.down}
                    <span class="after">{cap(line.target)} is {line.side === 'party' ? 'slain' : 'down'}.</span>
                  {:else if line.hp}
                    <span class="after">{cap(line.target)} has {line.hp.value}{line.hp.max ? ` of ${line.hp.max}` : ' HP'}
                      <span class="tail">left.{#if hpShare(line.hp) !== null}<span class="bar"><span style="width:{hpShare(line.hp)! * 100}%"></span></span>{/if}</span></span>
                  {/if}
                </span>
              </button>
              {#if open[key]}
                <div class="detail">
                  {#if line.intent}<p>The Referee: {line.actor} {line.intent.action}. <i>{line.intent.reason}</i></p>{/if}
                  <p>{line.card.detail}{line.card.target?.source ? ` (${line.card.target.source})` : ''}</p>
                  {#if line.damage}<p>Damage {line.damage.rolled} = {line.damage.amount}</p>{/if}
                  <p><Cite cite={line.card.cite} /></p>
                </div>
              {/if}
            {:else if line.kind === 'deed'}
              <p class="gloss {line.side}"><span class="mark"><Glyph name="deed" size={15} /></span><span class="text"><b>{cap(line.actor)}</b> {line.text}.</span></p>
            {:else if line.kind === 'check' && line.quiet}
              <p class="gloss quiet"><span class="mark"><Glyph name={line.icon} size={15} /></span><span class="text">{line.label}: {line.card.total}. {line.card.outcome_label}.</span></p>
            {:else if line.kind === 'check'}
              <button class="gloss check tone-{line.card.tone}" aria-expanded={!!open[key]} data-check={line.card.procedure} onclick={() => (open[key] = !open[key])}>
                <span class="mark"><Glyph name={line.icon} size={15} /></span>
                <span class="text">
                  <b>{line.label}</b>{#if line.card.rolls.length}: <span class="num">{line.card.total} on {line.card.dice}{line.needs ? `, ${line.needs}` : ''}</span>.{#if line.card.procedure !== 'edit'}{' '}<span class="verb">{line.card.outcome_label}.</span>{/if}{:else}.{/if}
                  {#each line.follow as follow (follow)}{' '}<span class="after">{follow}</span>{/each}
                  {#if line.turns.length}<span class="when">{span(line.turns)}</span>{/if}
                </span>
              </button>
              {#if open[key]}
                <div class="detail">
                  {#if line.card.reason}<p><i>{line.card.reason}</i></p>{/if}
                  {#if line.card.detail}<p>{line.card.detail}{line.card.target?.source ? ` (${line.card.target.source})` : ''}</p>{/if}
                  <p><Cite cite={line.card.cite} /></p>
                </div>
              {/if}
            {:else if line.kind === 'travel'}
              <p class="gloss travel" data-travel>
                <span class="mark"><Glyph name="route" size={15} /></span>
                <span class="text">
                  {#if line.areas.length}
                    <b>{line.areas[0]}</b> to <b>{line.areas.at(-1)}</b>{#if line.areas.length > 2}&nbsp;by way of {line.areas.slice(1, -1).join(', ')}{/if}{#if line.revealed.length}, a new area{/if}.
                  {:else}{line.text}{/if}
                  {#if line.turns.length}<span class="when">{span(line.turns)}</span>{/if}
                </span>
              </p>
            {:else if line.kind === 'note'}
              <p class="gloss note tone-{line.tone ?? 'none'}">
                <span class="mark"><Glyph name={line.icon} size={15} /></span>
                <span class="text">{line.text}{#if line.turns.length}<span class="when">{span(line.turns)}</span>{/if}</span>
              </p>
            {:else if line.kind === 'fight'}
              <p class="gloss fight">
                <span class="mark"><Glyph name="foe" size={15} /></span>
                <span class="text">
                  {#if line.foes.length}
                    {line.state === 'start' ? 'The fight begins against' : 'Into the fight:'}
                    {#each line.foes as foe, f (foe.label)}{f ? ', ' : ' '}<b>{foe.label}</b> <span class="num">({foe.hp} HP)</span>{/each}.
                  {:else}{line.text}{/if}
                </span>
              </p>
            {:else if line.kind === 'ruling'}
              <p class="gloss ruling" data-ruling>
                <span class="mark"><Glyph name="scales" size={15} /></span>
                <span class="text">{line.question}{' '}<b class="answer">{line.answer}</b>, {line.by === 'player' ? 'by your call' : 'the Referee decided'}.</span>
              </p>
            {:else if line.kind === 'session'}
              <header class="chapter" aria-label="Session {line.card.session} starts">
                <p class="number">Session {line.card.session}</p>
                {#if line.card.map}<p class="place">{line.card.map}, {line.card.area}</p>{/if}
                <p class="party">
                  {#each line.card.members as member, m (member.name)}{m ? ', ' : ''}<b>{member.name}</b>{#if member.hp}&nbsp;{member.hp.value} of {member.hp.max}{/if}{#if member.conditions.length}&nbsp;<span class="bad">({member.conditions.join(', ')})</span>{/if}{/each}
                </p>
              </header>
            {:else if line.kind === 'tools'}
              <HarnessNotes tools={line.tools} />
            {:else if line.kind === 'ooc'}
              <details class="gloss note"><summary>Out-of-character note</summary>{line.text}</details>
            {:else if line.kind === 'error'}
              {@const offer = line.offer}
              <p class="gloss note tone-bad">
                <span class="mark"></span>
                <span class="text">{line.text}{#if offer}<button class="offer" disabled={game.control !== null} onclick={() => control(offer.message)}>{offer.label}</button>{/if}</span>
              </p>
            {/if}
          {/each}
        </div>
      {/each}
    </section>
  {/each}
  {#each judgments as judgment (judgment.id)}
    <aside class="ask" data-judgment>
      <p class="lead"><Glyph name="scales" size={17} /> The Referee asks</p>
      <p class="question">{judgment.question}</p>
      <p class="reason">{judgment.reason} The Referee suggests <b>{judgment.suggestion}</b>.</p>
      <JudgmentAnswer {judgment} mark="☞" />
    </aside>
  {/each}
</div>

<style>
  .marginalia { --party: var(--accent); --foes: var(--map-monster); display: flex; flex-direction: column; gap: 22px; padding: 2px 4px 0 6px; }
  .turn { display: flex; flex-direction: column; gap: 8px; }
  p { margin: 0; }
  .party { --side: var(--party); }
  .foes { --side: var(--foes); }
  .tone-good { --tone: var(--good); }
  .tone-mixed { --tone: var(--mixed); }
  .tone-bad { --tone: var(--bad); }

  .said { font-family: var(--font-story); font-style: italic; font-size: calc(var(--story-size) + 1.500px); line-height: 1.4; color: var(--accent); padding-left: 20px; position: relative; }
  .said::before { content: '»'; position: absolute; left: 0; top: -0.050em; font-style: normal; font-weight: 700; }
  .story { font-family: var(--font-story); font-size: calc(var(--story-size) + 0.500px); line-height: 1.62; white-space: pre-wrap; hanging-punctuation: first; }
  .story.aside { color: var(--dim); font-style: italic; font-size: 14.500px; }
  .opening .story:not(.aside)::first-letter { font-size: 3.050em; line-height: 0.82; float: left; padding: 0.060em 0.080em 0 0; color: var(--accent); font-weight: 700; }

  .notes { display: flex; flex-direction: column; gap: 3px; font-size: 13.500px; line-height: 1.4; font-variant-numeric: lining-nums tabular-nums; }
  .notes.first:not(.plain)::before { content: ''; width: 76px; border-top: 1px solid var(--dim); margin: 4px 0 5px; }
  .gloss { all: unset; box-sizing: border-box; display: grid; grid-template-columns: 22px minmax(0, 1fr); width: 100%; color: var(--ink); }
  button.gloss { cursor: pointer; }
  button.gloss:hover .text { text-decoration: underline dotted var(--dim); text-underline-offset: 3px; }
  button.gloss:focus-visible, .round:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  .mark { color: var(--side, var(--dim)); padding-top: 1px; }
  .check .mark, .note .mark { color: var(--tone, var(--dim)); }
  .verb { color: var(--tone); font-weight: 700; }
  .num { color: var(--dim); }
  .after { color: var(--dim); }
  .tail { white-space: nowrap; }
  .when { float: right; margin-left: 8px; font-size: 11.500px; color: var(--dim); }
  .quiet, .note { color: var(--dim); font-size: 12.500px; }
  .note.tone-bad .text, .note.tone-mixed .text { color: var(--tone); }
  .answer { color: var(--accent); }
  .bar { display: inline-block; width: 36px; height: 4px; margin-left: 4px; vertical-align: 2px; background: color-mix(in srgb, var(--dim) 35%, transparent); }
  .bar span { display: block; height: 100%; background: var(--tone); }
  .detail { margin: 0 0 4px 22px; padding-left: 8px; border-left: 1px solid var(--edge); font-size: 12px; color: var(--dim); }
  .detail p { margin: 0 0 2px; }

  .round {
    all: unset; box-sizing: border-box; display: flex; align-items: center; gap: 8px; width: 100%; cursor: pointer; margin-top: 5px; padding: 2px 0;
    border-bottom: 1px solid var(--edge);
  }
  .round b { font-family: var(--font-story); font-size: 15px; }
  .init { font-size: 12px; color: var(--dim); font-style: italic; }
  .pips { margin-left: auto; display: flex; align-items: center; gap: 2px; }
  .pip { width: 11px; height: 11px; fill: none; stroke: var(--side); stroke-width: 1.200; }
  .pip .ink { fill: var(--side); stroke: none; }
  .dead { color: var(--side); font-size: 13px; line-height: 11px; margin: 0 1px 0 -1px; }
  .toll { font-size: 12.500px; color: var(--dim); padding-left: 22px; }

  .chapter { text-align: center; padding: 6px 0 2px; }
  .chapter .number { font-family: var(--font-story); font-size: 24px; font-weight: 700; line-height: 1.2; }
  .chapter .place { font-family: var(--font-story); font-style: italic; color: var(--dim); }
  .chapter .party { margin-top: 4px; font-size: 13px; color: var(--dim); }
  .chapter .party b { color: var(--ink); }
  .chapter::after { content: ''; display: block; width: 76px; margin: 8px auto 0; border-top: 3px double var(--dim); }
  .bad { color: var(--bad); }

  .ask { margin-top: -4px; padding: 4px 0 4px 14px; border-left: 3px double var(--accent); display: flex; flex-direction: column; gap: 6px; }
  .lead { font-size: 13px; color: var(--accent); font-weight: 700; }
  .question { font-family: var(--font-story); font-style: italic; font-size: calc(var(--story-size) + 2px); line-height: 1.35; }
  .reason { font-size: 13.500px; color: var(--dim); }
  .reason b { color: var(--ink); }
  .offer { margin-left: 8px; border-color: var(--bad); }
</style>
