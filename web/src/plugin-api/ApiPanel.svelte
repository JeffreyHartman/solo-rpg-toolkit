<!-- PROTOTYPE (#169). The steps to try, the plugins of the campaign, and the plugin API log of the server and the client. -->
<script lang="ts">
  import type { PluginApiEntry } from '@solo-rpg/shared/protocol'
  import { act, game } from '../lib/socket.svelte'
  import { client } from './api.svelte'

  type View = 'try' | 'play' | 'load' | 'problems'
  let view: View = $state('try')

  let all = $derived([...(game.pluginApi?.log ?? []), ...client.log].sort((a, b) => a.at - b.at))
  let rows = $derived.by((): PluginApiEntry[] => {
    if (view === 'play') return all.filter((e) => e.phase !== 'load').toReversed()
    if (view === 'load') return all.filter((e) => e.phase === 'load')
    if (view === 'problems') return all.filter((e) => e.outcome !== 'ok').toReversed()
    return []
  })
  let problems = $derived(all.filter((e) => e.outcome !== 'ok').length)
  let has = (name: string) => client.plugins.includes(name)

  const STEPS: { plugin: string; title: string; steps: string[]; tests: string }[] = [
    {
      plugin: 'item_piles', title: 'Item Piles', tests: 'G1, G2, A9, G17',
      steps: [
        'Open the Piles panel. The Gatehouse has no pile.',
        'On the party sheet, use "Leave here" on a Torch of Brannoc. The pile shows it, and Brannoc has one Torch less.',
        'Move to the Long Hall. A hidden pile shows only now: the browser did not get it before.',
        'Take the chalice to Wren, then "Take all" to the party.',
        'Try "Mark the pile on the map" and "Try a direct write". The engine refuses both.',
      ],
    },
    {
      plugin: 'midi_qol', title: 'Midi-QOL', tests: 'A11, G8',
      steps: [
        'Start a test fight below, then attack a goblin from the actions.',
        'The attack shows as one combo card. The plain OSE cards fold into harness notes.',
        'A natural 20 doubles the damage dice. When an attack fells a goblin, answer the cleave call.',
        'Open the campaign "Override clash" from the Main menu. It does not open: two modules override ose.attack.',
      ],
    },
    {
      plugin: 'dice_so_nice', title: 'Dice So Nice', tests: 'G3, G6, A1 open tier',
      steps: [
        'Each card with dice waits for the 3D dice, then shows with the same numbers.',
        'Change "Dice colors" in the campaign settings. The next roll uses them.',
      ],
    },
    {
      plugin: 'monks_combat', title: "Monk's Combat Details", tests: 'G5, G2, G9, G16, A9',
      steps: [
        'In a fight, the Combat panel has a turn bar, and monsters stay hidden until their first turn.',
        'Each round and each turn shows a banner. "Open the party sheet" opens the Party panel.',
        '"Mark defeated" on a goblin: the engine refuses it, because a module cannot set out.',
        'Combat Notes wraps the same panel, under Monk\'s. Both load.',
      ],
    },
  ]
</script>

<section class="api">
  <header>
    <b>Plugin API</b>
    <span class="dim">prototype for #169, version {game.pluginApi?.version ?? '?'}</span>
  </header>
  <div class="views" role="group" aria-label="Show">
    <button aria-pressed={view === 'try'} onclick={() => (view = 'try')}>Try</button>
    <button aria-pressed={view === 'play'} onclick={() => (view = 'play')}>In play</button>
    <button aria-pressed={view === 'load'} onclick={() => (view = 'load')}>At load</button>
    <button aria-pressed={view === 'problems'} onclick={() => (view = 'problems')}>Refused {problems ? `(${problems})` : ''}</button>
  </div>

  <div class="scroll body">
    {#if view === 'try'}
      <div class="tools">
        <button class="primary" disabled={!game.state?.active_map || !!game.state?.combat} onclick={() => act({ type: 'proto_tools.test_fight' })}>
          Start a test fight here
        </button>
        <span class="dim">Three goblins join the party's area. A test tool, not a module.</span>
      </div>
      {#each STEPS.filter((s) => has(s.plugin)) as module (module.plugin)}
        <article>
          <h3>{module.title} <span class="dim">{module.tests}</span></h3>
          <ol>{#each module.steps as step, i (i)}<li>{step}</li>{/each}</ol>
        </article>
      {/each}
      <article>
        <h3>Plugins</h3>
        <ul class="plugins">
          {#each game.pluginApi?.plugins ?? [] as p (p.name)}
            <li><span>{p.name}</span> <span class="dim">{p.kind}{p.assets ? ', assets' : ''}{client.plugins.includes(p.name) && hasClient(p.name) ? ', client half' : ''}</span></li>
          {/each}
        </ul>
      </article>
    {:else}
      <ul class="log">
        {#each rows as row, i (i)}
          <li class={row.outcome}>
            <div class="head">
              <span class="plugin">{row.plugin}</span>
              <code>{row.call}</code>
            </div>
            <div class="meta">
              <span class="tier {row.tier}">{row.tier === 'gap' ? `gap fix ${row.tests}` : `${row.tier} ${row.tests}`}</span>
              {#if row.phase === 'client'}<span class="dim">web</span>{/if}
              {#if row.outcome !== 'ok'}<span class="outcome">{row.outcome}</span>{/if}
            </div>
            {#if row.detail}<div class="detail">{row.detail}</div>{/if}
          </li>
        {:else}
          <li class="dim">Nothing yet.</li>
        {/each}
      </ul>
    {/if}
  </div>
</section>

<script lang="ts" module>
  const CLIENTS = Object.keys(import.meta.glob('../plugins/*/client.ts'))
  function hasClient(name: string): boolean {
    return CLIENTS.includes(`../plugins/${name}/client.ts`)
  }
</script>

<style>
  .api { display: flex; flex-direction: column; gap: 8px; height: 100%; }
  header { display: flex; flex-direction: column; }
  header .dim { font-size: 12px; }
  .views { display: flex; gap: 6px; flex-wrap: wrap; }
  .views button[aria-pressed='true'] { border-color: var(--accent); background: var(--accent-fill); }
  .body { flex: 1; display: flex; flex-direction: column; gap: 10px; }
  .tools { display: flex; flex-direction: column; gap: 4px; padding-bottom: 8px; border-bottom: 1px solid var(--edge); }
  .tools .dim { font-size: 12px; }
  h3 { margin: 0 0 4px; font-size: 14px; }
  h3 .dim { font-weight: normal; font-size: 12px; margin-left: 4px; }
  ol { margin: 0; padding-left: 1.3em; font-size: 13px; line-height: 1.45; }
  ol li + li { margin-top: 3px; }
  .plugins { margin: 0; padding: 0; list-style: none; font-size: 13px; }
  .log { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 6px; font-size: 12px; }
  .log li { border-left: 3px solid var(--edge); padding: 2px 0 2px 8px; }
  .log li.refused { border-left-color: var(--bad); }
  .log li.warned { border-left-color: var(--mixed); }
  .head { display: flex; gap: 6px; align-items: baseline; flex-wrap: wrap; }
  .plugin { font-weight: 600; }
  code { font-size: 12px; overflow-wrap: anywhere; }
  .meta { display: flex; gap: 8px; margin-top: 1px; }
  .tier.stable { color: var(--good); }
  .tier.open { color: var(--mixed); }
  .tier.gap { color: var(--accent); }
  .outcome { color: var(--bad); font-weight: 600; }
  .warned .outcome { color: var(--mixed); }
  .detail { color: var(--dim); margin-top: 1px; overflow-wrap: anywhere; }
</style>
