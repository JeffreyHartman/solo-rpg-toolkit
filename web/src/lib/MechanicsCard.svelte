<!-- A mechanics card: the outcome first in its tone color, the dice beside it, and the numbers behind "Details".
     An attack card that hit also shows its damage card, beside the throw. -->
<script lang="ts">
  import { pagesLabel } from './ruleLinks'
  import type { MechanicsCard, OutcomeRange } from '@solo-rpg/shared/protocol'
  import { openRule } from './reader'
  import { askReferee, game } from './socket.svelte'

  let { card, damage }: { card: MechanicsCard; damage?: MechanicsCard } = $props()
  let open = $state(false)

  const PIPS: Record<number, [number, number][]> = {
    1: [[5, 5]],
    2: [[2.6, 2.6], [7.4, 7.4]],
    3: [[2.6, 2.6], [5, 5], [7.4, 7.4]],
    4: [[2.6, 2.6], [7.4, 2.6], [2.6, 7.4], [7.4, 7.4]],
    5: [[2.6, 2.6], [7.4, 2.6], [5, 5], [2.6, 7.4], [7.4, 7.4]],
    6: [[2.6, 2.4], [7.4, 2.4], [2.6, 5], [7.4, 5], [2.6, 7.6], [7.4, 7.6]],
  }
  const COMPARE: Record<string, string> = { '<=': '≤', '>=': '≥', '<': '<', '>': '>', '=': '=' }

  // "3d6 x6" rolls six sums, so a value above the faces draws as a plain number.
  let faces = $derived(Number(/d(\d+)/.exec(card.dice)?.[1] ?? 0))
  let dice = $derived(card.rolls.map((value) => ({ value, pips: faces === 6 && value >= 1 && value <= 6 })))
  let rolled = $derived(`${card.dice} [${card.rolls.join(', ')}]${card.total === null ? '' : ` = ${card.total}`}`)
  let target = $derived(card.target?.value !== undefined ? card.target : null)
  let hasDetails = $derived(Boolean(card.table_text || card.dice || target || card.ranges?.length || card.detail))
  let title = $derived(card.attacker && card.defender ? `${card.attacker} attacks ${card.defender}: ${card.outcome_label}` : card.outcome_label)
  let pages = $derived(pagesLabel(card.cite.pages))
  let damagePages = $derived(damage ? pagesLabel(damage.cite.pages) : '')

  function span(range: OutcomeRange): string {
    if (range.min !== undefined && range.max !== undefined) return range.min === range.max ? `${range.min}` : `${range.min}–${range.max}`
    if (range.min !== undefined) return `${range.min}+`
    if (range.max !== undefined) return `${range.max} or less`
    return 'any'
  }
</script>

