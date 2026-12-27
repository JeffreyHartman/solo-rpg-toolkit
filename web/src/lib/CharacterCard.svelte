<!-- The read-only character card of one party member: its name, its conditions, and the fields whose spec has `card: true`. A click opens its character sheet. A dead member's card is dimmed, and offers to leave the body behind while another member lives. -->
<script lang="ts">
  import FieldValue from './FieldValue.svelte'
  import type { FieldSpec, Member } from '@solo-rpg/shared/protocol'
  import { conditionsOf, fallen, isDead } from './death.svelte'
  import { openSheet } from './sheet.svelte'
  import { act, game } from './socket.svelte'

  let { member, fields }: { member: Member; fields: FieldSpec[] } = $props()

  let shown = $derived(fields.filter((f) => f.card && member[f.key] !== undefined))
  let dead = $derived(isDead(member))
  let conditions = $derived(conditionsOf(member))
</script>

<button class="card" class:dead title="Open the character sheet of {member.name}" data-dead={dead} onclick={() => openSheet(member.id)}>
  <span class="name">{#if dead}<span class="mark" aria-hidden="true">☠</span>{/if}{member.name}</span>
  {#if conditions.length}
    <span class="conditions">{#each conditions as c (c)}<span class="condition" class:bad={c === 'dead'}>{c}</span>{/each}</span>
  {/if}
  {#each shown as spec (spec.key)}
    <span class="field" class:wide={spec.type === 'group' || spec.type === 'track' || spec.type === 'text'}>
      <span class="label dim">{spec.label}</span>
      <FieldValue {spec} value={member[spec.key]} />
    </span>
  {/each}
</button>
{#if dead && !fallen(game.state?.party.members ?? [])}
  <button class="leave" disabled={game.refereeBusy || !!game.state?.combat} onclick={() => act({ type: 'leave_behind', member: member.id })}>
    Leave the body behind
  </button>
{/if}

<style>
  .card {
    display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 12px; width: 100%;
    text-align: left; padding: 8px 10px; background: var(--raise);
  }
  .name { grid-column: 1 / -1; font: 600 var(--story-size) var(--font-story); }
  .field { display: flex; flex-direction: column; min-width: 0; }
  .field.wide { grid-column: 1 / -1; }
  .label { font-size: 0.8em; }
  .conditions { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 4px; }
  .condition { font-size: 12px; font-variant: small-caps; letter-spacing: 0.04em; border: 1px solid var(--edge); border-radius: 999px; padding: 0 8px; }
  .condition.bad { color: var(--bad); border-color: var(--bad); }
  .dead { border-color: var(--bad); }
  .dead .field { opacity: 0.55; }
  .dead .name { text-decoration: line-through; text-decoration-color: var(--bad); }
  .leave { width: 100%; border-color: var(--bad); border-top: none; border-radius: 0 0 var(--radius) var(--radius); }
  .card:has(+ .leave) { border-radius: var(--radius) var(--radius) 0 0; }
  .mark { color: var(--bad); margin-right: 0.3em; }
</style>
