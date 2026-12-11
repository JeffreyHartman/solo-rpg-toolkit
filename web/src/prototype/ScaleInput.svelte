<!-- PROTOTYPE (#131). An ordered choice as one row of steps, for an input with `display: 'scale'`, such as the odds of a fate check. -->
<script lang="ts">
  let {
    choices, value, label, disabled = false, onpick,
  }: {
    choices: string[]
    value: string
    label: string
    disabled?: boolean
    onpick: (choice: string) => void
  } = $props()

  let at = $derived(Math.max(0, choices.indexOf(value)))

  function key(e: KeyboardEvent): void {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const next = choices[Math.max(0, Math.min(choices.length - 1, at + step))]
    if (next !== value) onpick(next)
  }
</script>

<div class="scale" role="radiogroup" aria-label={label} style="--steps:{choices.length}">
  {#each choices as choice, i (choice)}
    <button
      type="button" role="radio" class="step" class:on={i === at} class:below={i < at}
      aria-checked={i === at} aria-label={choice} title={choice} tabindex={i === at ? 0 : -1} {disabled}
      onclick={() => onpick(choice)} onkeydown={key}
    ></button>
  {/each}
  <span class="value" aria-hidden="true">{value}</span>
</div>

<style>
  .scale { display: grid; grid-template-columns: repeat(var(--steps), minmax(0, 1fr)); gap: 2px; align-items: end; }
  .step { height: 20px; padding: 0; border-radius: var(--radius-s); background: var(--raise); }
  .step.below { background: color-mix(in srgb, var(--accent) 28%, var(--raise)); }
  .step.on { background: var(--accent); border-color: var(--accent); height: 26px; }
  .value { grid-column: 1 / -1; font: 600 15px var(--font-story); margin-top: 2px; }
</style>
