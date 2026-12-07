<!-- The read-only character card of one party member: its name and the fields whose spec has `card: true`. A click opens its character sheet. -->
<script lang="ts">
  import FieldValue from './FieldValue.svelte'
  import type { FieldSpec, Member } from '@solo-rpg/shared/protocol'
  import { openSheet } from './sheet.svelte'

  let { member, fields }: { member: Member; fields: FieldSpec[] } = $props()

  let shown = $derived(fields.filter((f) => f.card && member[f.key] !== undefined))
</script>

<button class="card" title="Open the character sheet of {member.name}" onclick={() => openSheet(member.name)}>
  <span class="name">{member.name}</span>
  {#each shown as spec (spec.key)}
    <span class="field" class:wide={spec.type === 'group' || spec.type === 'track' || spec.type === 'text'}>
      <span class="label dim">{spec.label}</span>
      <FieldValue {spec} value={member[spec.key]} />
    </span>
  {/each}
</button>

<style>
  .card {
    display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 12px; width: 100%;
    text-align: left; padding: 8px 10px; background: var(--raise);
  }
  .name { grid-column: 1 / -1; font: 600 var(--story-size) var(--font-story); }
  .field { display: flex; flex-direction: column; min-width: 0; }
  .field.wide { grid-column: 1 / -1; }
  .label { font-size: 0.8em; }
</style>
