<!-- PROTOTYPE (#169, G5). Draws widget `base` inside its wrappers: the last wrapper registered is the outermost. -->
<script lang="ts">
  import type { Component } from 'svelte'
  import Chain from './Chain.svelte'
  import type { Wrapper } from './api.svelte'

  let { wrappers, base, props }: { wrappers: Wrapper[]; base: Component<any>; props: Record<string, unknown> } = $props()
</script>

{#if wrappers.length === 0}
  {@const Base = base}
  <Base {...props} />
{:else}
  {@const Outer = wrappers[wrappers.length - 1]}
  <Outer {props}>
    {#snippet original(next?: Record<string, unknown>)}
      <Chain wrappers={wrappers.slice(0, -1)} {base} props={next ?? props} />
    {/snippet}
  </Outer>
{/if}
