<!-- PROTOTYPE (#108). The line pictograms of the prototype designs, drawn on a 16 by 16 grid. -->
<script lang="ts">
  export type GlyphName =
    | 'search' | 'listen' | 'door' | 'trap' | 'light' | 'dark' | 'wander' | 'edit' | 'roll' | 'foe' | 'rest' | 'note'
    | 'sword' | 'scales' | 'route' | 'deed'

  let { name, size = 16 }: { name: GlyphName; size?: number } = $props()
</script>

<svg class="glyph" viewBox="0 0 16 16" width={size} height={size} aria-hidden="true">
  {#if name === 'search'}
    <circle cx="6.8" cy="6.8" r="4.3" /><path d="M10 10l4 4" />
  {:else if name === 'listen'}
    <path d="M5 7.2a3.6 3.6 0 0 1 7.2 0c0 2.3-2.3 2.6-2.3 4.7a1.9 1.9 0 0 1-3.6.8" /><path d="M7.3 7.3a1.4 1.4 0 0 1 2.7 0" />
  {:else if name === 'door'}
    <path d="M4 14.2V6a4 4 0 0 1 8 0v8.2z" /><circle class="fill" cx="10" cy="9.8" r="0.7" /><path d="M2.5 14.2h11" />
  {:else if name === 'trap'}
    <path d="M8 1.5v6" /><path d="M2.8 8.2a5.3 5.3 0 0 0 10.4 0c-1.6 1-3.3 1.5-5.2 1.5S4.400 9.2 2.800 8.200z" />
  {:else if name === 'light'}
    <path d="M8 1.6c2.200 2.300 3.600 4 3.600 6.200a3.600 3.600 0 0 1-7.200 0c0-1.500.8-2.500 1.700-3.400.1 1 .6 1.700 1.300 2C7.500 5 7.600 3.200 8 1.600z" /><path d="M6.300 14.400h3.400" />
  {:else if name === 'dark'}
    <path d="M12.800 9.900A5.600 5.600 0 0 1 6.100 3.200a5.600 5.600 0 1 0 6.700 6.700z" />
  {:else if name === 'wander'}
    <path d="M4 2.500l1.600 11M8 2.500l.6 11M12 2.500l-.4 11" />
  {:else if name === 'edit'}
    <path d="M13.500 2.500c-5 .6-8.200 3.600-9.300 8.500l-1.200 2.500 2.500-1.200c4.900-1.100 7.900-4.300 8.500-9.300z" /><path d="M3.200 13.300l5-5" />
  {:else if name === 'roll'}
    <rect x="2.500" y="2.500" width="11" height="11" rx="2.200" /><circle class="fill" cx="5.600" cy="5.600" r="0.9" /><circle class="fill" cx="8" cy="8" r="0.9" /><circle class="fill" cx="10.400" cy="10.400" r="0.9" />
  {:else if name === 'foe'}
    <path d="M4.300 8.200a3.700 3.700 0 0 1 7.400 0c0 1.500-.8 2.300-1.500 2.800v2.500H5.800V11c-.7-.5-1.500-1.300-1.500-2.800z" /><path d="M5 5.200C3.600 4.600 2.600 3.600 2.200 2M11 5.200c1.400-.6 2.400-1.600 2.800-3.200" /><circle class="fill" cx="6.600" cy="8.300" r="0.8" /><circle class="fill" cx="9.400" cy="8.300" r="0.8" />
  {:else if name === 'rest'}
    <path d="M4.300 2h7.400M4.300 14h7.400" /><path d="M5 2c0 3.200 3 4 3 6s-3 2.800-3 6M11 2c0 3.200-3 4-3 6s3 2.800 3 6" />
  {:else if name === 'sword'}
    <path d="M13.800 2.200L6 10" /><path d="M13.800 2.200l-3.200.5M13.800 2.200l-.5 3.200" /><path d="M4.200 8.800l3 3" /><path d="M5.600 10.400L2.600 13.400" />
  {:else if name === 'scales'}
    <path d="M8 2.200v11.600M5 13.800h6M3 4.500h10" /><path d="M3 4.500L1.400 9a1.800 1.800 0 0 0 3.200 0zM13 4.500L11.400 9a1.800 1.800 0 0 0 3.200 0z" />
  {:else if name === 'route'}
    <path d="M3.500 12.500c2.500-.5 2-3.500 4.500-4.500s2.500-3 4.500-4.500" stroke-dasharray="1.500 2" /><circle class="fill" cx="3.300" cy="12.700" r="1.300" /><circle cx="12.700" cy="3.300" r="1.500" />
  {:else if name === 'deed'}
    <path d="M8 1.800l1.700 4.500 4.500 1.700-4.500 1.700L8 14.200l-1.700-4.500-4.500-1.700 4.500-1.700z" />
  {:else}
    <circle class="fill" cx="8" cy="8" r="1.600" />
  {/if}
</svg>

<style>
  .glyph { flex: none; fill: none; stroke: currentColor; stroke-width: 1.400; stroke-linecap: round; stroke-linejoin: round; vertical-align: -0.180em; }
  .fill { fill: currentColor; stroke: none; }
</style>
