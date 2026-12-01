<!-- The table: the map fills the screen, a tab dock sits at each side, and the bars float over the map between the docks. -->
<script lang="ts">
  import { untrack } from 'svelte'
  import CampaignScreen from './lib/CampaignScreen.svelte'
  import CharacterCreation from './lib/CharacterCreation.svelte'
  import CharacterSheet from './lib/CharacterSheet.svelte'
  import Dock from './lib/Dock.svelte'
  import JudgmentCard from './lib/JudgmentCard.svelte'
  import LightLine from './lib/LightLine.svelte'
  import LibraryScreen from './lib/LibraryScreen.svelte'
  import MapOptions from './lib/MapOptions.svelte'
  import MapView from './lib/MapView.svelte'
  import PanelFrame from './lib/PanelFrame.svelte'
  import ProposalCard from './lib/ProposalCard.svelte'
  import RollForm from './lib/RollForm.svelte'
  import RollMenu from './lib/RollMenu.svelte'
  import SettingsMenu from './lib/SettingsMenu.svelte'
  import TopBar from './lib/TopBar.svelte'
  import { activeMap, partyArea } from './lib/maps'
  import { backToParty, viewedMapId } from './lib/mapView.svelte'
  import { SIDES, TAB_COLUMN, closePanel, conceal, drag, layout, loadLayout, reveal, type Side } from './lib/layout.svelte'
  import { PANELS, isAvailable, panelById } from './lib/panels'
  import { adoptPreferences, watchPreferences } from './lib/preferences.svelte'
  import { roll } from './lib/roll.svelte'
  import { sheet } from './lib/sheet.svelte'
  import { act, askReferee, game, listCampaigns } from './lib/socket.svelte'

  loadLayout(null, PANELS)
  watchPreferences()
  $effect(() => {
    const saved = game.preferences
    if (saved) untrack(() => adoptPreferences(saved))
  })

  let settingsOpen = $state(false)
  let pending = $derived(game.state?.proposals?.pending ?? [])
  let judgments = $derived(game.state?.judgments?.pending ?? [])

  let rolling = $derived(game.procedures.find((p) => p.name === roll.procedure))
  let sheetMember = $derived(game.state?.party.members.find((m) => m.name === sheet.member))
  let viewed = $derived(game.state ? viewedMapId(game.state) : null)
  let here = $derived(game.state ? partyArea(game.state) : null)
  let floating = $derived(layout.floating.filter((f) => isAvailable(f.id)))

  /** How far a dock reaches into the screen, so the bars over the map stay clear of it. */
  function inset(side: Side): number {
    const d = layout.docks[side]
    if (d.collapsed) return 0
    const tabs = d.tabs.some(isAvailable) ? TAB_COLUMN : 0
    return tabs + (d.open !== null && isAvailable(d.open) ? d.width : 0)
  }

  // A panel that follows the game, such as combat, comes into view when it starts and leaves when it ends.
  const shown = new Map<string, boolean>()
  $effect(() => {
    for (const spec of PANELS.filter((p) => p.follows)) {
      const now = isAvailable(spec.id)
      if (now && !shown.get(spec.id)) reveal(spec.id)
      if (!now && shown.get(spec.id)) conceal(spec.id)
      shown.set(spec.id, now)
    }
  })

  function toggleContext(): void {
    const open = SIDES.some((s) => layout.docks[s].open === 'context')
    if (open) closePanel('context')
    else reveal('context')
  }
</script>

