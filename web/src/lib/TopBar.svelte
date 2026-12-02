<!-- The top bar: the menu button, the campaign name, and the context reading against the budget. The session controls are in the menu. -->
<script lang="ts">
  import ThemeMenu from './ThemeMenu.svelte'
  import { control, game, listCampaigns } from './socket.svelte'

  let { ondrawer, onsettings }: { ondrawer: () => void; onsettings: () => void } = $props()

  let open = $state(false)
  let root = $state<HTMLElement>()
  let reading = $derived(game.context)
  let budget = $derived(game.settings?.referee?.budget ?? 0)

  function kilo(tokens: number): string {
    return tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k` : String(tokens)
  }

  function items(): HTMLElement[] {
    return [...(root?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])]
  }

  function toggle(): void {
    open = !open
    if (open) queueMicrotask(() => items()[0]?.focus())
  }

  function close(refocus = false): void {
    open = false
    if (refocus) root?.querySelector<HTMLElement>('.menubutton')?.focus()
  }

  function run(action: () => void): void {
    close()
    action()
  }

  function onkeydown(event: KeyboardEvent): void {
    if (!open) return
    if (event.key === 'Escape') {
      event.preventDefault()
      close(true)
      return
    }
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    const list = items()
    if (!step || !list.length) return
    event.preventDefault()
    const at = list.indexOf(document.activeElement as HTMLElement)
    list[(at + step + list.length) % list.length].focus()
  }

  function outside(event: PointerEvent): void {
    if (open && root && !root.contains(event.target as Node)) close()
  }

  // Captured, so that a map or panel that stops the event still closes the menu.
  $effect(() => {
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  })

  function newSession(): void {
    if (confirm('Start a new session? The Referee starts a new conversation from the state and the vault.')) {
      control('new_session')
    }
  }

  function endSession(): void {
    if (confirm('End the session? The Referee writes the session note and updates the records.')) {
      control('end_session')
    }
  }
</script>

<svelte:document onkeydown={onkeydown} />

<header class="bar" bind:this={root}>
  <button class="menubutton" aria-haspopup="menu" aria-expanded={open} onclick={toggle}>Menu</button>
  <b class="name">{game.campaign?.name ?? ''}</b>
  <button
    class="reading"
    class:over={reading?.over}
    onclick={ondrawer}
    title={reading?.over ? 'The context is over the budget. Compact or start a new session when it suits you.' : 'Show what the Referee got this turn'}
  >
    Context {reading?.tokens != null ? kilo(reading.tokens) : '–'} / {kilo(reading?.budget ?? budget)}
    {#if reading?.over}<span class="tag">over budget</span>{/if}
  </button>
  {#if open}
    <div class="menu" role="menu" aria-label="Menu">
      <button role="menuitem" onclick={() => run(listCampaigns)}>Main menu</button>
      <button role="menuitem" disabled={game.control !== null} onclick={() => run(newSession)}>New session</button>
      <button role="menuitem" disabled={game.control !== null} onclick={() => run(endSession)}>
        {game.control === 'end_session' ? 'Ending…' : 'End session'}
      </button>
      <button role="menuitem" disabled={game.control !== null} onclick={() => run(() => control('compact'))}>
        {game.control === 'compact' ? 'Compacting…' : 'Compact'}
      </button>
      <button role="menuitem" onclick={() => run(onsettings)}>Settings</button>
      <div class="theme"><ThemeMenu /></div>
    </div>
  {/if}
</header>

<style>
  .bar { position: relative; display: flex; align-items: center; gap: 10px; }
  .name { font-weight: bold; }
  .reading.over { border-color: var(--mixed); color: var(--mixed); }
  .tag { margin-left: 4px; font-size: 12px; }
  button:disabled { opacity: 0.5; cursor: default; }
  .menu {
    position: absolute; top: calc(100% + 8px); left: 0; z-index: 3; min-width: 200px; padding: 6px;
    display: flex; flex-direction: column; gap: 4px; align-items: stretch;
    background: var(--panel-solid); border: 1px solid var(--edge); border-radius: var(--radius); box-shadow: var(--shadow);
  }
  .menu button { text-align: left; }
  .theme { padding: 4px 6px 2px; }
</style>
