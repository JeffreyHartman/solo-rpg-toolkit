<!-- PROTOTYPE (#108), never merge. The chat panel: the bar that changes the design, and under it the chat of main or one of the three prototype designs. -->
<script lang="ts">
  import ChatPanel from '../ChatPanel.svelte'
  import DesignSwitcher from './DesignSwitcher.svelte'
  import PrototypeChat from './PrototypeChat.svelte'
  import { design } from './design.svelte'
</script>

<div class="host">
  <DesignSwitcher />
  <div class="chat">{#if design.id === 'current'}<ChatPanel />{:else}<PrototypeChat />{/if}</div>
</div>

<style>
  .host { display: flex; flex-direction: column; gap: 8px; height: 100%; }
  .chat { flex: 1; min-height: 0; }
</style>
