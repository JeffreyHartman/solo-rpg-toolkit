<!-- One feature icon in map units, centred on the feature point; `r` is its radius. -->
<script lang="ts">
  import type { FeatureIcon } from './mapLooks'

  let { icon, at, r }: { icon: FeatureIcon; at: [number, number]; r: number } = $props()
</script>

<g class="feature" data-feature={icon} transform="translate({at[0]} {at[1]})">
  {#if icon === 'pillar'}
    <circle class="solid" r={r * 0.7} />
  {:else if icon === 'statue'}
    <circle class="ring" r={r} /><circle class="ink" r={r * 0.45} />
  {:else if icon === 'altar' || icon === 'chest'}
    <rect class={icon === 'chest' ? 'ink' : 'solid'} x={-r} y={-r * 0.6} width={r * 2} height={r * 1.2} />
  {:else if icon === 'well'}
    <circle class="water" r={r * 0.8} /><circle class="ring" r={r} />
  {:else if icon === 'fire'}
    <circle class="fire glow" r={r * 1.6} /><circle class="fire" r={r * 0.55} />
  {:else if icon === 'tree'}
    <circle class="tree" r={r * 1.1} />
  {:else if icon === 'pit'}
    <circle class="pit" r={r} />
  {:else if icon === 'stairs'}
    <rect class="ring" x={-r} y={-r} width={r * 2} height={r * 2} />
    <path class="line" d="M{-r} {-r / 3}H{r}M{-r} {r / 3}H{r}" />
  {:else if icon === 'shop'}
    <rect class="solid" x={-r * 0.8} y={-r * 0.2} width={r * 1.6} height={r * 1.1} />
    <path class="ink" d="M{-r * 0.8} {-r}H{r * 0.8}L{r * 1.1} {-r * 0.1}H{-r * 1.1}Z" />
  {:else if icon === 'inn'}
    <circle class="ring" cx={r * 0.55} cy={r * 0.15} r={r * 0.45} />
    <rect class="solid" x={-r * 0.9} y={-r * 0.8} width={r * 1.4} height={r * 1.8} />
    <rect class="ink" x={-r * 0.9} y={-r * 0.8} width={r * 1.4} height={r * 0.5} />
  {:else if icon === 'temple'}
    <path class="ink" d="M{-r * 1.1} {-r * 0.3}L0 {-r}L{r * 1.1} {-r * 0.3}Z" />
    <path class="line" d="M{-r * 0.7} {-r * 0.3}V{r * 0.8}M0 {-r * 0.3}V{r * 0.8}M{r * 0.7} {-r * 0.3}V{r * 0.8}M{-r * 1.1} {r * 0.9}H{r * 1.1}" />
  {:else}
    <rect class="ink" x={-r * 0.45} y={-r * 0.45} width={r * 0.9} height={r * 0.9} transform="rotate(45)" />
  {/if}
</g>

<style>
  .feature { pointer-events: none; }
  .solid { fill: var(--map-icon-fill); stroke: var(--map-icon); stroke-width: calc(var(--map-line-w) * var(--u) * 0.5px); }
  .ring { fill: none; stroke: var(--map-icon); stroke-width: calc(var(--map-line-w) * var(--u) * 0.6px); }
  .ink { fill: var(--map-icon); }
  .line { stroke: var(--map-icon); stroke-width: calc(var(--map-line-w) * var(--u) * 0.5px); }
  .water { fill: var(--map-water); }
  .fire { fill: var(--map-fire); }
  .fire.glow { opacity: 0.2; }
  .tree { fill: var(--map-tree); }
  .pit { fill: var(--map-chasm); stroke: var(--map-wall); stroke-width: calc(var(--map-line-w) * var(--u) * 0.5px); }
</style>
