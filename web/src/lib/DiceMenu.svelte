<!-- The 3D dice menu: the color set of the dice, or off. -->
<script lang="ts">
  import { DICE_SETS } from './dice3d'
  import { look } from './preferences.svelte'
</script>

<label>
  <span class="smallcaps dim">3D dice</span>
  <select bind:value={look.dice} aria-label="3D dice">
    {#each DICE_SETS as set (set.id)}<option value={set.id}>{set.name}</option>{/each}
    <option value="off">Off</option>
  </select>
</label>

<style>
  label { display: flex; align-items: center; gap: 4px; }
</style>
