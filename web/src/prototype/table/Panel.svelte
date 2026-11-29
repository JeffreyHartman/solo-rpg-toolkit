<!-- PROTOTYPE (#49). One panel frame: drag the header to float it, drop it at a screen edge to dock it. -->
<script lang="ts">
  import type { Snippet } from 'svelte'
  import { dockTo, float, front, layout, toggle, type Panel } from './layout.svelte'

  let { panel, children, tabbed = false, closes = false }: { panel: Panel; children: Snippet; tabbed?: boolean; closes?: boolean } = $props()

  const EDGE = 70
  let drag: { dx: number; dy: number; sx: number; sy: number; live: boolean } | null = null

  // The drag listens on window because floating a docked panel re-mounts this header.
  function down(e: PointerEvent) {
    if ((e.target as HTMLElement).closest('button')) return
    e.preventDefault()
    const box = (e.currentTarget as HTMLElement).parentElement!.getBoundingClientRect()
    drag = { dx: e.clientX - box.left, dy: e.clientY - box.top, sx: e.clientX, sy: e.clientY, live: false }
    if (panel.dock === 'float') front(panel.id)
    const p = panel
    const mv = (ev: PointerEvent) => moveP(ev, p)
    const end = () => {
      up(p)
      removeEventListener('pointermove', mv)
      removeEventListener('pointerup', end)
      removeEventListener('pointercancel', end)
    }
    addEventListener('pointermove', mv)
    addEventListener('pointerup', end)
    addEventListener('pointercancel', end)
  }
  function moveP(e: PointerEvent, panel: Panel) {
    if (!drag) return
    if (!drag.live && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 6) return
    if (!drag.live) {
      drag.live = true
      if (panel.dock !== 'float') {
        drag.dx = Math.min(drag.dx, 160)
        float(panel.id)
      }
    }
    panel.x = Math.max(0, Math.min(innerWidth - 120, e.clientX - drag.dx))
    panel.y = Math.max(0, Math.min(innerHeight - 40, e.clientY - drag.dy))
    layout.dropHint = e.clientX < EDGE ? 'left' : e.clientX > innerWidth - EDGE ? 'right' : null
  }
  function up(panel: Panel) {
    if (drag?.live && layout.dropHint) dockTo(panel.id, layout.dropHint)
    layout.dropHint = null
    drag = null
  }
</script>

<section
  class="panel p-{panel.id} {panel.dock === 'float' ? 'floating' : 'docked'}"
  class:collapsed={panel.collapsed && !tabbed}
  style={panel.dock === 'float'
    ? `left:${panel.x}px;top:${panel.y}px;width:${panel.w}px;height:${panel.collapsed ? 'auto' : panel.h + 'px'};z-index:${panel.z}`
    : panel.collapsed && !tabbed ? '' : `flex:${panel.size} 1 0`}
  aria-label={panel.title}
  onpointerdown={() => panel.dock === 'float' && front(panel.id)}
>
  <header class="panel-head" onpointerdown={down}>
    <span class="panel-icon" aria-hidden="true">{panel.icon}</span>
    <h2>{panel.title}</h2>
    <span class="panel-tools">
      {#if panel.dock !== 'left'}<button title="Dock left" aria-label="Dock {panel.title} left" onclick={() => dockTo(panel.id, 'left')}>⇤</button>{/if}
      {#if panel.dock !== 'float'}<button title="Float" aria-label="Float {panel.title}" onclick={() => float(panel.id, innerWidth / 2 - panel.w / 2, 90)}>⧉</button>{/if}
      {#if panel.dock !== 'right'}<button title="Dock right" aria-label="Dock {panel.title} right" onclick={() => dockTo(panel.id, 'right')}>⇥</button>{/if}
      {#if closes}
        <button title="Close (the tab stays)" aria-label="Close {panel.title}" onclick={() => toggle(panel.id)}>✕</button>
      {:else}
        <button title={panel.collapsed && !tabbed ? 'Expand' : 'Collapse'} aria-label="Collapse {panel.title}" onclick={() => toggle(panel.id)}>{panel.collapsed && !tabbed ? '▸' : '▾'}</button>
      {/if}
    </span>
  </header>
  {#if !(panel.collapsed && !tabbed)}
    <div class="panel-body">{@render children()}</div>
  {/if}
</section>