<LibraryScreen />
<CampaignScreen />
{#if game.state && !game.library && game.atTable}
  <div class="map"><MapView snapshot={game.state} /></div>
  <div class="stage" style="--left-inset:{inset('left')}px;--right-inset:{inset('right')}px">
    <div class="top">
      <div class="column">
        <div class="bar status">
          <span class="mapname">{activeMap(game.state)?.name ?? 'No map yet'}</span>
          <span>{here?.name}</span>
          <span class="dim">session {game.state.session}</span>
          {#if game.status.clock}<span class="dim">{game.status.clock}</span>{/if}
          <LightLine sources={game.state.light ?? []} members={game.state.party.members} known={game.status.light_sources} />
          {#if !game.connected}<span class="offline">Disconnected, retrying…</span>{/if}
        </div>
        <div class="bar"><MapOptions snapshot={game.state} /></div>
        {#if viewed}
          <div class="bar viewing">
            <span>Viewing <b>{game.state.maps[viewed].name}</b>, not where the party is.</span>
            <button onclick={backToParty}>Back to the party</button>
          </div>
        {/if}
      </div>
      <div class="bar"><TopBar ondrawer={toggleContext} onsettings={() => (settingsOpen = !settingsOpen)} /></div>
    </div>
    {#if settingsOpen}
      <div class="bar settings"><SettingsMenu onclose={() => (settingsOpen = false)} /></div>
    {/if}
    <div class="bottom">
      {#if pending.length || judgments.length}
        <fieldset class="bar proposals" disabled={game.refereeBusy}>
          {#each judgments as judgment (judgment.id)}<JudgmentCard {judgment} />{/each}
          {#each pending as proposal (proposal.id)}<ProposalCard {proposal} />{/each}
        </fieldset>
      {/if}
      <nav class="bar actions">
        <button onclick={listCampaigns}>Campaigns</button>
        <button onclick={askReferee}>Ask the Referee</button>
        <RollMenu />
        {#each game.actions as a (a.id)}
          <button disabled={game.refereeBusy} onclick={() => act(a.command)}>{a.label}</button>
        {/each}
      </nav>
    </div>
  </div>
  <Dock side="left" />
  <Dock side="right" />
  {#each floating as f (f.id)}
    <PanelFrame spec={panelById(f.id)!} side="float" />
  {/each}
  {#if drag.tab}
    <div class="ghost" class:flip={drag.tab.x > innerWidth / 2} style="left:{drag.tab.x + 12}px;top:{drag.tab.y + 8}px">
      {panelById(drag.tab.id)?.title}: {drag.tab.to ? `dock ${drag.tab.to.side}` : 'float'}
    </div>
  {/if}
  {#if sheetMember}<CharacterSheet member={sheetMember} fields={game.fields.member} />{/if}
  {#if sheet.party}<CharacterSheet member={game.state.party} fields={game.fields.party} who="party" title="Party" />{/if}
  {#if rolling}<RollForm procedure={rolling} filled={roll.filled} />{/if}
  {#if game.state.party.members.length === 0}<CharacterCreation form={game.creation} />{/if}
{:else if !game.library && !game.campaign}
  <p class="waiting dim">Connecting to the harness…</p>
{/if}

<style>
  .map { position: fixed; inset: 0; }
  .stage {
    position: fixed; top: 12px; bottom: 12px; left: calc(var(--left-inset) + 12px); right: calc(var(--right-inset) + 12px);
    display: flex; flex-direction: column; justify-content: space-between; gap: 8px; pointer-events: none; min-width: 0;
  }
  .stage > *, .top > *, .bottom > * { pointer-events: auto; }
  .top, .bottom { pointer-events: none; display: flex; flex-wrap: wrap; gap: 8px; }
  .top { justify-content: space-between; align-items: flex-start; }
  .bottom { flex-direction: column; align-items: flex-end; }
  .bar { background: var(--panel); border: 1px solid var(--edge); border-radius: var(--radius); padding: 8px 12px; max-width: 100%; }
  .column { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; pointer-events: none; min-width: 0; }
  .column > * { pointer-events: auto; }
  .status { position: relative; display: flex; flex-wrap: wrap; gap: 4px 12px; }
  .mapname { font-weight: bold; }
  .viewing { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; border-color: var(--accent); }
  .offline { color: var(--mixed); }
  .settings { position: absolute; top: 60px; right: 0; width: min(340px, 100%); z-index: 2; }
  .actions { display: flex; flex-wrap: wrap; gap: 6px; max-width: min(480px, 100%); }
  .proposals { margin: 0; min-width: 0; width: min(380px, 100%); display: flex; flex-direction: column; gap: 8px; max-height: 50vh; overflow-y: auto; }
  .ghost {
    position: fixed; z-index: 100; pointer-events: none; white-space: nowrap; padding: 3px 10px; font-size: 13px;
    background: var(--panel-solid); border: 1px solid var(--accent); border-radius: var(--radius-s); box-shadow: var(--shadow);
  }
  .ghost.flip { transform: translateX(calc(-100% - 24px)); }
  .waiting { padding: 24px; }
  .bottom :global(button:disabled) { opacity: 0.5; cursor: default; }
</style>
