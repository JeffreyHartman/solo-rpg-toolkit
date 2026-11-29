<!-- PROTOTYPE (#49). One side dock in stack, tabs, or rail mode. -->
<script lang="ts">
  import type { Snippet } from 'svelte'
  import Panel from './Panel.svelte'
  import { layout, toggle, type PanelId, type Side } from './layout.svelte'

  let { side, body }: { side: Side; body: Snippet<[PanelId]> } = $props()

  let mode = $derived(layout.mode[side])
  let ids = $derived(layout.order[side])
  let active = $derived(layout.active[side])
  let resizing: { x: number; w: number } | null = null

  function rdown(e: PointerEvent) {
    resizing = { x: e.clientX, w: layout.width[side] }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  function rmove(e: PointerEvent) {
    if (!resizing) return
    const d = side === 'left' ? e.clientX - resizing.x : resizing.x - e.clientX
    layout.width[side] = Math.max(240, Math.min(720, resizing.w + d))
  }
</script>

{#if ids.length}
  <div
    class="dock dock-{side} mode-{mode}"
    class:empty={mode !== 'stack' && !active}
    class:hinted={layout.dropHint === side}
    style="--dock-w:{layout.width[side]}px"
  >
    {#if mode !== 'stack'}
      <nav class="dock-tabs" aria-label="{side} panels">
        {#each ids as id (id)}
          {@const p = layout.panels[id]}
          <button class="dock-tab" class:on={id === active} aria-pressed={id === active} title={p.title} onclick={() => toggle(id)}>
            <span class="tab-icon" aria-hidden="true">{p.icon}</span><span class="tab-label">{p.title}</span>
          </button>
        {/each}
      </nav>
    {/if}
    <div class="dock-panels">
      {#each ids as id (id)}
        {#if mode === 'stack' || id === active}
          <Panel panel={layout.panels[id]} tabbed={mode !== 'stack'}>{@render body(id)}</Panel>
        {/if}
      {/each}
    </div>
    {#if mode === 'stack' || active}
      <div class="dock-resize" role="separator" aria-orientation="vertical" aria-label="Resize {side} dock" onpointerdown={rdown} onpointermove={rmove} onpointerup={() => (resizing = null)}></div>
    {/if}
  </div>
{:else if layout.dropHint === side}
  <div class="dock dock-{side} hinted ghost" style="--dock-w:{layout.width[side]}px"></div>
{/if}
