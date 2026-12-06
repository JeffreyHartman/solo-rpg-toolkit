<!-- One door in map units at `at`, as a map door symbol turned across the passage, or as an upright icon. `angle` is the passage direction in degrees; `g` is one grid space. A found trap adds a warning mark beside the door, and `ontrap` gets its text while the pointer is on the mark. -->
<script lang="ts">
  import type { DoorState } from '@solo-rpg/shared/protocol'

  let {
    id, state, at, angle, g, icon, reach, trap, onclick, ontrap,
  }: {
    id: string
    state: DoorState
    at: [number, number]
    angle: number
    g: number
    icon: boolean
    reach: boolean
    trap?: string
    onclick: () => void
    ontrap: (text: string | null, e: PointerEvent) => void
  } = $props()

  const NAMES: Record<DoorState, string> = { open: 'Open door', closed: 'Closed door', locked: 'Locked door' }
  let half = $derived(g * 0.4)
  let thick = $derived(g * 0.13)
</script>

<g
  class="door s-{state}"
  class:reach
  data-door={id}
  data-door-state={state}
  data-door-look={icon ? 'icon' : 'symbol'}
  transform="translate({at[0]} {at[1]})"
  role="button"
  tabindex={reach ? 0 : -1}
  aria-label={NAMES[state]}
  onclick={(e) => { e.stopPropagation(); onclick() }}
  onkeydown={(e) => e.key === 'Enter' && onclick()}
>
  <circle class="hit" r={g * 0.6} />
  {#if icon}
    <circle class="badge" r={g * 0.45} />
    {#if state === 'locked'}
      <path class="stroke" d="M{-g * 0.1} {-g * 0.02}v{-g * 0.08}a{g * 0.1} {g * 0.1} 0 0 1 {g * 0.2} 0v{g * 0.08}" />
      <rect class="ink" x={-g * 0.16} y={-g * 0.03} width={g * 0.32} height={g * 0.22} rx={g * 0.03} />
    {:else if state === 'closed'}
      <rect class="stroke" x={-g * 0.13} y={-g * 0.22} width={g * 0.26} height={g * 0.42} />
      <circle class="ink" cx={g * 0.06} cy={0} r={g * 0.03} />
    {:else}
      <rect class="stroke" x={-g * 0.13} y={-g * 0.22} width={g * 0.26} height={g * 0.42} />
      <path class="ink" d="M{-g * 0.13} {-g * 0.22}l{g * 0.15} {g * 0.06}v{g * 0.42}l{-g * 0.15} {-g * 0.06}Z" />
    {/if}
  {:else}
    <g transform="rotate({angle})">
      {#if state === 'open'}
        <rect class="leaf" x={0} y={-half} width={half * 1.8} height={thick} />
      {:else}
        <rect class="leaf" x={-thick / 2} y={-half} width={thick} height={half * 2} />
        {#if state === 'locked'}<rect class="ink" x={-thick / 2} y={-half} width={thick} height={half * 2} /><circle class="keyhole" r={thick * 0.3} />{/if}
      {/if}
    </g>
  {/if}
  {#if trap}
    <g
      class="trap"
      data-trap={id}
      transform="translate({g * 0.55} {-g * 0.55})"
      role="img"
      aria-label="Trap: {trap}"
      onpointerenter={(e) => ontrap(trap, e)}
      onpointermove={(e) => ontrap(trap, e)}
      onpointerleave={(e) => ontrap(null, e)}
    >
      <path class="warn" d="M0 {-g * 0.3}L{g * 0.28} {g * 0.2}H{-g * 0.28}Z" />
      <text class="warn-ink" y={g * 0.12} font-size={g * 0.3}>!</text>
    </g>
  {/if}
</g>

<style>
  .door { cursor: default; }
  .door:focus { outline: none; }
  .hit { fill: transparent; }
  .leaf { fill: var(--map-floor); stroke: var(--map-wall); stroke-width: calc(var(--map-line-w) * var(--u) * 0.8px); }
  .ink { fill: var(--map-wall); }
  .keyhole { fill: var(--map-floor); }
  .badge { fill: var(--map-ink-bg); stroke: var(--map-ink); stroke-width: calc(var(--map-line-w) * var(--u) * 0.6px); }
  [data-door-look='icon'] .ink { fill: var(--map-ink); }
  .stroke { fill: none; stroke: var(--map-ink); stroke-width: calc(var(--map-line-w) * var(--u) * 0.6px); }
  .reach { cursor: pointer; }
  .warn { fill: var(--bad); stroke: var(--map-ink-bg); stroke-width: calc(var(--map-line-w) * var(--u) * 0.5px); stroke-linejoin: round; }
  .warn-ink { fill: var(--map-ink-bg); font-weight: 700; text-anchor: middle; pointer-events: none; }
  .trap { cursor: help; }
  .reach:hover .leaf, .reach:hover .badge, .reach:focus-visible .leaf, .reach:focus-visible .badge {
    stroke: var(--accent); filter: drop-shadow(0 0 3px var(--map-glow));
  }
</style>
