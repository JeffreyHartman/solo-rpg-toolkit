<!-- PROTOTYPE (#108), never merge. The bar that changes the chat design: its arrows cycle the designs, and so do the left and right arrow keys while no control has the focus. -->
<script lang="ts">
  import { DESIGNS, cycleDesign, design } from './design.svelte'

  let current = $derived(DESIGNS.find((d) => d.id === design.id)!)
  let place = $derived(DESIGNS.indexOf(current) + 1)

  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    if (event.altKey || event.ctrlKey || event.metaKey) return
    const target = event.target as HTMLElement | null
    // A focused control keeps its arrow keys: the dock resize handle and the text fields use them.
    if (target && target !== document.body && !target.closest('.switcher')) return
    cycleDesign(event.key === 'ArrowLeft' ? -1 : 1)
  }
</script>

<svelte:window {onkeydown} />

<div class="switcher" role="group" aria-label="Chat design">
  <button onclick={() => cycleDesign(-1)} aria-label="Previous design">◀</button>
  <div class="label">
    <b data-design-name>{current.name}</b> <span class="count">{place} of {DESIGNS.length}</span>
    <div class="idea">{current.idea}</div>
  </div>
  <button onclick={() => cycleDesign(1)} aria-label="Next design">▶</button>
</div>

<style>
  .switcher {
    position: fixed; left: 50%; top: 66px; transform: translateX(-50%); z-index: 200; display: flex; align-items: center; gap: 10px;
    padding: 6px 8px; border-radius: 999px; background: #111; color: #fff; border: 2px solid #ffd400;
    font: 14px/1.25 system-ui, sans-serif; box-shadow: 0 6px 24px rgb(0 0 0 / 0.5); max-width: min(520px, 92vw);
  }
  .label { text-align: center; min-width: 0; }
  .count { opacity: 0.7; font-size: 12px; margin-left: 4px; }
  .idea { font-size: 12px; opacity: 0.85; }
  button { background: #ffd400; color: #111; border: none; border-radius: 999px; width: 30px; height: 30px; padding: 0; font: 13px system-ui; flex: none; }
  button:hover { background: #fff; }
</style>
