<!-- PROTOTYPE (#108), never merge. The chat panel: the chat of main, or one of the three prototype designs. -->
<script lang="ts">
  import ChatPanel from '../ChatPanel.svelte'
  import PrototypeChat from './PrototypeChat.svelte'
  import { design } from './design.svelte'
</script>

{#if design.id === 'current'}<ChatPanel />{:else}<PrototypeChat />{/if}
