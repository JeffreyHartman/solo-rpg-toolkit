<!-- PROTOTYPE (#49). One side dock in stack, tabs, single, or rail mode. Tabs drag to reorder, change side, or float. -->
<script lang="ts">
  import type { Snippet } from 'svelte'
  import Panel from './Panel.svelte'
  import { dockTo, float, layout, toggle, type PanelId, type Side } from './layout.svelte'

  let { side, body }: { side: Side; body: Snippet<[PanelId]> } = $props()

  let mode = $derived(layout.mode[side])
  let ids = $derived(layout.order[side])
  let one = $derived(mode === 'rail' || mode === 'single')
  let shown = $derived(
    one ? ids.filter((id) => id === layout.active[side]) : mode === 'tabs' ? ids.filter((id) => !layout.panels[id].collapsed) : ids,
  )
  let resizing: { x: number; w: number } | null = null
  let panelsEl = $state<HTMLElement>()

  function rdown(e: PointerEvent) {
    resizing = { x: e.clientX, w: layout.width[side] }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  function rmove(e: PointerEvent) {
    if (!resizing) return
    const d = side === 'left' ? e.clientX - resizing.x : resizing.x - e.clientX
    layout.width[side] = Math.max(240, Math.min(720, resizing.w + d))
  }

  // Splits the combined height of two neighbor panels at the pointer, as flex weights.
  function splitDown(e: PointerEvent, a: PanelId, b: PanelId) {
    const els = [...panelsEl!.querySelectorAll<HTMLElement>(':scope > .panel')]
    const ea = els.find((el) => el.classList.contains(`p-${a}`))!
    const eb = els.find((el) => el.classList.contains(`p-${b}`))!
    const ha = ea.getBoundingClientRect().height
    const hb = eb.getBoundingClientRect().height
    const pa = layout.panels[a]
    const pb = layout.panels[b]
    const w = pa.size + pb.size
    const y0 = e.clientY
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    el.onpointermove = (ev) => {
      const h = Math.max(90, Math.min(ha + hb - 90, ha + ev.clientY - y0))
      pa.size = (w * h) / (ha + hb)
      pb.size = w - pa.size
    }
    el.onpointerup = () => (el.onpointermove = el.onpointerup = null)
  }

  // A tab drag picks its target from the tab under the pointer, so it works across both docks.
  function tabDown(e: PointerEvent, id: PanelId) {
    const sx = e.clientX
    const sy = e.clientY
    let live = false
    const mv = (ev: PointerEvent) => {
      if (!live && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return
      live = true
      let to: { side: Side; index: number } | null = null
      const hit = document.elementsFromPoint(ev.clientX, ev.clientY)
      const tab = hit.find((h) => h instanceof HTMLElement && h.dataset.tab && h.dataset.tab !== id) as HTMLElement | undefined
      const strip = hit.find((h) => h instanceof HTMLElement && h.dataset.strip) as HTMLElement | undefined
      if (tab) {
        const s = tab.dataset.side as Side
        const rest = layout.order[s].filter((p) => p !== id)
        const r = tab.getBoundingClientRect()
        const i = rest.indexOf(tab.dataset.tab as PanelId)
        to = { side: s, index: ev.clientY > r.top + r.height / 2 ? i + 1 : i }
      } else if (strip) {
        const s = strip.dataset.strip as Side
        to = { side: s, index: layout.order[s].filter((p) => p !== id).length }
      }
      layout.tabDrag = { id, x: ev.clientX, y: ev.clientY, to }
    }
    const up = (ev: PointerEvent) => {
      removeEventListener('pointermove', mv)
      removeEventListener('pointerup', up)
      const d = layout.tabDrag
      layout.tabDrag = null
      if (!live) return toggle(id)
      if (d?.to) {
        const open = !layout.panels[id].collapsed
        dockTo(id, d.to.side, d.to.index)
        layout.panels[id].collapsed = !open
      } else if (Math.abs(ev.clientX - innerWidth / 2) < innerWidth / 2 - 120) float(id, ev.clientX - 120, ev.clientY - 16)
    }
    addEventListener('pointermove', mv)
    addEventListener('pointerup', up)
  }

  function dropBefore(id: PanelId) {
    const t = layout.tabDrag?.to
    if (!t || t.side !== side) return false
    const rest = ids.filter((p) => p !== layout.tabDrag!.id)
    return rest[t.index] === id
  }
  let dropAtEnd = $derived.by(() => {
    const t = layout.tabDrag?.to
    return !!t && t.side === side && t.index >= ids.filter((p) => p !== layout.tabDrag!.id).length
  })
</script>

{#if ids.length || (mode !== 'stack' && layout.tabDrag)}
  <div
    class="dock dock-{side} mode-{mode}"
    class:empty={!shown.length}
    class:hinted={layout.dropHint === side}
    style="--dock-w:{layout.width[side]}px"
  >
    {#if mode !== 'stack'}
      <nav class="dock-tabs" class:drop-end={dropAtEnd} data-strip={side} aria-label="{side} panels">
        {#each ids as id (id)}
          {@const p = layout.panels[id]}
          {@const on = one ? id === layout.active[side] : !p.collapsed}
          <button
            class="dock-tab"
            class:on
            class:dragging={layout.tabDrag?.id === id}
            class:drop-before={dropBefore(id)}
            data-tab={id}
            data-side={side}
            aria-pressed={on}
            title="{p.title}. Click to {on ? 'close' : 'show'}, drag to move."
            onpointerdown={(e) => tabDown(e, id)}
            onkeydown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), toggle(id))}
          >
            <span class="tab-icon" aria-hidden="true">{p.icon}</span><span class="tab-label">{p.title}</span>
          </button>
        {/each}
      </nav>
    {/if}
    <div class="dock-panels" bind:this={panelsEl}>
      {#each shown as id, i (id)}
        {#if i > 0 && !layout.panels[shown[i - 1]].collapsed && !layout.panels[id].collapsed}
          <div
            class="split"
            role="separator"
            aria-orientation="horizontal"
            aria-label="Resize {layout.panels[shown[i - 1]].title} and {layout.panels[id].title}"
            onpointerdown={(e) => splitDown(e, shown[i - 1], id)}
          ></div>
        {:else if i > 0}
          <div class="split still"></div>
        {/if}
        <Panel panel={layout.panels[id]} tabbed={one} closes={mode === 'tabs'}>{@render body(id)}</Panel>
      {/each}
    </div>
    {#if shown.length}
      <div class="dock-resize" role="separator" aria-orientation="vertical" aria-label="Resize {side} dock" onpointerdown={rdown} onpointermove={rmove} onpointerup={() => (resizing = null)}></div>
    {/if}
  </div>
{:else if layout.dropHint === side}
  <div class="dock dock-{side} hinted ghost" style="--dock-w:{layout.width[side]}px"></div>
{/if}
