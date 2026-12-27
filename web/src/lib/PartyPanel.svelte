<!-- The party panel: one character card per member, drawn from the ruleset's member field specs, then the party card. -->
<script lang="ts">
  import CharacterCard from './CharacterCard.svelte'
  import PartyCard from './PartyCard.svelte'
  import type { FieldSpec, Item, Party } from '@solo-rpg/shared/protocol'

  let { party, items, fields, partyFields }: { party: Party; items: Item[]; fields: FieldSpec[]; partyFields: FieldSpec[] } = $props()

  let members = $derived(party.members)
</script>

<div class="cards">
  {#each members as member (member.id)}
    <div><CharacterCard {member} {fields} /></div>
  {:else}
    <p class="dim">No character yet.</p>
  {/each}
  <PartyCard {party} items={items.filter((i) => i.carrier === 'party')} fields={partyFields} />
</div>

<style>
  .cards { display: flex; flex-direction: column; gap: 8px; }
  p { margin: 0; }
</style>
