<!-- The control of one procedure input: a list of its choices or of the living members, a text area, or a field for a number or a line of text. -->
<script lang="ts">
  import type { CreationInput } from '@solo-rpg/shared/protocol'
  import { living } from './death.svelte'
  import { game } from './socket.svelte'

  let { input, choices = input.choices, rows, value = $bindable() }: {
    input: CreationInput
    choices?: (string | number)[]
    rows: number
    value: string | number | null
  } = $props()
</script>

{#if choices}
  <select bind:value>
    {#each choices as choice (choice)}<option value={String(choice)}>{input.labels?.[String(choice)] ?? choice}</option>{/each}
  </select>
{:else if input.type === 'member'}
  <select bind:value>
    {#each living(game.state?.party.members ?? []) as m (m.id)}<option value={m.id}>{m.name}</option>{/each}
  </select>
{:else if input.type === 'text'}
  <textarea {rows} bind:value></textarea>
{:else if input.type === 'integer'}
  <input type="number" step="1" bind:value />
{:else}
  <input bind:value />
{/if}

<style>
  input, select, textarea { width: 100%; }
</style>
