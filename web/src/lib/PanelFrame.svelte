<!-- One panel, docked or floating. A drag on the header floats a docked panel; a drop at a screen edge docks it. -->
<script lang="ts">
  import { closePanel, dockPanel, drag, floatPanel, layout, moveFloat, raiseFloat, sizeFloat } from './layout.svelte'
  import type { Side } from '@solo-rpg/shared/layout'
  import type { PanelSpec } from './panels'

  let { spec, side }: { spec: PanelSpec; side: Side | 'float' } = $props()

  const EDGE = 48
  let box: HTMLElement | undefined = $state()
  let place = $derived(side === 'float' ? layout.floating.find((f) => f.id === spec.id) : undefined)
  let z = $derived(side === 'float' ? 20 + layout.floating.findIndex((f) => f.id === spec.id) : undefined)
  let other: Side = $derived(side === 'left' ? 'right' : 'left')

  // The listeners sit on window: floating a docked panel mounts this header again, which drops pointer capture.
  function down(e: PointerEvent): void {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return
    e.preventDefault()
    const id = spec.id
    const r = box!.getBoundingClientRect()
    const start = { x: e.clientX, y: e.clientY, dx: Math.min(e.clientX - r.left, 160), dy: e.clientY - r.top }
    let live = false
    if (side === 'float') raiseFloat(id)
    const move = (ev: PointerEvent) => {
      if (!live && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 6) return
      if (!live && side !== 'float') floatPanel(id, ev.clientX - start.dx, ev.clientY - start.dy, r.width, Math.min(r.height, 480))
      live = true
      const x = Math.max(0, Math.min(innerWidth - 120, ev.clientX - start.dx))
      const y = Math.max(0, Math.min(innerHeight - 40, ev.clientY - start.dy))
      moveFloat(id, x, y)
      drag.edge = ev.clientX < EDGE ? 'left' : ev.clientX > innerWidth - EDGE ? 'right' : null
    }
    const end = () => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', end)
      removeEventListener('pointercancel', end)
      if (live && drag.edge) dockPanel(id, drag.edge)
      drag.edge = null
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', end)
    addEventListener('pointercancel', end)
  }

  // The browser resizes a floating panel from its corner; the layout keeps the size.
  $effect(() => {
    if (side !== 'float' || !box) return
    const el = box
    const observer = new ResizeObserver(() => sizeFloat(spec.id, el.offsetWidth, el.offsetHeight))
    observer.observe(el)
    return () => observer.disconnect()
  })
</script>

<section
  bind:this={box}
  class="panel {spec.id}"
  class:floating={side === 'float'}
  data-panel={spec.id}
  aria-label={spec.title}
  style={place ? `left:${place.x}px;top:${place.y}px;width:${place.w}px;height:${place.h}px;z-index:${z}` : ''}
  onpointerdown={() => side === 'float' && raiseFloat(spec.id)}
>
  <!-- svelte-ignore a11y_no_static_element_interactions (the header buttons do the same moves from the keyboard) -->
  <header onpointerdown={down}>
    <h2>{spec.title}</h2>
    <span class="tools">
      {#if side === 'float'}
        <button title="Dock left" aria-label="Dock {spec.title} left" onclick={() => dockPanel(spec.id, 'left')}>⇤</button>
        <button title="Dock right" aria-label="Dock {spec.title} right" onclick={() => dockPanel(spec.id, 'right')}>⇥</button>
      {:else}
        <button
          title="Float over the map"
          aria-label="Float {spec.title}"
          onclick={() => floatPanel(spec.id, innerWidth / 2 - 190, 90, box?.offsetWidth)}
        >⧉</button>
        <button
          title="Move to the {other} dock"
          aria-label="Move {spec.title} to the {other} dock"
          onclick={() => dockPanel(spec.id, other)}
        >{other === 'left' ? '⇤' : '⇥'}</button>
        <button title="Close (the tab stays)" aria-label="Close {spec.title}" onclick={() => closePanel(spec.id)}>✕</button>
      {/if}
    </span>
  </header>
  <div class="body">
    <spec.component {...spec.props?.()} />
  </div>
</section>

<style>
  .panel {
    display: flex; flex-direction: column; min-width: 0; min-height: 0; height: 100%;
    background: var(--panel-solid); border: 1px solid var(--edge);
  }
  .floating {
    position: fixed; resize: both; overflow: hidden; min-width: 240px; min-height: 120px;
    max-width: 100vw; max-height: 100vh; border-radius: var(--radius); box-shadow: var(--shadow);
  }
  header {
    display: flex; align-items: center; gap: 8px; padding: 6px 6px 6px 12px;
    border-bottom: 1px solid var(--edge); cursor: grab; user-select: none; touch-action: none;
    background: color-mix(in srgb, var(--ink) 6%, var(--panel-solid));
  }
  header:active { cursor: grabbing; }
  h2 { margin: 0; flex: 1; min-width: 0; font: 600 17px var(--font-story); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tools { display: flex; gap: 2px; opacity: 0.6; }
  header:hover .tools, .tools:focus-within { opacity: 1; }
  .tools button { border: none; background: transparent; padding: 0 6px; line-height: 22px; }
  .body { flex: 1; min-height: 0; overflow: auto; padding: 10px 12px; overflow-wrap: anywhere; }
</style>
