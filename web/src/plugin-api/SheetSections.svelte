<!-- PROTOTYPE (#169, A3). The `sheet.section` components of the plugins, under a character card or the party card. -->
<script lang="ts">
  import { client } from './api.svelte'
  import { game } from '../lib/socket.svelte'

  let { member = null }: { member?: Record<string, unknown> | null } = $props()
</script>

{#if game.state}
  {#each client.sheetSections as section, i (i)}
    {@const Section = section.value.component}
    <div class="slot" data-slot="sheet.section" data-plugin={section.plugin}><Section {member} state={game.state} /></div>
  {/each}
{/if}

<style>
  .slot { margin-top: -4px; }
</style>
