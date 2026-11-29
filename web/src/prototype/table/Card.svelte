<!-- PROTOTYPE (#49). A procedure card: outcome first, dice and detail on a click, the rule button always visible. -->
<script lang="ts">
  import type { Card } from './game.svelte'
  import { openRule } from './ui.svelte'

  let { card }: { card: Card } = $props()
  let open = $state(false)

  const PIPS: Record<number, [number, number][]> = {
    1: [[5, 5]],
    2: [[2.6, 2.6], [7.4, 7.4]],
    3: [[2.6, 2.6], [5, 5], [7.4, 7.4]],
    4: [[2.6, 2.6], [7.4, 2.6], [2.6, 7.4], [7.4, 7.4]],
    5: [[2.6, 2.6], [7.4, 2.6], [5, 5], [2.6, 7.4], [7.4, 7.4]],
    6: [[2.6, 2.4], [7.4, 2.4], [2.6, 5], [7.4, 5], [2.6, 7.6], [7.4, 7.6]],
  }
</script>

<article class="card tone-{card.tone}" aria-label="{card.proc}: {card.outcome}">
  <div class="card-main">
    <div class="card-dice" aria-label="Dice: {card.dice.map((d) => `d${d.faces} ${d.value}`).join(', ')}">
      {#each card.dice as d, i (i)}
        <svg viewBox="0 0 10 10" class="die d{d.faces}">
          {#if d.faces === 6}
            <rect x="0.5" y="0.5" width="9" height="9" rx="2" />
            {#each PIPS[d.value] as [x, y], j (j)}<circle cx={x} cy={y} r="0.95" />{/each}
          {:else}
            <polygon points="5,0.4 9.4,2.9 9.4,7.1 5,9.6 0.6,7.1 0.6,2.9" />
            <text x="5" y="6.6">{d.value}</text>
          {/if}
        </svg>
      {/each}
    </div>
    <div class="card-text">
      <p class="card-outcome">{card.outcome}</p>
      <p class="card-proc">
        {card.proc}, {card.who}{#if card.target}. Needs {card.target.compare} {card.target.value}{/if}{#if card.mod}. Modifier {card.mod > 0 ? '+' : ''}{card.mod}{/if}. Total {card.total}
      </p>
    </div>
    {#if card.flags}{#each card.flags as f (f)}<span class="card-flag">{f}</span>{/each}{/if}
  </div>
  {#if open}
    <div class="card-detail">
      {#if card.bands}
        <ol class="card-bands">
          {#each card.bands as b (b.label)}<li class:on={b.on}><span>{b.label}</span><span>{b.range}</span></li>{/each}
        </ol>
      {/if}
      <p>{card.detail}</p>
    </div>
  {/if}
  <div class="card-actions">
    <button onclick={() => (open = !open)} aria-expanded={open}>{open ? 'Hide detail' : 'Detail'}</button>
    {#if card.cite}<button onclick={() => openRule(card.cite!)}>Rule</button>{/if}
  </div>
</article>
