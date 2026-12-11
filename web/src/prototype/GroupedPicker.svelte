<!-- PROTOTYPE (#131). A long choice in named groups with a filter, for an input with `groups`, such as the 47 meaning tables. -->
<script lang="ts">
  let {
    groups, value, label, disabled = false, onpick,
  }: {
    groups: { label: string; choices: string[] }[]
    value: string
    label: string
    disabled?: boolean
    onpick: (choice: string) => void
  } = $props()

  let open = $state(false)
  let query = $state('')
  let shown = $derived(
    groups
      .map((g) => ({ label: g.label, choices: g.choices.filter((c) => c.toLowerCase().includes(query.trim().toLowerCase())) }))
      .filter((g) => g.choices.length),
  )

  function pick(choice: string): void {
    onpick(choice)
    open = false
    query = ''
  }

  function key(e: KeyboardEvent): void {
    if (e.key === 'Escape' && open) {
      e.stopPropagation()
      open = false
    } else if (e.key === 'Enter' && open) {
      e.preventDefault()
      const first = shown[0]?.choices[0]
      if (first) pick(first)
    }
  }
</script>

<div class="picker">
  {#if open}
    <!-- svelte-ignore a11y_autofocus (the player opened the picker to type in it) -->
    <input
      type="search" autofocus placeholder="Filter the {groups.reduce((n, g) => n + g.choices.length, 0)} tables"
      aria-label="Filter {label}" bind:value={query} onkeydown={key}
    />
    <div class="options scroll" role="listbox" aria-label={label}>
      {#each shown as group (group.label)}
        <div class="group dim">{group.label}</div>
        <div class="set">
          {#each group.choices as choice (choice)}
            <button type="button" role="option" aria-selected={choice === value} class:on={choice === value} onclick={() => pick(choice)}>{choice}</button>
          {/each}
        </div>
      {:else}
        <div class="dim">No table has “{query.trim()}” in its name.</div>
      {/each}
    </div>
  {:else}
    <button type="button" class="current" aria-haspopup="listbox" aria-label="{label}: {value}" {disabled} onclick={() => (open = true)}>
      <span>{value}</span><span class="dim">change</span>
    </button>
  {/if}
</div>

<style>
  .picker { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
  .current { display: flex; justify-content: space-between; gap: 8px; text-align: left; }
  .current span:first-child { font: 600 15px var(--font-story); }
  .current .dim { font-size: 12px; }
  input { width: 100%; }
  .options { max-height: 168px; border: 1px solid var(--edge); border-radius: var(--radius); padding: 4px 6px; background: var(--page); }
  .group { font-size: 12px; margin: 4px 0 2px; }
  .set { display: flex; flex-wrap: wrap; gap: 3px; }
  .set button { padding: 1px 7px; font-size: 13px; }
  .set button.on { border-color: var(--accent); background: var(--accent-fill); }
</style>
