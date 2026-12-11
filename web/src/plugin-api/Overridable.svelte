<!-- PROTOTYPE (#169, A6 with G5). A widget with an id that plugins can wrap with `api.wrap(id, wrapper)`. -->
<script lang="ts">
  import type { Component } from 'svelte'
  import Chain from './Chain.svelte'
  import { client } from './api.svelte'

  let { widget, base, ...props }: { widget: string; base: Component<any>; [key: string]: unknown } = $props()
  let wrappers = $derived((client.wrappers[widget] ?? []).map((w) => w.value))
</script>

<Chain {wrappers} {base} {props} />
