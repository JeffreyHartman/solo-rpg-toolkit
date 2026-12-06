<!-- One side dock: a column of tabs at the screen edge and the one open panel. Tabs drag to reorder, change side, or float. -->
<script lang="ts">
  import PanelFrame from './PanelFrame.svelte'
  import { TAB_COLUMN, dockPanel, drag, floatPanel, layout, setCollapsed, setWidth, sideOf, toggleTab } from './layout.svelte'
  import type { Side } from '@solo-rpg/shared/layout'
  import { isAvailable, panelById } from './panels'

  let { side }: { side: Side } = $props()

  const EDGE = 48
  let dock = $derived(layout.docks[side])
  let tabs = $derived(dock.tabs.filter(isAvailable))
  let open = $derived(dock.open !== null && isAvailable(dock.open) ? panelById(dock.open) : undefined)
  let target = $derived(drag.tab?.to?.side === side ? drag.tab.to : null)
  let rest = $derived(drag.tab ? dock.tabs.filter((t) => t !== drag.tab!.id) : dock.tabs)
  let swallowClick = false

  // The target comes from the elements under the pointer, so one drag works across both docks.
  function targetAt(id: string, x: number, y: number): { side: Side; index: number } | null {
    const hits = document.elementsFromPoint(x, y) as HTMLElement[]
    const tab = hits.find((h) => h.dataset?.tab)
    if (tab) {
      const s = tab.dataset.side as Side
      const others = layout.docks[s].tabs.filter((t) => t !== id)
      if (tab.dataset.tab === id) return { side: s, index: layout.docks[s].tabs.indexOf(id) }
      const r = tab.getBoundingClientRect()
      const i = others.indexOf(tab.dataset.tab!)
      return { side: s, index: y > r.top + r.height / 2 ? i + 1 : i }
    }
    const area = hits.find((h) => h.dataset?.dock)
    const s = (area?.dataset.dock as Side | undefined) ?? (x < EDGE ? 'left' : x > innerWidth - EDGE ? 'right' : null)
    return s ? { side: s, index: layout.docks[s].tabs.filter((t) => t !== id).length } : null
  }

  function tabDown(e: PointerEvent, id: string): void {
    if (e.button !== 0) return
    const sx = e.clientX
    const sy = e.clientY
    let live = false
    const move = (ev: PointerEvent) => {
      if (!live && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return
      live = true
      drag.tab = { id, x: ev.clientX, y: ev.clientY, to: targetAt(id, ev.clientX, ev.clientY) }
    }
    const up = (ev: PointerEvent) => {
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', up)
      const to = drag.tab?.to
      drag.tab = null
      if (!live) return
      swallowClick = true
      setTimeout(() => (swallowClick = false))
      if (ev.type === 'pointercancel') return
      if (to) dockPanel(id, to.side, to.index)
      else floatPanel(id, ev.clientX - 120, ev.clientY - 16)
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    addEventListener('pointercancel', up)
  }

  function click(id: string): void {
    if (!swallowClick) toggleTab(id)
  }

  function resizeDown(e: PointerEvent): void {
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    const x0 = e.clientX
    const w0 = dock.width
    el.onpointermove = (ev) => setWidth(side, w0 + (side === 'left' ? ev.clientX - x0 : x0 - ev.clientX))
    el.onpointerup = el.onpointercancel = () => (el.onpointermove = el.onpointerup = el.onpointercancel = null)
  }

  function resizeKey(e: KeyboardEvent): void {
    const grow = side === 'left' ? 'ArrowRight' : 'ArrowLeft'
    const shrink = side === 'left' ? 'ArrowLeft' : 'ArrowRight'
    if (e.key === grow) setWidth(side, dock.width + 16)
    else if (e.key === shrink) setWidth(side, dock.width - 16)
    else return
    e.preventDefault()
  }
</script>

{#if dock.collapsed}
  <button class="show {side}" aria-label="Show the {side} dock" title="Show the {side} dock" onclick={() => setCollapsed(side, false)}>
    {side === 'left' ? '»' : '«'}
  </button>
{:else if tabs.length || open || drag.tab}
  <div class="dock {side}" data-dock={side} class:hinted={drag.edge === side} style="--tab-column:{TAB_COLUMN}px">
    <nav class="tabs" class:drop-end={target && target.index >= rest.length} aria-label="{side} dock">
      {#each tabs as id (id)}
        {@const spec = panelById(id)!}
        <button
          class="tab"
          class:on={dock.open === id}
          class:dragging={drag.tab?.id === id}
          class:drop-before={target && drag.tab?.id !== id && rest[target.index] === id}
          data-tab={id}
          data-side={side}
          aria-pressed={dock.open === id}
          title="{spec.title}. Click to {dock.open === id ? 'close' : 'show'}, drag to move."
          onpointerdown={(e) => tabDown(e, id)}
          onclick={() => click(id)}
        >{spec.title}</button>
      {/each}
      <button class="collapse" aria-label="Hide the {side} dock" title="Hide the {side} dock" onclick={() => setCollapsed(side, true)}>
        {side === 'left' ? '«' : '»'}
      </button>
    </nav>
    {#if open}
      <div class="area" style="width:{dock.width}px">
        {#key open.id}<PanelFrame spec={open} {side} />{/key}
      </div>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (a focusable separator is a resize control) -->
      <div
        class="resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the {side} dock"
        aria-valuenow={dock.width}
        tabindex="0"
        onpointerdown={resizeDown}
        onkeydown={resizeKey}
      ></div>
    {/if}
  </div>
{/if}

<style>
  .dock { position: fixed; top: 0; bottom: 0; display: flex; z-index: 10; max-width: 100vw; }
  .dock.left { left: 0; }
  .dock.right { right: 0; flex-direction: row-reverse; }
  .dock.hinted { outline: 3px dashed var(--accent); outline-offset: -4px; }
  .area { min-width: 0; max-width: calc(100vw - var(--tab-column)); display: flex; flex-direction: column; background: var(--page); padding: 8px 0; }
  .tabs {
    width: var(--tab-column); flex: none; display: flex; flex-direction: column; gap: 4px; padding: 64px 0 12px;
    background: color-mix(in srgb, var(--page) 70%, transparent);
  }
  .tab {
    position: relative; writing-mode: vertical-rl; transform: rotate(180deg); padding: 14px 6px;
    background: var(--page); border: 1px solid var(--edge); color: var(--dim); cursor: grab; touch-action: none; user-select: none;
  }
  .left .tab { border-radius: 0 var(--radius) var(--radius) 0; border-left: none; }
  .right .tab { border-radius: var(--radius) 0 0 var(--radius); border-right: none; }
  .tab.on { color: var(--ink); background: var(--panel-solid); font-weight: 600; }
  .left .tab.on { border-right: 3px solid var(--accent); }
  .right .tab.on { border-left: 3px solid var(--accent); }
  .tab.dragging { opacity: 0.4; }
  /* The tab is turned 180 degrees, so its bottom edge is on top on screen. */
  .tab.drop-before::before { content: ''; position: absolute; left: -2px; right: -2px; bottom: -6px; height: 4px; background: var(--accent); border-radius: var(--radius-s); }
  .tabs.drop-end::after { content: ''; height: 4px; margin: 0 2px; background: var(--accent); border-radius: var(--radius-s); }
  .collapse { margin-top: auto; border: none; background: transparent; color: var(--dim); padding: 4px 0; }
  .resize { width: 8px; margin: 0 -4px; cursor: col-resize; z-index: 1; touch-action: none; }
  .resize:hover, .resize:focus-visible { background: color-mix(in srgb, var(--accent) 40%, transparent); }
  .show { position: fixed; bottom: 12px; z-index: 10; padding: 4px 8px; background: var(--panel); }
  .show.left { left: 0; border-radius: 0 var(--radius) var(--radius) 0; }
  .show.right { right: 0; border-radius: var(--radius) 0 0 var(--radius); }
</style>
