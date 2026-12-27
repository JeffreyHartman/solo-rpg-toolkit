<!-- The table: the map fills the screen, a tab dock sits at each side, and the bars float over the map between the docks. -->
<script lang="ts">
  import { untrack } from 'svelte'
  import BarMenu from './lib/BarMenu.svelte'
  import BooksScreen from './lib/BooksScreen.svelte'
  import CampaignScreen from './lib/CampaignScreen.svelte'
  import CharacterCreation from './lib/CharacterCreation.svelte'
  import CharacterSheet from './lib/CharacterSheet.svelte'
  import Dock from './lib/Dock.svelte'
  import JudgmentCard from './lib/JudgmentCard.svelte'
  import LibraryScreen from './lib/LibraryScreen.svelte'
  import MapKey from './lib/MapKey.svelte'
  import MapView, { type FreeArea } from './lib/MapView.svelte'
  import PanelFrame from './lib/PanelFrame.svelte'
  import ProposalCard from './lib/ProposalCard.svelte'
  import RollForm from './lib/RollForm.svelte'
  import SettingsMenu from './lib/SettingsMenu.svelte'
  import TopBar from './lib/TopBar.svelte'
  import FallenOffer from './lib/FallenOffer.svelte'
  import { fallen, living, nextSteps } from './lib/death.svelte'
  import { backToParty, viewedMapId } from './lib/mapView.svelte'
  import { SIDES, TAB_COLUMN, closePanel, conceal, drag, layout, loadLayout, reveal } from './lib/layout.svelte'
  import type { Side } from '@solo-rpg/shared/layout'
  import { PANELS, isAvailable, panelById, shownPanel } from './lib/panels'
  import { adoptPreferences, watchPreferences } from './lib/preferences.svelte'
  import { openRoll, roll } from './lib/roll.svelte'
  import { sheet } from './lib/sheet.svelte'
  import { act, askReferee, game, press } from './lib/socket.svelte'

  loadLayout(null, PANELS)
  watchPreferences()
  $effect(() => {
    const saved = game.preferences
    if (saved) untrack(() => adoptPreferences(saved))
  })

  let settingsOpen = $state(false)
  let barHeight = $state(0)
  // The stage starts 12px from the top, and a character sheet, the party sheet or the roll form keeps the 8px gap of
  // the bars below the top bar.
  let sheetTop = $derived(12 + barHeight + 8)
  let pending = $derived(game.state?.proposals?.pending ?? [])
  let judgments = $derived(game.state?.judgments?.pending ?? [])

  let rolling = $derived(game.procedures.find((p) => p.name === roll.procedure))
  let procedures = $derived(game.procedures.map((p) => ({ id: p.name, label: p.label, run: () => start(p.name) })))
  // Each action with no group is alone under its id.
  let actionGroups = $derived([...Map.groupBy(game.actions, (a) => a.group?.label ?? a.id)])
  let sheetMember = $derived(game.state?.party.members.find((m) => m.id === sheet.member))
  let viewed = $derived(game.state ? viewedMapId(game.state) : null)
  let floating = $derived(layout.floating.filter((f) => isAvailable(f.id)))
  let members = $derived(game.state?.party.members ?? [])
  let fell = $derived(fallen(members))
  let creating = $derived(members.length === 0 || nextSteps.choice === 'create')

  // A new character joins at the end of the party. It closes the creation form and ends a fall, so the next fall asks again.
  let latest = $derived(living(members).at(-1)?.id)
  $effect(() => {
    latest
    untrack(() => (nextSteps.choice = null))
  })

  function start(procedure: string): void {
    if (procedure === game.creation?.procedure) nextSteps.choice = 'create'
    else openRoll(procedure)
  }

  /** How far a dock reaches into the screen, so the bars over the map stay clear of it. */
  function inset(side: Side): number {
    const d = layout.docks[side]
    if (d.collapsed) return 0
    const tabs = d.tabs.some(isAvailable) ? TAB_COLUMN : 0
    return tabs + (shownPanel(side) ? d.width : 0)
  }

  let topBar = $state<HTMLElement>()
  let actionBar = $state<HTMLElement>()

  /** The part of the screen, and so of the map, between the docks, under the top bar and above the action bar. */
  function freeArea(): FreeArea {
    return {
      left: inset('left'),
      right: innerWidth - inset('right'),
      top: topBar!.getBoundingClientRect().bottom,
      bottom: actionBar!.getBoundingClientRect().top,
    }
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
    const open = SIDES.some((s) => shownPanel(s)?.id === 'context')
    if (open) closePanel('context')
    else reveal('context')
  }
