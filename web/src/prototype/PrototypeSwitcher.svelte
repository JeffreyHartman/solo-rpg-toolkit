<!-- PROTOTYPE (#131), never merge. The floating bar that cycles the variants of the module panel prototype. It keeps the variant in the `?variant=` search parameter, and the left and right arrow keys cycle it too. -->
<script lang="ts">
  import { untrack } from 'svelte'
  import { reveal } from '../lib/layout.svelte'
  import { PLUGIN_PANELS, isAvailable } from '../lib/panels'
  import { VARIANTS, proto, setVariant, variantInUrl } from './modules.svelte'

  let at = $derived(VARIANTS.findIndex((v) => v.key === proto.variant))
  let current = $derived(VARIANTS[at])

  function cycle(step: number): void {
    setVariant(VARIANTS[(at + step + VARIANTS.length) % VARIANTS.length].key)
  }

  // An address with no variant leaves the saved dock layout as it is when the page opens.
  let asked = variantInUrl

  // The panel of the variant on show comes into view.
  $effect(() => {
    // The variant with no panel of its own shows the first panel that a plugin added.
    const panel = current.panel ?? PLUGIN_PANELS[0]
    if (asked && panel && isAvailable(panel)) untrack(() => reveal(panel))
    asked = true
  })

  function key(e: KeyboardEvent): void {
    const target = e.target as HTMLElement
    if (target.closest('input, textarea, select, [contenteditable], [role="radio"], [role="separator"]')) return
    if (e.key === 'ArrowLeft') cycle(-1)
    else if (e.key === 'ArrowRight') cycle(1)
  }
</script>

<svelte:window onkeydown={key} />

<div class="switcher" role="group" aria-label="Prototype variant">
  <button type="button" aria-label="Previous variant" onclick={() => cycle(-1)}>◀</button>
  <span class="label"><b>Prototype {at + 1}/{VARIANTS.length}</b> {current.name}</span>
  <button type="button" aria-label="Next variant" onclick={() => cycle(1)}>▶</button>
</div>

<style>
  .switcher {
    position: fixed; top: 74px; left: 50%; transform: translateX(-50%);
    display: flex; align-items: center; gap: 10px; padding: 5px 8px; border-radius: 999px;
    background: #101014; color: #f4f4f6; border: 2px solid #ff3ea5; box-shadow: 0 6px 24px rgb(0 0 0 / 0.5);
    font: 14px/1.2 system-ui, sans-serif;
  }
  .label { white-space: nowrap; }
  .label b { color: #ff8cc8; margin-right: 6px; }
  button { background: #2a2a33; border: none; border-radius: 999px; color: #f4f4f6; padding: 4px 10px; }
  button:hover { background: #ff3ea5; }
</style>
