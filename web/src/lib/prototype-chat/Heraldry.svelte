<!-- PROTOTYPE (#108), never merge. The Heraldry design: each action is one card with a banner for its actor. The party's cards sit at the left and the monsters' cards at the right, so a round reads as an exchange between two sides. A strike card holds the throw, the result, the damage and the hit points of the target. -->
<script lang="ts">
  import type { JudgmentCall, MechanicsCard } from '@solo-rpg/shared/protocol'
  import Cite from './Cite.svelte'
  import Glyph from './Glyph.svelte'
  import HarnessNotes from './HarnessNotes.svelte'
  import JudgmentAnswer from './JudgmentAnswer.svelte'
  import Prose from './Prose.svelte'
  import { resultWord, type Hp, type Side, type Strike, type Turn } from './model'
  import { control, game } from '../socket.svelte'

  let { turns, judgments }: { turns: Turn[]; judgments: JudgmentCall[] } = $props()

  const PIPS: Record<number, [number, number][]> = {
    1: [[5, 5]],
    2: [[2.8, 2.8], [7.2, 7.2]],
    3: [[2.8, 2.8], [5, 5], [7.2, 7.2]],
    4: [[2.8, 2.8], [7.2, 2.8], [2.8, 7.2], [7.2, 7.2]],
    5: [[2.8, 2.8], [7.2, 2.8], [5, 5], [2.8, 7.2], [7.2, 7.2]],
    6: [[2.8, 2.6], [7.2, 2.6], [2.8, 5], [7.2, 5], [2.8, 7.4], [7.2, 7.4]],
  }

  /** The letters on a badge: the first letter of the name, and the number of a monster's id, as in "G2" for "goblin m2". */
  function monogram(name: string): string {
    const id = / m(\d+)$/.exec(name)?.[1] ?? ''
    return name.charAt(0).toUpperCase() + id
  }

  /** The parts of the source of a target number as short tags: "THAC0 19", "STR +2", "AC 5". */
  function traits(card: MechanicsCard): string[] {
    const source = card.target?.source ?? ''
    return source.replace(/^.*?:\s*/, '').split(/,\s*|\s+vs\s+/).filter(Boolean)
  }

  const isD6 = (card: MechanicsCard): boolean => /^1?d6$/.test(card.dice) && card.rolls.length === 1
  const sideOf = (strike: Strike): Side => (strike.side === 'party' ? 'foes' : 'party')
  const lost = (hp: Hp): number => (hp.max && hp.before !== null ? Math.max(0, ((hp.before - hp.value) / hp.max) * 100) : 0)
  const left = (hp: Hp): number => (hp.max ? Math.max(0, (hp.value / hp.max) * 100) : 0)
  const span = (list: number[]): string => (list.length > 1 ? `turns ${list[0]} to ${list.at(-1)}` : `turn ${list[0]}`)
</script>

{#snippet badge(side: Side, name: string, size: number)}
  <svg class="badge {side}" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
    {#if side === 'party'}
      <path d="M3 2.5h18v8.500c0 5.500-4.200 9-9 11-4.800-2-9-5.500-9-11z" />
    {:else}
      <path d="M12 .8l3.400 6.300 7.800 4.900-7.800 4.900-3.400 6.300-3.400-6.300L.8 12l7.800-4.900z" />
    {/if}
    <text x="12" y={side === 'party' ? 14.500 : 15.200} class:long={monogram(name).length > 1}>{monogram(name)}</text>
  </svg>
{/snippet}

{#snippet d6(value: number, filled: boolean)}
  <svg class="d6" class:filled viewBox="0 0 10 10" aria-hidden="true">
    <rect x="0.600" y="0.600" width="8.800" height="8.800" rx="1.800" />
    {#each PIPS[value] ?? [] as [x, y], j (j)}<circle cx={x} cy={y} r="0.950" />{/each}
  </svg>
{/snippet}

{#snippet d20(value: number, mode: 'crit' | 'fumble' | 'plain')}
  <svg class="d20 {mode}" viewBox="0 0 44 44" aria-hidden="true">
    <polygon class="hex" points="22,2 39.300,12 39.300,32 22,42 4.700,32 4.700,12" />
    <path class="facet" d="M22 2L10.500 27.500h23zM4.700 12l5.800 15.500M39.300 12l-5.800 15.500M4.700 32l5.800-4.500M39.300 32l-5.800-4.500M22 42l-11.500-14.500M22 42l11.500-14.500" />
    <text x="22" y="26.500">{value}</text>
  </svg>
{/snippet}

{#snippet hpBar(hp: Hp, name: string, side: Side, down: boolean)}
  <span class="hp {side}" class:down>
    <span class="name">{name}</span>
    {#if hp.max}
      <span class="bar" role="img" aria-label="{hp.value} of {hp.max} hit points">
        <span class="left" style="width:{left(hp)}%"></span><span class="lost" style="width:{lost(hp)}%"></span>
      </span>
    {/if}
    <span class="count">{#if down}{side === 'foes' ? 'slain' : 'down'}{:else}{hp.value}{hp.max ? ` / ${hp.max}` : ' HP left'}{/if}</span>
  </span>
{/snippet}

<div class="heraldry">
  {#each turns as turn, t (t)}
    <section class="turn" data-turn={t}>
      {#if turn.player}<p class="order">{turn.player}</p>{/if}
      {#each turn.items as item, i (i)}
        {#if item.kind === 'narration'}
          <p class="story" class:aside={item.aside}><Prose text={item.text} /></p>
        {:else if item.kind === 'strike'}
          <article class="card strike {item.side} tone-{item.card.tone}" class:crit={item.crit}
            data-strike={item.crit ? 'crit' : item.down ? 'down' : item.hit ? 'hit' : 'miss'}
            aria-label="{item.actor} attacks {item.target}: {resultWord(item)}">
            <header>
              {@render badge(item.side, item.actor, 28)}
              <span class="names"><b>{item.actor}</b> <span class="verb">attacks</span> <b>{item.target}</b></span>
            </header>
            {#if item.intent}<p class="intent">{item.actor} {item.intent.action}.</p>{/if}
            <div class="line">
              {@render d20(item.total, item.crit ? 'crit' : item.fumble ? 'fumble' : 'plain')}
              <span class="math">
                <b>{item.need === null ? 'attack throw' : `against ${item.need}`}</b>
                <small>d20 {item.natural}{item.mods ? `, ${item.mods}` : ''}</small>
              </span>
              <span class="ribbon" class:hollow={!item.hit}>{resultWord(item)}</span>
            </div>
            {#if item.damage}
              <div class="line harm">
                <span class="gem"><b>{item.damage.amount}</b></span>
                <span class="math"><b>damage</b><small>{item.damage.rolled}</small></span>
                {#if item.hp}{@render hpBar(item.hp, item.target, sideOf(item), item.down)}{/if}
              </div>
            {/if}
            <footer>
              <span class="traits">{#each traits(item.card) as trait (trait)}<span>{trait}</span>{/each}</span>
              <Cite cite={item.card.cite} short />
            </footer>
          </article>
        {:else if item.kind === 'deed'}
          <article class="card deed {item.side}">
            <header>
              {@render badge(item.side, item.actor, 28)}
              <span class="names"><b>{item.actor}</b> <span class="verb">{item.text}</span></span>
            </header>
          </article>
        {:else if item.kind === 'round'}
          <div class="round" role="separator" aria-label="Round {item.round}">
            <span class="title">Round {item.round}</span>
            {#if item.initiative}
              <span class="init">
                <span class="party" class:first={item.initiative.first === 'party'}>party {@render d6(item.initiative.party, item.initiative.first === 'party')}</span>
                <span class="foes" class:first={item.initiative.first === 'foes'}>{@render d6(item.initiative.foes, item.initiative.first === 'foes')} monsters</span>
              </span>
              <span class="first">{item.initiative.first === 'party' ? 'The party acts first' : 'The monsters act first'}</span>
            {/if}
          </div>
        {:else if item.kind === 'fight'}
          {#if item.foes.length}
            <article class="card muster">
              <header><Glyph name="sword" size={18} /><span class="names"><b>{item.state === 'start' ? 'The fight begins' : 'More foes join the fight'}</b></span></header>
              <div class="foelist">
                {#each item.foes as foe (foe.label)}
                  <span class="foe">{@render badge('foes', foe.label, 22)}<b>{foe.label}</b><small>{foe.hp} HP</small></span>
                {/each}
              </div>
            </article>
          {:else}
            <p class="strip"><Glyph name="sword" /> {item.text}</p>
          {/if}
        {:else if item.kind === 'check' && item.quiet}
          <p class="strip"><Glyph name={item.icon} /> {item.label}: {item.card.total}. {item.card.outcome_label}.</p>
        {:else if item.kind === 'check'}
          <article class="card check tone-{item.card.tone}" data-check={item.card.procedure}>
            <header>
              <Glyph name={item.icon} size={18} />
              <span class="names"><b>{item.label}</b></span>
              {#if item.turns.length}<span class="when">{span(item.turns)}</span>{:else if item.card.procedure === 'edit'}<span class="when">Referee edit</span>{/if}
            </header>
            {#if item.card.reason}<p class="intent">{item.card.reason}</p>{/if}
            {#if item.card.rolls.length}
              <div class="line">
                {#if isD6(item.card)}{@render d6(item.card.rolls[0], false)}{:else}{@render d20(item.card.total ?? 0, 'plain')}{/if}
                <span class="math"><b>{item.needs || item.card.dice}</b><small>{item.needs ? item.card.dice : ''}{item.card.target?.source ? `, ${item.card.target.source}` : ''}</small></span>
                {#if item.card.procedure !== 'edit'}<span class="ribbon" class:hollow={item.card.tone !== 'good'}>{item.card.outcome_label}</span>{/if}
              </div>
            {/if}
            {#each item.follow as line (line)}<p class="follow">{line}</p>{/each}
            {#if item.card.procedure !== 'edit'}
              <footer><span class="traits"></span><Cite cite={item.card.cite} short /></footer>
            {:else if !item.card.rolls.length && !item.follow.length}
              <span class="pad"></span>
            {/if}
          </article>
        {:else if item.kind === 'travel'}
          <article class="card travel" data-travel>
            <ol class="path">
              {#each item.areas as area, a (a)}
                <li class:end={a === item.areas.length - 1} class:new={item.revealed.includes(area)}>
                  <span class="dot"></span><span class="area">{area}</span>{#if item.revealed.includes(area)}<small>new area</small>{/if}
                </li>
              {/each}
              {#if !item.areas.length}<li class="end"><span class="dot"></span><span class="area">{item.text}</span></li>{/if}
            </ol>
            {#if item.turns.length}<span class="when">{span(item.turns)}</span>{/if}
          </article>
        {:else if item.kind === 'note'}
          <p class="strip tone-{item.tone ?? 'none'}"><Glyph name={item.icon} /> {item.text}{#if item.turns.length} <span class="when">{span(item.turns)}</span>{/if}</p>
        {:else if item.kind === 'ruling'}
          <article class="card ruling" data-ruling>
            <header><Glyph name="scales" size={18} /><span class="names"><b>Ruling</b></span><span class="when">{item.by === 'player' ? 'your call' : 'the Referee decided'}</span></header>
            <p class="question">{item.question}</p>
            <p class="answer"><span class="ribbon">{item.answer}</span></p>
          </article>
        {:else if item.kind === 'session'}
          <article class="card session" aria-label="Session {item.card.session} starts">
            <header><span class="names"><b>Session {item.card.session}</b></span>{#if item.card.map}<span class="when">{item.card.map}, {item.card.area}</span>{/if}</header>
            <div class="roster">
              {#each item.card.members as member (member.name)}
                <span class="member">
                  {@render badge('party', member.name, 22)}
                  {#if member.hp}{@render hpBar({ ...member.hp, before: null }, member.name, 'party', false)}{:else}<b>{member.name}</b>{/if}
                  {#if member.conditions.length}<small class="bad">{member.conditions.join(', ')}</small>{/if}
                </span>
              {/each}
            </div>
          </article>
        {:else if item.kind === 'tools'}
          <HarnessNotes tools={item.tools} />
        {:else if item.kind === 'ooc'}
          <details class="strip"><summary>Out-of-character note</summary>{item.text}</details>
        {:else if item.kind === 'error'}
          {@const offer = item.offer}
          <p class="strip tone-bad">
            {item.text}
            {#if offer}<button class="offer" disabled={game.control !== null} onclick={() => control(offer.message)}>{offer.label}</button>{/if}
          </p>
        {/if}
      {/each}
    </section>
  {/each}
  {#each judgments as judgment (judgment.id)}
    <article class="card ask" data-judgment>
      <header><Glyph name="scales" size={20} /><span class="names"><b>Judgment call</b></span><span class="when">the Referee asks you</span></header>
      <p class="question">{judgment.question}</p>
      <p class="suggest">The Referee suggests <b>{judgment.suggestion}</b>.</p>
      {#if judgment.reason}<p class="reason">{judgment.reason}</p>{/if}
      <div class="answer"><JudgmentAnswer {judgment} /></div>
    </article>
  {/each}
</div>

<style>
  .heraldry {
    --party: var(--accent); --foes: var(--map-monster); --on: var(--panel-solid);
    display: flex; flex-direction: column; gap: 14px; font-size: 14px; line-height: 1.35; font-variant-numeric: lining-nums tabular-nums;
  }
  .turn { display: flex; flex-direction: column; gap: 8px; }
  p { margin: 0; }
  .party { --side: var(--party); }
  .foes { --side: var(--foes); }
  .tone-good { --tone: var(--good); }
  .tone-mixed { --tone: var(--mixed); }
  .tone-bad { --tone: var(--bad); }

  .order {
    padding: 7px 26px 7px 12px; background: var(--accent-fill); border-left: 4px solid var(--accent); font-size: 15px; font-weight: 600;
    clip-path: polygon(0 0, 100% 0, calc(100% - 12px) 50%, 100% 100%, 0 100%);
  }
  .story { font-family: var(--font-story); font-size: var(--story-size); line-height: 1.55; white-space: pre-wrap; font-variant-numeric: normal; padding: 2px 2px; }
  .story.aside { color: var(--dim); font-style: italic; font-size: 14px; }

  .card { --side: var(--edge); border: 1px solid color-mix(in srgb, var(--side) 55%, var(--edge)); border-radius: var(--radius); background: var(--raise); overflow: hidden; }
  .card.party { margin-right: 22px; }
  .card.foes { margin-left: 22px; }
  .card > header {
    display: flex; align-items: center; gap: 8px; padding: 4px 8px; min-height: 34px;
    background: color-mix(in srgb, var(--side) 22%, var(--raise)); border-bottom: 2px solid var(--side);
  }
  .names { flex: 1; min-width: 0; line-height: 1.2; }
  .verb { color: var(--dim); }
  .when { font-size: 11.5px; color: var(--dim); white-space: nowrap; }
  .intent { padding: 5px 10px 0; font-style: italic; font-size: 13px; color: var(--dim); }

  .badge { flex: none; }
  .badge path { fill: var(--side); stroke: color-mix(in srgb, var(--side) 60%, var(--ink)); stroke-width: 1; }
  .badge text { font: 700 11px var(--font-ui); fill: var(--on); text-anchor: middle; }
  .badge text.long { font-size: 9.500px; letter-spacing: -0.300px; }

  .line { display: flex; align-items: center; gap: 10px; padding: 7px 10px; }
  .harm { border-top: 1px dashed color-mix(in srgb, var(--side) 45%, var(--edge)); }
  .math { display: flex; flex-direction: column; min-width: 0; flex: 1; }
  .math b { font-size: 14px; }
  small { font-size: 11.5px; color: var(--dim); line-height: 1.25; }

  .d20 { width: 44px; height: 44px; flex: none; }
  .d20 .hex { fill: color-mix(in srgb, var(--tone) 14%, transparent); stroke: var(--tone); stroke-width: 1.600; stroke-linejoin: round; }
  .d20 .facet { fill: none; stroke: var(--tone); stroke-width: 0.700; opacity: 0.45; stroke-linejoin: round; }
  .d20 text { font: 700 17px var(--font-ui); fill: var(--ink); text-anchor: middle; paint-order: stroke; stroke: var(--raise); stroke-width: 3px; }
  .d20.crit .hex { fill: var(--tone); }
  .d20.crit .facet { stroke: var(--on); opacity: 0.5; }
  .d20.crit text { fill: var(--on); stroke: var(--tone); }
  .d20.fumble .hex { stroke-dasharray: 3 2.500; }
  .check .d20 .hex, .check .d20 .facet { stroke: var(--tone, var(--dim)); }

  .d6 { width: 30px; height: 30px; flex: none; margin: 0 7px; }
  .d6 rect { fill: none; stroke: var(--tone, var(--side)); stroke-width: 0.700; }
  .d6 circle { fill: var(--tone, var(--side)); }
  .d6.filled rect { fill: var(--side); }
  .d6.filled circle { fill: var(--on); }

  .ribbon {
    flex: none; padding: 3px 14px; font-weight: 700; font-size: 13.500px; white-space: nowrap; color: var(--on); background: var(--tone, var(--accent));
    clip-path: polygon(0 0, 100% 0, calc(100% - 7px) 50%, 100% 100%, 0 100%, 7px 50%);
  }
  .ribbon.hollow { color: var(--tone); background: color-mix(in srgb, var(--tone) 20%, transparent); }
  .crit .ribbon { padding: 5px 16px; font-size: 14.500px; }
  .crit { box-shadow: 0 0 0 1px var(--tone); }

  .gem { width: 30px; height: 30px; margin: 0 7px; flex: none; display: grid; place-items: center; background: var(--tone); transform: rotate(45deg); }
  .gem b { transform: rotate(-45deg); color: var(--on); font-size: 16px; }
  .harm .math { flex: 0 1 auto; }

  .hp { margin-left: auto; display: grid; grid-template-columns: auto; justify-items: end; gap: 1px; font-size: 11.500px; min-width: 0; }
  .hp .name { font-weight: 700; font-size: 12px; }
  .bar { display: flex; width: 92px; height: 8px; border: 1px solid var(--edge); background: color-mix(in srgb, var(--dim) 18%, transparent); }
  .bar .left { background: var(--side); }
  .bar .lost { background: repeating-linear-gradient(135deg, var(--side) 0 2px, transparent 2px 4px); opacity: 0.75; }
  .hp .count { color: var(--dim); }
  .hp.down .count { color: var(--side); font-weight: 700; }
  .hp.down .name { text-decoration: line-through; }

  footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 3px 10px 5px; font-size: 11px; color: var(--dim); }
  .traits { display: flex; flex-wrap: wrap; gap: 4px; }
  .traits span { border: 1px solid var(--edge); border-radius: var(--radius-s); padding: 0 5px; white-space: nowrap; }

  .deed > header { border-bottom: none; }
  .deed .verb { font-style: italic; color: var(--ink); }

  .round { display: flex; flex-direction: column; align-items: center; gap: 4px; margin: 6px 0 2px; }
  .round .title {
    font-family: var(--font-story); font-size: 17px; font-weight: 700; padding: 3px 26px; background: var(--ink); color: var(--on);
    clip-path: polygon(0 0, 100% 0, calc(100% - 10px) 50%, 100% 100%, 0 100%, 10px 50%);
  }
  .init { display: flex; align-items: center; gap: 4px; font-size: 12.500px; color: var(--dim); }
  .init > span { display: flex; align-items: center; }
  .init .d6 { width: 22px; height: 22px; margin: 0 5px; }
  .init .first { color: var(--side); font-weight: 700; }
  .round > .first { font-size: 12.500px; color: var(--dim); }

  .muster .foelist, .roster { display: flex; flex-wrap: wrap; gap: 6px 14px; padding: 8px 10px; }
  .foe, .member { display: flex; align-items: center; gap: 6px; }
  .roster { display: grid; grid-template-columns: 1fr 1fr; }
  .member .hp { margin-left: 0; justify-items: start; }
  .member .bar { width: 76px; }
  .bad { color: var(--bad); }

  .check > header, .ruling > header, .muster > header, .session > header, .ask > header { color: var(--ink); }
  .check { --side: color-mix(in srgb, var(--tone) 60%, var(--edge)); }
  .check .d6 { --side: var(--tone); }
  .follow { padding: 0 10px 6px 28px; font-size: 13px; position: relative; }
  .pad { display: block; height: 6px; }
  .follow::before { content: '↳'; position: absolute; left: 12px; color: var(--dim); }

  .travel { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; padding: 8px 10px; }
  .path { list-style: none; margin: 0; padding: 0; display: flex; flex: 1; min-width: 0; }
  .path li { flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; text-align: center; position: relative; gap: 3px; font-size: 13px; }
  .path li + li::before { content: ''; position: absolute; top: 6px; right: 50%; width: 100%; border-top: 2px dotted var(--dim); }
  .dot { width: 13px; height: 13px; border-radius: 50%; border: 2px solid var(--dim); background: var(--raise); position: relative; z-index: 1; }
  .path li.end .dot { background: var(--accent); border-color: var(--accent); }
  .path li.end .area { font-weight: 700; }
  .path li.new small { color: var(--accent); }

  .strip { font-size: 12.500px; color: var(--dim); padding: 0 4px; }
  .strip.tone-bad, .strip.tone-mixed { color: var(--tone); }

  .ruling { --side: var(--mixed); }
  .ruling .question { padding: 6px 10px 2px; font-size: 13px; color: var(--dim); }
  .ruling .answer { padding: 2px 10px 8px; }
  .ruling .ribbon { background: var(--mixed); display: inline-block; }

  .ask { --side: var(--accent); border-width: 2px; border-color: var(--accent); }
  .ask > :not(header) { padding: 0 10px; }
  .ask .question { padding-top: 8px; font-family: var(--font-story); font-size: 16.500px; font-weight: 700; line-height: 1.35; }
  .ask .suggest { padding-top: 6px; }
  .ask .suggest b { color: var(--accent); }
  .ask .reason { padding-top: 4px; font-style: italic; font-size: 13px; color: var(--dim); }
  .ask .answer { padding: 8px 10px 10px; }
  .offer { margin-left: 8px; border-color: var(--bad); }
</style>