</script>

<LibraryScreen />
<CampaignScreen />
{#if game.state && !game.library && game.atTable}
  <div class="map"><MapView snapshot={game.state} {freeArea} /></div>
  <div class="stage" style="--left-inset:{inset('left')}px;--right-inset:{inset('right')}px">
    <div class="top">
      <div class="bar" bind:this={topBar} bind:offsetHeight={barHeight}><TopBar ondrawer={toggleContext} onsettings={() => (settingsOpen = !settingsOpen)} /></div>
      {#if viewed}
        <div class="bar viewing">
          <span>Viewing <b>{game.state.maps[viewed].name}</b>, not where the party is.</span>
          <button onclick={backToParty}>Back to the party</button>
        </div>
      {/if}
      <MapKey snapshot={game.state} />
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
      <nav class="bar actions" bind:this={actionBar}>
        {#if game.refereeRuns}<button onclick={() => askReferee()}>Ask the Referee</button>{/if}
        {#if !fell}<BarMenu label="Roll" name="Procedures" entries={procedures} />{/if}
        {#if fell && nextSteps.choice !== null}
          <button class="next-steps" onclick={() => (nextSteps.choice = null)}>Next steps</button>
        {/if}
        {#each actionGroups as [key, actions] (key)}
          {#if actions.length > 1}
            <BarMenu label={key} name={key} entries={actions.map((a) => ({ id: a.id, label: a.group!.entry, run: () => act(a.command) }))} />
          {:else}
            <button disabled={game.refereeBusy} onclick={(e) => press(e, actions[0])}>{actions[0].label}</button>
          {/if}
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
  {#if sheetMember}<CharacterSheet member={sheetMember} fields={game.fields.member} --sheet-top="{sheetTop}px" />{/if}
  {#if sheet.party}<CharacterSheet member={game.state.party} fields={game.fields.party} who="party" title="Party" --sheet-top="{sheetTop}px" />{/if}
  {#if rolling}<RollForm procedure={rolling} filled={roll.filled} --sheet-top="{sheetTop}px" />{/if}
  {#if fell && nextSteps.choice === null}<FallenOffer dead={members} />{/if}
  {#if creating}
    <CharacterCreation form={game.creation} oncancel={members.length ? () => (nextSteps.choice = null) : undefined} />
  {/if}
{:else if !game.library && !game.campaign}
  <p class="waiting dim">Connecting to the harness…</p>
{/if}
<BooksScreen />

<style>
  .map { position: fixed; inset: 0; }
  .stage {
    position: fixed; top: 12px; bottom: 12px; left: calc(var(--left-inset) + 12px); right: calc(var(--right-inset) + 12px);
    display: flex; flex-direction: column; justify-content: space-between; gap: 8px; pointer-events: none; min-width: 0;
  }
  .stage > *, .top > *, .bottom > * { pointer-events: auto; }
  .top, .bottom { pointer-events: none; display: flex; flex-wrap: wrap; gap: 8px; }
  .top { flex-direction: column; align-items: flex-start; }
  .top > .bar:first-child { align-self: stretch; }
  .bottom { flex-direction: column; align-items: flex-end; }
  .bar { background: var(--panel); border: 1px solid var(--edge); border-radius: var(--radius); padding: 8px 12px; max-width: 100%; }
  .viewing { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; border-color: var(--accent); }
  .settings { position: absolute; top: 56px; right: 0; width: min(340px, 100%); z-index: 2; }
  .actions { display: flex; flex-wrap: wrap; gap: 6px; max-width: min(480px, 100%); }
  .proposals { margin: 0; min-width: 0; width: min(380px, 100%); display: flex; flex-direction: column; gap: 8px; max-height: 50vh; overflow-y: auto; }
  .ghost {
    position: fixed; z-index: 100; pointer-events: none; white-space: nowrap; padding: 3px 10px; font-size: 13px;
    background: var(--panel-solid); border: 1px solid var(--accent); border-radius: var(--radius-s); box-shadow: var(--shadow);
  }
  .ghost.flip { transform: translateX(calc(-100% - 24px)); }
  .waiting { padding: 24px; }
  .next-steps { border-color: var(--bad); }
  .bottom :global(button:disabled) { opacity: 0.5; cursor: default; }
</style>
