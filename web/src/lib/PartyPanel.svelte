<!-- The party panel: one character card per member, drawn from the ruleset's member field specs. -->
<script lang="ts">
  import CharacterCard from './CharacterCard.svelte'
  import type { FieldSpec, Member } from './protocol'

  let { members, fields }: { members: Member[]; fields: FieldSpec[] } = $props()
</script>

<div class="cards">
  {#each members as member (member.name)}
    <CharacterCard {member} {fields} />
  {:else}
    <p class="dim">No character yet.</p>
  {/each}
</div>

<style>
  .cards { display: flex; flex-direction: column; gap: 8px; }
  p { margin: 0; }
</style>
