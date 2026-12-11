<!-- The party panel: one character card per member, drawn from the ruleset's member field specs, then the party card. -->
<script lang="ts">
  import CharacterCard from './CharacterCard.svelte'
  import PartyCard from './PartyCard.svelte'
  import SheetSections from '../plugin-api/SheetSections.svelte'
  import type { FieldSpec, Party } from '@solo-rpg/shared/protocol'

  let { party, fields, partyFields }: { party: Party; fields: FieldSpec[]; partyFields: FieldSpec[] } = $props()

  let members = $derived(party.members)
</script>

<div class="cards">
  {#each members as member (member.name)}
    <CharacterCard {member} {fields} />
    <SheetSections member={member as never} />
  {:else}
    <p class="dim">No character yet.</p>
  {/each}
  <PartyCard {party} fields={partyFields} />
  <SheetSections />
</div>

<style>
  .cards { display: flex; flex-direction: column; gap: 8px; }
  p { margin: 0; }
</style>
