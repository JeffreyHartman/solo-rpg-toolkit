<!-- The theme menu: a choice changes the map and the panels at once. -->
<script lang="ts">
  import { THEMES, look } from './preferences.svelte'
</script>

<label>
  <span class="smallcaps dim">Theme</span>
  <select bind:value={look.theme} aria-label="Theme">
    {#each THEMES as theme (theme.id)}<option value={theme.id}>{theme.name}</option>{/each}
  </select>
</label>

<style>
  label { display: flex; align-items: center; gap: 4px; }
</style>