<article class="card tone-{card.tone}" data-outcome={card.outcome} data-tone={card.tone} aria-label="{title}: {card.text}{damage ? ` ${damage.text}` : ''}">
  <div class="main">
    {#if dice.length}
      <div class="dice" aria-hidden="true">
        {#each dice as die, i (i)}
          <svg viewBox="0 0 10 10" class="die">
            {#if die.pips}
              <rect x="0.5" y="0.5" width="9" height="9" rx="2" />
              {#each PIPS[die.value] as [x, y], j (j)}<circle cx={x} cy={y} r="0.95" />{/each}
            {:else}
              <polygon points="5,0.4 9.4,2.9 9.4,7.1 5,9.6 0.6,7.1 0.6,2.9" />
              <text x="5" y="6.6">{die.value}</text>
            {/if}
          </svg>
        {/each}
      </div>
    {/if}
    <div class="words">
      <p class="outcome">{#if card.outcome === 'dead'}<span class="mark" aria-hidden="true">☠</span>{/if}{title}</p>
      <p class="line">{card.text}</p>
    </div>
    {#each card.flags ?? [] as flag (flag)}<span class="flag">{flag}</span>{/each}
    {#if damage}
      <div class="damage" data-procedure="damage">
        <span class="amount">{damage.total}</span>
        <span class="what">damage</span>
        {#if damage.dice}<span class="sub">{damage.dice} [{damage.rolls.join(', ')}]</span>{/if}
      </div>
    {/if}
  </div>
  {#if damage}<p class="line damage-line">{damage.text}</p>{/if}
  {#if open && hasDetails}
    <div class="detail">
      {#if card.table_text}
        <p>{card.table_text}</p>
      {/if}
      {#if card.dice}
        <p>{rolled}</p>
      {/if}
      {#if target}
        <p>Needs {target.compare ? COMPARE[target.compare] ?? target.compare : 'vs'} {target.value}{#if target.source}<span class="dim">, {target.source}</span>{/if}</p>
      {/if}
      {#if card.ranges?.length}
        <ol class="ranges">
          {#each card.ranges as range (range.outcome)}
            <li class:on={range.outcome === card.outcome}><span>{range.label}</span><span>{span(range)}</span></li>
          {/each}
        </ol>
      {/if}
      {#if card.detail}
        <p class="dim">{card.detail}</p>
      {/if}
      {#if damage?.detail}
        <p class="dim">Damage: {damage.detail}</p>
      {/if}
    </div>
  {/if}
  <div class="actions">
    {#if hasDetails}
      <button onclick={() => (open = !open)} aria-expanded={open}>{open ? 'Hide details' : 'Details'}</button>
    {/if}
    {#if game.refereeRuns}
      <button onclick={() => askReferee(damage ? [card, damage] : [card])}>Ask the Referee</button>
    {/if}
    <cite class="cite" data-rule={card.cite.rule}>
      <button class="link" title="Read the rule" onclick={() => openRule(card.cite.rule)}>{card.cite.book}, {card.cite.section}, {pages}</button>
      {#if damage && damage.cite.rule !== card.cite.rule}
        <br /><button class="link" title="Read the rule" onclick={() => openRule(damage.cite.rule)}>{damage.cite.section}, {damagePages}</button>
      {/if}
    </cite>
  </div>
</article>

<style>
  .card { --tone: var(--dim); border: 1px solid var(--edge); border-left: 4px solid var(--tone); border-radius: var(--radius-s); background: var(--raise); padding: 8px 10px; font-size: 13.5px; }
  .tone-good { --tone: var(--good); }
  .tone-mixed { --tone: var(--mixed); }
  .tone-bad { --tone: var(--bad); }
  .main { display: flex; gap: 10px; align-items: center; }
  .dice { display: flex; gap: 3px; flex-wrap: wrap; max-width: 50%; }
  .die { width: 26px; height: 26px; }
  .die rect, .die polygon { fill: none; stroke: var(--tone); stroke-width: 0.8; }
  .die circle { fill: var(--tone); }
  .die text { font: 700 4.4px var(--font-ui); fill: var(--ink); text-anchor: middle; }
  .words { flex: 1; min-width: 0; }
  .outcome { margin: 0; font-size: 16px; font-weight: 700; color: var(--tone); line-height: 1.2; }
  .line { margin: 1px 0 0; color: var(--dim); font-size: 12.5px; }
  .mark { margin-right: 0.3em; }
  .flag { font-size: 12px; border: 1px solid var(--tone); color: var(--tone); border-radius: 999px; padding: 0 8px; white-space: nowrap; }
  .damage { display: grid; grid-template-columns: auto auto; column-gap: 5px; align-items: baseline; padding-left: 10px; border-left: 1px dashed var(--edge); white-space: nowrap; }
  .amount { font-size: 24px; font-weight: 700; line-height: 1; font-variant-numeric: tabular-nums; color: var(--ink); }
  .what { font-size: 12px; color: var(--dim); }
  .damage .sub { grid-column: 1 / -1; font-size: 11.5px; color: var(--dim); }
  .damage-line { margin-top: 4px; }
  .detail { margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--edge); }
  .detail p { margin: 4px 0 0; }
  .ranges { list-style: none; margin: 6px 0 0; padding: 0; display: grid; gap: 1px; }
  .ranges li { display: flex; justify-content: space-between; padding: 1px 6px; color: var(--dim); border-radius: var(--radius-s); }
  .ranges li.on { color: var(--ink); background: color-mix(in srgb, var(--tone) 18%, transparent); font-weight: 600; }
  .actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; align-items: baseline; }
  .cite { margin-left: auto; min-width: 0; font-size: 11.5px; font-style: normal; color: var(--dim); text-align: right; }
  .actions > button { font-size: 12px; padding: 1px 8px; white-space: nowrap; flex-shrink: 0; }
  .cite .link { font: inherit; color: inherit; background: none; border: none; padding: 0; text-align: inherit; cursor: pointer; text-decoration: underline dotted; }
  .cite .link:hover { color: var(--accent); }
</style>
