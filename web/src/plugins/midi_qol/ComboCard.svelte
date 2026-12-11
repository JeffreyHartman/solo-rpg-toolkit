<!-- PROTOTYPE (#169). Midi-QOL's combo card: the attack throw and the damage of one attack, side by side. -->
<script lang="ts">
  import type { MechanicsCard } from '@solo-rpg/shared/protocol'

  type Midi = {
    attacker: string; defender: string; need: number | null; throw: number; natural: number; hit: boolean
    damage: { dice: string; rolls: number[]; total: number; critical: boolean } | null
  }
  let { card }: { card: MechanicsCard & Record<string, unknown> } = $props()
  let midi = $derived(card.midi as Midi)
</script>

<article class="combo" class:hit={midi.hit} aria-label="{midi.attacker} attacks {midi.defender}: {midi.hit ? 'hit' : 'miss'}">
  <header>
    <span class="who">{midi.attacker}</span>
    <span class="vs">attacks</span>
    <span class="who">{midi.defender}</span>
    <span class="by">Midi-QOL</span>
  </header>
  <div class="cells">
    <div class="cell">
      <span class="label">Attack</span>
      <span class="big">{midi.throw}</span>
      <span class="sub">d20 {midi.natural}{midi.need !== null ? `, needs ${midi.need}` : ''}</span>
      <span class="verdict">{midi.hit ? 'Hit' : 'Miss'}</span>
    </div>
    {#if midi.damage}
      <div class="cell damage" class:crit={midi.damage.critical}>
        <span class="label">Damage</span>
        <span class="big">{midi.damage.total}</span>
        <span class="sub">{midi.damage.dice} [{midi.damage.rolls.join(', ')}]</span>
        {#if midi.damage.critical}<span class="verdict">Critical, dice doubled</span>{/if}
      </div>
    {/if}
  </div>
</article>

<style>
  .combo { --tone: var(--bad); border: 1px solid var(--edge); border-radius: var(--radius-s); background: var(--raise); overflow: hidden; font-size: 13px; }
  .combo.hit { --tone: var(--good); }
  header { display: flex; gap: 6px; align-items: baseline; padding: 6px 10px; background: color-mix(in srgb, var(--tone) 14%, transparent); }
  .who { font-weight: 700; }
  .vs { color: var(--dim); }
  .by { margin-left: auto; font-size: 11px; color: var(--dim); }
  .cells { display: grid; grid-template-columns: 1fr 1fr; }
  .cell { display: grid; grid-template-columns: auto 1fr; column-gap: 10px; padding: 8px 10px; align-items: baseline; }
  .cell + .cell { border-left: 1px dashed var(--edge); }
  .label { grid-column: 1 / -1; font-size: 11px; color: var(--dim); }
  .big { font-size: 26px; font-weight: 700; font-variant-numeric: tabular-nums; color: var(--tone); line-height: 1.1; }
  .damage .big { color: var(--ink); }
  .sub { color: var(--dim); font-size: 12px; }
  .verdict { grid-column: 1 / -1; font-weight: 600; color: var(--tone); }
  .crit .verdict { color: var(--mixed); }
</style>
