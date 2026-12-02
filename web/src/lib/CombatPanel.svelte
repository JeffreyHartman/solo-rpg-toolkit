<!-- The foes of the current fight: the engine's combat frame, with one cell for each column the ruleset's combat field specs name. A hover on a row lights up its group token on the map. -->
<script lang="ts">
  import { cellText } from './cells'
  import type { Combat, FieldSpec } from './protocol'
  import { openRoll } from './roll.svelte'
  import { game } from './socket.svelte'

  let { combat, columns }: { combat: Combat; columns: FieldSpec[] } = $props()

  let canAttack = $derived(game.procedures.some((p) => p.name === 'attack'))

  function attack(monster: string): void {
    const member = game.state?.party.members[0]?.name
    openRoll('attack', member ? { member, monster } : { monster })
  }

  function light(token: string | null): void {
    game.litToken = token
  }
</script>

<b>Combat</b> <span class="dim">round {combat.round}{#if combat.phase_label}{` · ${combat.phase_label}`}{/if}</span>
<ul>
  {#each combat.rows as row (row.id)}
    <li
      class:gone={row.out}
      data-row={row.id}
      data-row-token={row.token}
      onmouseenter={() => light(row.token)}
      onmouseleave={() => light(null)}
    >
      {row.name} <span class="dim">{row.id}</span>
      {#each columns.filter((c) => row[c.key] !== undefined) as c (c.key)}
        {` · ${c.label} `}<span class="num">{cellText(c, row[c.key])}</span>
      {/each}
      {#if canAttack && !row.out}
        <button class="attack" aria-label="Attack {row.name} {row.id}" disabled={game.refereeBusy} onclick={() => attack(row.id)}>Attack</button>
      {/if}
    </li>
  {/each}
</ul>

<style>
  ul { margin: 4px 0 0; padding: 0; list-style: none; }
  li { padding: 1px 2px; border-radius: var(--radius-s); }
  li:hover { background: var(--raise); }
  .num { font-variant-numeric: tabular-nums; }
  .attack { margin-left: 6px; font-size: 12px; padding: 0 6px; }
  .gone { text-decoration: line-through; opacity: 0.6; }
</style>
