<!-- PROTOTYPE (#131), never merge. The panel that the Mythic module draws with its own Svelte code, as evidence for #148. It sends the same engine commands as the data panel. What it adds: the scene flow, the chances of each fate answer at the chaos factor now, one click for each odds, and the lists as the 25-line sheet of the book. -->
<script lang="ts">
  import type { FieldSpec, MechanicsCard as Card, ModuleProcedure } from '@solo-rpg/shared/protocol'
  import MechanicsCard from '../../lib/MechanicsCard.svelte'
  import { game } from '../../lib/socket.svelte'
  import GroupedPicker from '../../prototype/GroupedPicker.svelte'
  import ModuleList from '../../prototype/ModuleList.svelte'
  import { lastCard, run, setModuleField } from '../../prototype/modules.svelte'

  interface Entry { name: string; lines: { value: number; max: number }; record: string }
  interface Mythic { chaos: { value: number; max: number }; scenes: number; scene: string; threads: Entry[]; characters: Entry[] }

  // The yes threshold of the fate chart for each odds, by chaos factor 1 to 9. The server holds the same chart.
  const ODDS: [label: string, chart: number[], check: number][] = [
    ['Certain', [50, 65, 75, 85, 90, 95, 99, 99, 99], 5],
    ['Nearly certain', [35, 50, 65, 75, 85, 90, 95, 99, 99], 4],
    ['Very likely', [25, 35, 50, 65, 75, 85, 90, 95, 99], 2],
    ['Likely', [15, 25, 35, 50, 65, 75, 85, 90, 95], 1],
    ['50/50', [10, 15, 25, 35, 50, 65, 75, 85, 90], 0],
    ['Unlikely', [5, 10, 15, 25, 35, 50, 65, 75, 85], -1],
    ['Very unlikely', [1, 5, 10, 15, 25, 35, 50, 65, 75], -2],
    ['Nearly impossible', [1, 1, 5, 10, 15, 25, 35, 50, 65], -4],
    ['Impossible', [1, 1, 1, 5, 10, 15, 25, 35, 50], -5],
  ]
  const CHAOS_MODIFIER = [-5, -4, -2, -1, 0, 1, 2, 4, 5]
  const LISTS = [{ key: 'threads', one: 'thread' }, { key: 'characters', one: 'character' }] as const

  let data = $derived(game.state?.mythic as Mythic | undefined)
  let cf = $derived(data?.chaos.value ?? 5)
  let method = $derived(game.settings?.options?.find((o) => o.section === 'mythic' && o.key === 'fate_method')?.value ?? 'chart')
  let specs = $derived(game.fields.campaign.filter((f) => f.plugin === 'mythic'))
  let procedures = $derived(game.modules.find((m) => m.plugin === 'mythic')?.procedures ?? [])
  let busy = $derived(game.refereeBusy)
  let card = $derived(lastCard('mythic'))

  let question = $state('')
  let expected = $state('')
  let ending = $state(false)
  let editing = $state<{ list: string; name: string } | null>(null)
  let drafts = $state<Record<string, string>>({ threads: '', characters: '' })
  let recent = $state<string[]>([])

  /** The share of each answer in 100 rolls: exceptional yes, yes, no, exceptional no. */
  function chances(odds: (typeof ODDS)[number]): [number, number, number, number] {
    if (method === 'check') {
      const counts: [number, number, number, number] = [0, 0, 0, 0]
      for (let a = 1; a <= 10; a++) {
        for (let b = 1; b <= 10; b++) {
          const total = a + b + odds[2] + CHAOS_MODIFIER[cf - 1]
          counts[total >= 18 ? 0 : total >= 11 ? 1 : total <= 4 ? 3 : 2] += 1
        }
      }
      return counts
    }
    const yes = odds[1][cf - 1]
    const exceptionalYes = yes === 99 ? 20 : Math.floor(yes / 5)
    const exceptionalNo = yes === 99 ? 0 : Math.ceil((100 - yes) / 5)
    return [exceptionalYes, yes - exceptionalYes, 100 - yes - exceptionalNo, exceptionalNo]
  }

  let rungs = $derived(ODDS.map((odds) => {
    const share = chances(odds)
    return { label: odds[0], share, yes: share[0] + share[1] }
  }))

  function ask(odds: string): void {
    run('mythic.fate_check', { odds, question: question.trim() })
    question = ''
  }

  function startScene(event: SubmitEvent): void {
    event.preventDefault()
    run('mythic.start_scene', { expected: expected.trim() })
    expected = ''
  }

  function endScene(choice: string): void {
    run('mythic.end_scene', { chaos: choice })
    ending = false
  }

  const clamp = (n: number): number => Math.max(1, Math.min(9, n))
  let ends = $derived([
    { choice: 'In control', to: clamp(cf - 1) },
    { choice: 'No change', to: cf },
    { choice: 'Out of control', to: clamp(cf + 1) },
  ])

  let tableInput = $derived(procedures.find((p: ModuleProcedure) => p.name === 'mythic.meaning')?.inputs[0])
  let words = $derived.by(() => {
    for (const entry of game.chat.toReversed()) {
      if (entry.kind === 'mechanics' && entry.card.procedure === 'mythic.meaning') return entry.card
    }
    return undefined
  })

  function meaning(table: string): void {
    run('mythic.meaning', { table })
    if (table !== 'Actions' && table !== 'Descriptions') recent = [table, ...recent.filter((t) => t !== table)].slice(0, 4)
  }

  /** The 25 lines of a list as the book lays them out: each entry on as many lines as it has, in sections of 5. */
  function sheet(list: 'threads' | 'characters'): { lines: (string | null)[][]; used: number; die: number } {
    const names = (data?.[list] ?? []).flatMap((e) => Array.from({ length: e.lines?.value ?? 1 }, () => e.name))
    const count = Math.max(1, Math.min(5, Math.ceil(names.length / 5)))
    const lines = Array.from({ length: count }, (_, s) => Array.from({ length: 5 }, (_, i) => names[s * 5 + i] ?? null))
    return { lines, used: Math.min(25, names.length), die: count > 1 ? count * 2 : 0 }
  }

  /** The line of the latest draw on `list`, while its card is the latest Mythic card. */
  function drawn(list: string): number | null {
    const latest = card as (Card & { list?: string; line?: number }) | undefined
    return latest?.list === list && typeof latest.line === 'number' ? latest.line : null
  }

  function add(event: SubmitEvent, list: string): void {
    event.preventDefault()
    const name = drafts[list].trim()
    if (!name) return
    setModuleField('mythic', list, { op: 'add', value: { name } })
    drafts[list] = ''
  }

  const specOf = (key: string): FieldSpec | undefined => specs.find((s) => s.key === key)
</script>

{#if data}
  <div class="mythic">
    <section class="scene" aria-label="Scene">
      {#if data.scene}
        <p class="count">Scene {data.scenes + 1}</p>
        <p class="what">{data.scene}</p>
        {#if ending}
          <div class="ends" role="group" aria-label="End the scene">
            <span class="dim">How did the scene go for the party?</span>
            {#each ends as end (end.choice)}
              <button type="button" disabled={busy} onclick={() => endScene(end.choice)}>
                <b>{end.choice}</b>
                <span>{end.to === cf ? `chaos stays ${cf}` : `chaos ${cf} to ${end.to}`}</span>
              </button>
            {/each}
            <button type="button" class="quiet" onclick={() => (ending = false)}>Not yet</button>
          </div>
        {:else}
          <button type="button" disabled={busy} onclick={() => (ending = true)}>End scene</button>
        {/if}
      {:else}
        <p class="count">Between scenes</p>
        <p class="what dim">{data.scenes} played. A d10 of {cf} or less changes the scene that you expect.</p>
        <form onsubmit={startScene}>
          <input placeholder="What do you expect next?" aria-label="Expected scene" bind:value={expected} />
          <button class="primary" type="submit" disabled={busy}>Test the scene</button>
        </form>
      {/if}
    </section>

    <section class="chaos" aria-label="Chaos factor {cf}">
      <div class="head">
        <h3>Chaos factor</h3>
        <span class="steps">
          <button type="button" aria-label="Lower the chaos factor" disabled={busy || cf <= 1}
            onclick={() => setModuleField('mythic', 'chaos', { part: 'value', value: cf - 1 })}>−</button>
          <button type="button" aria-label="Raise the chaos factor" disabled={busy || cf >= 9}
            onclick={() => setModuleField('mythic', 'chaos', { part: 'value', value: cf + 1 })}>+</button>
        </span>
      </div>
      <div class="gauge">
        {#each Array.from({ length: 9 }, (_, i) => i + 1) as n (n)}
          <button type="button" class:filled={n < cf} class:here={n === cf} aria-label="Set the chaos factor to {n}" disabled={busy}
            onclick={() => n !== cf && setModuleField('mythic', 'chaos', { part: 'value', value: n })}>{n}</button>
        {/each}
      </div>
      <p class="reads dim">
        A scene changes on {cf} or less of a d10. Doubles up to {cf}{cf} on a fate question raise a random event.
      </p>
    </section>

    <section class="fate" aria-label="Fate question">
      <h3>Ask a fate question</h3>
      <input placeholder="Is the door trapped?" aria-label="Question" bind:value={question} />
      <p class="dim hint">Pick the odds to roll. The bar is the chance of each answer at chaos {cf}.</p>
      <div class="ladder" role="group" aria-label="Odds">
        {#each rungs as rung (rung.label)}
          <button type="button" class="rung" disabled={busy} onclick={() => ask(rung.label)}
            aria-label="Ask at {rung.label} odds: yes {rung.yes} in 100">
            <span class="odds">{rung.label}</span>
            <span class="bar" aria-hidden="true">
              <i class="xy" style="flex-grow:{rung.share[0]}"></i><i class="y" style="flex-grow:{rung.share[1]}"></i><i class="n" style="flex-grow:{rung.share[2]}"></i><i class="xn" style="flex-grow:{rung.share[3]}"></i>
            </span>
            <span class="pct">{rung.yes}%</span>
          </button>
        {/each}
      </div>
      <p class="key dim" aria-hidden="true">
        <i class="xy"></i>exceptional yes <i class="y"></i>yes <i class="n"></i>no <i class="xn"></i>exceptional no
      </p>
    </section>

    {#if card}<MechanicsCard {card} />{/if}

    <section class="meaning" aria-label="Meaning">
      <h3>Meaning</h3>
      {#if words?.headline}<p class="words">{words.headline}</p>{/if}
      <div class="chips">
        {#each ['Actions', 'Descriptions', ...recent] as table (table)}
          <button type="button" disabled={busy} onclick={() => meaning(table)}>{table}</button>
        {/each}
      </div>
      {#if tableInput?.groups}
        <GroupedPicker groups={tableInput.groups} value="Any other table" label="Meaning table" disabled={busy} onpick={meaning} />
      {/if}
      <div class="chips">
        <button type="button" disabled={busy} onclick={() => run('mythic.random_event', { table: 'Actions' })}>Random event</button>
        <button type="button" disabled={busy} onclick={() => run('mythic.event_focus')}>Event focus</button>
        <button type="button" disabled={busy} onclick={() => run('mythic.scene_adjustment')}>Scene adjustment</button>
      </div>
    </section>

    {#each LISTS as list (list.key)}
      {@const page = sheet(list.key)}
      {@const mark = drawn(list.key)}
      {@const spec = specOf(list.key)}
      <section class="sheet" aria-label="{spec?.label ?? list.key} list">
        <div class="head">
          <h3>{spec?.label ?? list.key}</h3>
          <span class="dim used">{page.used} of 25 lines</span>
          <button type="button" disabled={busy || page.used === 0} onclick={() => run(`mythic.draw_${list.one}`)}>Draw</button>
        </div>
        {#each page.lines as section, s (s)}
          {#if page.die}<p class="die dim">Section {s + 1}: {s * 2 + 1} or {s * 2 + 2} on the d{page.die}</p>{/if}
          <ol class="lines">
            {#each section as name, i (i)}
              {@const number = s * 5 + i + 1}
              <li class:drawn={mark === number} class:empty={name === null}>
                <span class="roll dim">{i * 2 + 1}-{i * 2 + 2}</span>
                {#if name === null}
                  <span class="dim">choose</span>
                {:else}
                  <button type="button" aria-expanded={editing?.list === list.key && editing.name === name}
                    onclick={() => (editing = editing?.list === list.key && editing.name === name ? null : { list: list.key, name })}>{name}</button>
                {/if}
                {#if mark === number}<span class="mark">drawn</span>{/if}
              </li>
            {/each}
          </ol>
        {/each}
        {#if editing?.list === list.key && spec}
          <div class="edit">
            <ModuleList {spec} plugin="mythic" only={editing.name} rows={data[list.key] as unknown as Record<string, unknown>[]} />
          </div>
        {/if}
        <form class="add" onsubmit={(e) => add(e, list.key)}>
          <input placeholder="Add a {list.one}" aria-label="Add a {list.one}" bind:value={drafts[list.key]} disabled={busy} />
          <button type="submit" disabled={busy || !drafts[list.key].trim()}>Add</button>
        </form>
      </section>
    {/each}
  </div>
{/if}

<style>
  .mythic { display: flex; flex-direction: column; gap: 18px; }
  section { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  h3 { margin: 0; font: 600 16px var(--font-story); }
  p { margin: 0; }
  input { width: 100%; }
  button:disabled { opacity: 0.5; cursor: default; }

  .scene { border-left: 3px solid var(--accent); padding-left: 10px; align-items: flex-start; }
  .count { font: 600 22px/1.1 var(--font-story); }
  .what { font: italic 16px/1.35 var(--font-story); }
  .scene form { display: flex; gap: 4px; align-self: stretch; }
  .scene form input { flex: 1; min-width: 0; }
  .ends { display: flex; flex-direction: column; gap: 4px; align-self: stretch; }
  .ends button { display: flex; justify-content: space-between; gap: 8px; text-align: left; }
  .ends button span { color: var(--dim); }
  .ends .quiet { border-color: transparent; background: none; color: var(--dim); justify-content: flex-start; padding-left: 0; }

  .head { display: flex; align-items: baseline; gap: 8px; }
  .head h3 { flex: 1; }
  .steps { display: flex; gap: 2px; }
  .steps button { padding: 0 9px; }
  .gauge { display: grid; grid-template-columns: repeat(9, minmax(0, 1fr)); gap: 3px; align-items: end; }
  .gauge button { padding: 0; height: 30px; font: 600 14px var(--font-story); color: var(--dim); border-radius: var(--radius-s); }
  .gauge .filled { background: color-mix(in srgb, var(--accent) 30%, var(--raise)); border-color: color-mix(in srgb, var(--accent) 45%, var(--edge)); }
  .gauge .here { height: 42px; font-size: 24px; background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }
  .reads { font-size: 13px; line-height: 1.35; }

  .hint { font-size: 13px; }
  .ladder { display: flex; flex-direction: column; }
  .rung {
    display: grid; grid-template-columns: 8.2em minmax(0, 1fr) 2.8em; align-items: center; gap: 8px;
    border: none; border-top: 1px solid var(--edge); border-radius: 0; background: none; padding: 3px 0; text-align: left;
  }
  .rung:hover:not(:disabled), .rung:focus-visible { background: color-mix(in srgb, var(--accent) 12%, transparent); }
  .rung:hover:not(:disabled) .odds { color: var(--accent); }
  .odds { font-size: 14px; }
  .bar { display: flex; height: 12px; border: 1px solid var(--edge); border-radius: var(--radius-s); overflow: hidden; }
  .bar i { min-width: 0; }
  .xy { background: var(--accent); }
  .y { background: color-mix(in srgb, var(--accent) 45%, var(--raise)); }
  .n { background: var(--raise); }
  .xn { background: color-mix(in srgb, var(--ink) 38%, var(--raise)); }
  .pct { font: 600 14px var(--font-story); text-align: right; }
  .key { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 10px; font-size: 12px; }
  .key i { display: inline-block; width: 10px; height: 10px; margin-right: -6px; border: 1px solid var(--edge); }

  .words { font: 600 24px/1.2 var(--font-story); color: var(--accent); }
  .chips { display: flex; flex-wrap: wrap; gap: 4px; }
  .chips button { padding: 2px 10px; font-size: 13.5px; border-radius: 999px; }

  .used { font-size: 12.5px; }
  .head button { font-size: 13px; padding: 1px 10px; }
  .die { font-size: 12px; margin-top: 4px; }
  .lines { list-style: none; margin: 0; padding: 0; border: 1px solid var(--edge); border-radius: var(--radius-s); }
  .lines li { display: flex; align-items: center; gap: 8px; min-height: 25px; padding: 0 6px; font-size: 14.5px; }
  .lines li + li { border-top: 1px solid var(--edge); }
  .lines .roll { width: 2.4em; font-size: 12px; font-variant-numeric: tabular-nums; }
  .lines button { flex: 1; min-width: 0; text-align: left; border: none; background: none; padding: 1px 0; }
  .lines button:hover { color: var(--accent); }
  .lines .empty { font-size: 13px; font-style: italic; }
  .lines .drawn { background: color-mix(in srgb, var(--accent) 22%, transparent); box-shadow: inset 3px 0 0 var(--accent); }
  .mark { font-size: 12px; color: var(--accent); }
  .add { display: flex; gap: 4px; }
  .add input { flex: 1; min-width: 0; }
</style>
