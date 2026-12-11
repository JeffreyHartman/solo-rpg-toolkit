<!-- PROTOTYPE (#108), never merge. The Ledger design: the chat as the Referee's logbook. The margin counts the dungeon turns, each roll is one ruled row, and a round of combat is one score table with a row for each fighter. A click on a row shows its numbers. -->
<script lang="ts">
  import type { JudgmentCall } from '@solo-rpg/shared/protocol'
  import Cite from './Cite.svelte'
  import HarnessNotes from './HarnessNotes.svelte'
  import JudgmentAnswer from './JudgmentAnswer.svelte'
  import Prose from './Prose.svelte'
  import { hpShare, segments, type Strike, type Turn } from './model'
  import { control, game } from '../socket.svelte'

  let { turns, judgments }: { turns: Turn[]; judgments: JudgmentCall[] } = $props()

  let open = $state<Record<string, boolean>>({})

  /** The points of a star with `n` tips around (6, 6). */
  function star(n: number, outer: number, inner: number): string {
    const points: string[] = []
    for (let i = 0; i < n * 2; i++) {
      const r = i % 2 ? inner : outer
      const a = (Math.PI * i) / n - Math.PI / 2
      points.push(`${(6 + r * Math.cos(a)).toFixed(2)},${(6 + r * Math.sin(a)).toFixed(2)}`)
    }
    return points.join(' ')
  }
  const BURST = star(8, 5.8, 2.7)

  const word = (strike: Strike): string => (strike.crit ? 'Nat 20' : strike.fumble ? 'Nat 1' : strike.hit ? 'Hit' : 'Miss')
  const span = (list: number[]): string => (list.length > 1 ? `${list[0]}–${list.at(-1)}` : `${list[0] ?? ''}`)
</script>

{#snippet tick(list: number[])}
  <span class="rail">{#if list.length}<span class="tick" title="Dungeon turn {span(list)}">{span(list)}</span>{/if}</span>
{/snippet}

{#snippet stamp(strike: Strike)}
  <svg class="stamp" viewBox="0 0 12 12" aria-hidden="true">
    {#if strike.crit}<polygon class="ink" points={BURST} />
    {:else if strike.fumble}<circle cx="6" cy="6" r="4.4" /><path d="M2.9 9.100l6.200-6.200" />
    {:else if strike.hit}<circle class="ink" cx="6" cy="6" r="4.400" />
    {:else}<circle cx="6" cy="6" r="4.400" />{/if}
  </svg>
{/snippet}

<div class="ledger">
  {#each turns as turn, t (t)}
    <section class="turn" data-turn={t}>
      {#if turn.player}
        <div class="row"><span class="rail you-mark" aria-hidden="true">›</span><p class="body you">{turn.player}</p></div>
      {/if}
      {#each segments(turn.items) as segment, s (s)}
        {#if 'combat' in segment}
          <div class="row">
            <span class="rail"></span>
            <div class="body score">
              {#each segment.combat as item, i (i)}
                {@const key = `${t}.${s}.${i}`}
                {#if item.kind === 'round'}
                  <div class="round" role="separator" aria-label="Round {item.round}">
                    <b>Round {item.round}</b>
                    {#if item.initiative}
                      <span class="init">
                        initiative: party {item.initiative.party}, monsters {item.initiative.foes}
                      </span>
                    {/if}
                  </div>
                  <div class="heads" aria-hidden="true"><span>attack</span><span>throw</span><span>result</span><span>damage</span></div>
                {:else if item.kind === 'phase'}
                  <div class="phase {item.side}">{item.side === 'party' ? 'The party acts' : 'The monsters act'}</div>
                {:else if item.kind === 'deed'}
                  <div class="deed {item.side}"><b>{item.actor}</b> {item.text}</div>
                {:else}
                  <button class="strike {item.side} tone-{item.card.tone}" class:crit={item.crit} aria-expanded={!!open[key]}
                    data-strike={item.crit ? 'crit' : item.down ? 'down' : item.hit ? 'hit' : 'miss'}
                    onclick={() => (open[key] = !open[key])}>
                    <span class="who">
                      <b>{item.actor}</b>
                      <span class="target" class:down={item.down}>› {item.target}{item.down ? ' †' : ''}</span>
                    </span>
                    <span class="throw"><b>{item.total}</b><small>{item.need === null ? '' : `vs ${item.need}`}</small></span>
                    <span class="result">{@render stamp(item)}<span>{word(item)}</span></span>
                    <span class="dmg">
                      {#if item.damage}
                        <b>−{item.damage.amount}</b>
                        {#if item.down}
                          <small class="gone">{item.side === 'party' ? 'slain' : 'down'}</small>
                        {:else if item.hp}
                          <small>{item.hp.value}{item.hp.max ? ` of ${item.hp.max}` : ''} left</small>
                        {/if}
                        {#if item.hp && hpShare(item.hp) !== null}
                          <span class="bar"><span style="width:{hpShare(item.hp)! * 100}%"></span></span>
                        {/if}
                      {:else}
                        <span class="none">—</span>
                      {/if}
                    </span>
                  </button>
                  {#if open[key]}
                    <div class="detail {item.side}">
                      {#if item.intent}<p>The Referee: {item.actor} {item.intent.action}. <i>{item.intent.reason}</i></p>{/if}
                      <p>{item.card.detail}{item.card.target?.source ? ` (${item.card.target.source})` : ''}</p>
                      {#if item.damage}<p>Damage {item.damage.rolled} = {item.damage.amount}</p>{/if}
                      <p><Cite cite={item.card.cite} /></p>
                    </div>
                  {/if}
                {/if}
              {/each}
            </div>
          </div>
        {:else}
          {@const item = segment.item}
          {@const key = `${t}.${s}`}
          {#if item.kind === 'narration'}
            <div class="row"><span class="rail"></span><p class="body story" class:aside={item.aside}><Prose text={item.text} /></p></div>
          {:else if item.kind === 'check' && item.quiet}
            <div class="row">{@render tick(item.turns)}<p class="body quiet">{item.label}: {item.card.total}. {item.card.outcome_label}.</p></div>
          {:else if item.kind === 'check'}
            <div class="row">
              {@render tick(item.turns)}
              <div class="body">
                <button class="check tone-{item.card.tone}" class:plain={!item.card.rolls.length} aria-expanded={!!open[key]} data-check={item.card.procedure}
                  onclick={() => (open[key] = !open[key])}>
                  <span class="who"><b>{item.label}</b></span>
                  {#if item.card.rolls.length}
                    <span class="throw"><b>{item.card.total}</b><small>{item.card.dice}</small></span>
                    <span class="verdict"><b>{item.card.outcome_label}</b><small>{item.needs}</small></span>
                  {:else}
                    <span class="verdict edit"><small>{item.card.outcome_label}</small></span>
                  {/if}
                </button>
                {#each item.follow as line (line)}<p class="follow">{line}</p>{/each}
                {#if open[key]}
                  <div class="detail">
                    {#if item.card.reason}<p><i>{item.card.reason}</i></p>{/if}
                    {#if item.card.detail}<p>{item.card.detail}{item.card.target?.source ? ` (${item.card.target.source})` : ''}</p>{/if}
                    <p><Cite cite={item.card.cite} /></p>
                  </div>
                {/if}
              </div>
            </div>
          {:else if item.kind === 'travel'}
            <div class="row">
              {@render tick(item.turns)}
              <p class="body travel">
                {#each item.areas as area, a (a)}{#if a}<span class="to" aria-hidden="true"> → </span>{/if}<span class="area">{area}</span>{/each}
                {#if !item.areas.length}{item.text}{/if}
                {#each item.revealed as area (area)}<span class="new" title="{area} is new on the map">new area</span>{/each}
              </p>
            </div>
          {:else if item.kind === 'note'}
            <div class="row">{@render tick(item.turns)}<p class="body note tone-{item.tone ?? 'none'}">{item.text}</p></div>
          {:else if item.kind === 'fight'}
            <div class="row">
              <span class="rail"></span>
              <p class="body fight">
                {#if item.state === 'start'}The fight begins:{:else if item.state === 'end'}{item.text}{/if}
                {#each item.foes as foe, f (foe.label)}{f ? ', ' : ''}<span class="foe">{foe.label}</span> <span class="num">({foe.hp} HP)</span>{/each}{#if item.state === 'join'}{item.foes.length > 1 ? ' join' : ' joins'} the fight.{:else if item.foes.length}.{/if}
              </p>
            </div>
          {:else if item.kind === 'ruling'}
            <div class="row">
              <span class="rail"></span>
              <div class="body ruling" data-ruling>
                <p class="question">{item.question}</p>
                <p><span class="label">Ruling</span> <b class="answer">{item.answer}</b> <span class="by">{item.by === 'player' ? 'your call' : 'the Referee decided'}</span></p>
              </div>
            </div>
          {:else if item.kind === 'session'}
            <div class="row">
              <span class="rail"></span>
              <div class="body session" aria-label="Session {item.card.session} starts">
                <p class="title"><b>Session {item.card.session}</b>{#if item.card.map}<span>{item.card.map}, {item.card.area}</span>{/if}</p>
                <div class="muster">
                  {#each item.card.members as member (member.name)}
                    <span>{member.name}</span>
                    <span class="num">{#if member.hp}{member.hp.value} of {member.hp.max} HP{/if}</span>
                    <span class="bad">{member.conditions.join(', ')}</span>
                  {/each}
                </div>
              </div>
            </div>
          {:else if item.kind === 'tools'}
            <div class="row"><span class="rail"></span><div class="body"><HarnessNotes tools={item.tools} /></div></div>
          {:else if item.kind === 'ooc'}
            <div class="row"><span class="rail"></span><details class="body note"><summary>Out-of-character note</summary>{item.text}</details></div>
          {:else if item.kind === 'error'}
            {@const offer = item.offer}
            <div class="row">
              <span class="rail"></span>
              <div class="body note tone-bad">
                {item.text}
                {#if offer}<button class="offer" disabled={game.control !== null} onclick={() => control(offer.message)}>{offer.label}</button>{/if}
              </div>
            </div>
          {/if}
        {/if}
      {/each}
    </section>
  {/each}
  {#each judgments as judgment (judgment.id)}
    <div class="row">
      <span class="rail ask-mark" aria-hidden="true">?</span>
      <article class="body ask" data-judgment>
        <p class="label">The Referee needs a ruling</p>
        <p class="question">{judgment.question}</p>
        <p>The Referee suggests <b class="answer">{judgment.suggestion}</b>.</p>
        {#if judgment.reason}<p class="reason">{judgment.reason}</p>{/if}
        <JudgmentAnswer {judgment} />
      </article>
    </div>
  {/each}
</div>

<style>
  .ledger { --columns: minmax(0, 1fr) 38px 60px 66px; --party: var(--accent); --foes: var(--map-monster); font-size: 14px; line-height: 1.35; font-variant-numeric: lining-nums tabular-nums; }
  .row { display: grid; grid-template-columns: 26px minmax(0, 1fr); }
  .rail { text-align: right; padding: 4px 6px 0 0; font-size: 11.5px; color: var(--dim); position: relative; }
  .body { margin: 0; border-left: 1px solid var(--edge); padding: 4px 0 4px 10px; min-width: 0; }
  .turn + .turn > .row:first-child > .body { padding-top: 16px; }
  .turn + .turn > .row:first-child > .rail { padding-top: 16px; }
  .tick { display: inline-block; white-space: nowrap; }
  .tick::after { content: ''; position: absolute; right: -3px; margin-top: 8px; width: 6px; border-top: 1px solid var(--dim); }

  .you-mark { color: var(--accent); font-size: 17px; line-height: 1.15; font-weight: 700; }
  .you { color: var(--accent); font-weight: 600; font-size: 15px; }
  .story { font-family: var(--font-story); font-size: var(--story-size); line-height: 1.55; white-space: pre-wrap; font-variant-numeric: normal; }
  .story.aside { color: var(--dim); font-style: italic; font-size: 14px; }

  .tone-good { --tone: var(--good); }
  .tone-mixed { --tone: var(--mixed); }
  .tone-bad { --tone: var(--bad); }

  .score { padding-top: 6px; padding-bottom: 6px; }
  .round {
    display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-top: 8px; padding: 5px 0 3px;
    border-top: 3px double var(--ink);
  }
  .round:first-child { margin-top: 0; }
  .round b { font-family: var(--font-story); font-size: 16px; }
  .init { font-size: 12px; color: var(--dim); }
  .heads { display: grid; grid-template-columns: var(--columns); column-gap: 6px; align-items: center; }
  .heads { font-size: 11px; color: var(--dim); padding: 0 0 2px 7px; border-bottom: 1px solid var(--edge); }
  .heads span:nth-child(n + 2) { text-align: center; }
  .phase { font-size: 12px; color: var(--dim); padding: 5px 0 2px 7px; border-left: 3px solid var(--side); }
  .party { --side: var(--party); }
  .foes { --side: var(--foes); }
  .phase::first-letter { color: var(--side); }

  .strike, .check {
    all: unset; box-sizing: border-box; display: grid; grid-template-columns: var(--columns); column-gap: 6px; align-items: center;
    width: 100%; cursor: pointer; padding: 4px 0 4px 7px;
    border-bottom: 1px solid color-mix(in srgb, var(--edge) 60%, transparent);
  }
  .strike { border-left: 3px solid var(--side); }
  .strike:hover, .check:hover { background: color-mix(in srgb, var(--raise) 70%, transparent); }
  .strike:focus-visible, .check:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  .strike.crit { background: color-mix(in srgb, var(--tone) 13%, transparent); }
  .who { display: flex; flex-direction: column; min-width: 0; }
  .who b { font-weight: 700; overflow-wrap: anywhere; }
  .target { color: var(--dim); font-size: 13px; }
  .target.down { text-decoration: line-through; text-decoration-thickness: 1px; }
  .throw, .dmg, .verdict { display: flex; flex-direction: column; align-items: center; text-align: center; }
  .throw b, .dmg b { font-size: 19px; line-height: 1.1; font-weight: 700; }
  small { font-size: 11px; color: var(--dim); line-height: 1.2; }
  .result { display: flex; align-items: center; gap: 4px; color: var(--tone); font-weight: 700; font-size: 13px; white-space: nowrap; }
  .stamp { width: 13px; height: 13px; flex: none; fill: none; stroke: var(--tone); stroke-width: 1.3; }
  .stamp .ink { fill: var(--tone); stroke: none; }
  .dmg b { color: var(--tone); }
  .dmg .gone { color: var(--tone); font-weight: 700; }
  .none { color: var(--dim); }
  .bar { display: block; width: 44px; height: 3px; margin-top: 2px; background: color-mix(in srgb, var(--dim) 35%, transparent); }
  .bar span { display: block; height: 100%; background: var(--tone); }
  .deed { padding: 5px 0 5px 7px; border-left: 3px solid var(--side); border-bottom: 1px solid color-mix(in srgb, var(--edge) 60%, transparent); font-style: italic; }
  .deed b { font-style: normal; }

  .check { border-top: 1px solid color-mix(in srgb, var(--edge) 60%, transparent); padding-left: 0; }
  .check .verdict { grid-column: span 2; align-items: flex-start; text-align: left; }
  .check .verdict b { color: var(--tone); font-size: 13.5px; }
  .check.plain { grid-template-columns: minmax(0, 1fr) auto; }
  .check.plain .verdict { grid-column: auto; }
  .check.plain .who b { font-weight: 400; }
  .follow { margin: 2px 0 0; padding-left: 14px; text-indent: -14px; font-size: 13px; }
  .follow::before { content: '↳ '; color: var(--dim); }
  .detail { font-size: 12px; color: var(--dim); padding: 4px 0 6px 10px; border-bottom: 1px solid color-mix(in srgb, var(--edge) 60%, transparent); }
  .detail.party, .detail.foes { border-left: 3px solid var(--side); }
  .detail p { margin: 0 0 2px; }

  .quiet, .note { font-size: 12.5px; color: var(--dim); }
  .note.tone-bad, .note.tone-mixed { color: var(--tone); }
  .travel .area { font-weight: 600; }
  .travel .to { color: var(--dim); }
  .new { margin-left: 8px; font-size: 11.5px; color: var(--accent); border: 1px solid var(--accent); padding: 0 5px; white-space: nowrap; }
  .fight { font-size: 13px; }
  .fight .foe { font-weight: 600; }
  .num { color: var(--dim); }

  .ruling { margin: 4px 0; }
  .ruling p, .ask p { margin: 0; }
  .ruling .question { color: var(--dim); font-size: 13px; }
  .label { font-size: 12px; color: var(--dim); }
  .answer { color: var(--accent); }
  .by { font-size: 12px; color: var(--dim); }
  .ask-mark { color: var(--accent); font-weight: 700; font-size: 16px; padding-top: 12px; }
  .ask { display: flex; flex-direction: column; gap: 5px; margin-top: 8px; padding: 8px 0 8px 10px; border-top: 3px double var(--accent); border-bottom: 3px double var(--accent); }
  .ask .question { font-weight: 700; font-size: 15px; }
  .ask .reason { font-style: italic; font-size: 13px; color: var(--dim); }

  .session .title { margin: 0 0 4px; display: flex; gap: 8px; align-items: baseline; border-bottom: 3px double var(--ink); padding-bottom: 3px; }
  .session .title b { font-family: var(--font-story); font-size: 17px; }
  .session .title span { color: var(--dim); font-size: 13px; }
  .muster { display: grid; grid-template-columns: auto auto 1fr; gap: 1px 12px; font-size: 13px; }
  .bad { color: var(--bad); }
  .offer { margin-left: 8px; border-color: var(--bad); }
</style>
