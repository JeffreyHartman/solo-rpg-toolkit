<!-- PROTOTYPE (#49). The character sheet drawn from ADR 0009 field specs. Each edit logs a direct action. -->
<script lang="ts">
  import { abilityCheck, action, sheet, SHEET_SPEC } from './game.svelte'
  import { openRecord } from './ui.svelte'

  type Key = keyof typeof SHEET_SPEC
  const s = sheet as unknown as Record<Key, unknown>
  let asking = $state<string | null>(null)

  function set(k: Key, v: unknown, label = SHEET_SPEC[k].label) {
    const old = s[k]
    if (old === v) return
    s[k] = v
    const kind = SHEET_SPEC[k].edit === 'correction' ? 'Correction' : 'Sheet'
    action(`${kind}: ${label} ${String(old)} > ${String(v)}`)
  }
  function hp(d: number) {
    const v = Math.max(0, Math.min(sheet.hp.max, sheet.hp.value + d))
    if (v === sheet.hp.value) return
    action(`Sheet: Hit points ${sheet.hp.value} > ${v}`)
    sheet.hp.value = v
  }
  let order = Object.entries(SHEET_SPEC) as [Key, (typeof SHEET_SPEC)[Key]][]
  let top = order.filter(([, f]) => f.type === 'string' || f.type === 'choice' || f.type === 'integer')
</script>

<div class="sheet">
  <div class="sheet-ident">
    <input class="sheet-name" value={sheet.name} aria-label="Name" onchange={(e) => set('name', e.currentTarget.value)} />
    <button class="linkish" onclick={() => openRecord('Odile Marsh')}>Open note</button>
  </div>

  <div class="sheet-track" aria-label="Hit points {sheet.hp.value} of {sheet.hp.max}">
    <span class="field-label">Hit points</span>
    <button onclick={() => hp(-1)} aria-label="Lose 1 hit point">−</button>
    <span class="track-value"><b>{sheet.hp.value}</b> / {sheet.hp.max}</span>
    <button onclick={() => hp(1)} aria-label="Gain 1 hit point">+</button>
    <span class="track-bar"><span style="width:{(100 * sheet.hp.value) / sheet.hp.max}%"></span></span>
  </div>

  <div class="sheet-group" role="group" aria-label="Abilities">
    {#each Object.entries(sheet.abilities) as [k, v] (k)}
      <button class="ability" class:asking={asking === k} onclick={() => (asking = asking === k ? null : k)} title="Roll a {k} check">
        <span class="ability-key">{k}</span><span class="ability-val">{v}</span>
      </button>
    {/each}
  </div>
  {#if asking}
    <div class="sheet-confirm" role="dialog" aria-label="{asking} check">
      <p>{asking} check: roll a d20 at or under {sheet.abilities[asking]}.</p>
      <button class="primary" onclick={() => { abilityCheck(asking!); asking = null }}>Roll</button>
      <button onclick={() => (asking = null)}>Cancel</button>
    </div>
  {/if}

  <dl class="sheet-fields">
    {#each top as [k, f] (k)}
      {#if k !== 'name'}
        <dt>{f.label}</dt>
        <dd>
          {#if f.edit === 'derived'}
            <span class="derived" title="The ruleset works this out">{s[k]}</span>
          {:else if f.type === 'choice'}
            <select value={s[k]} onchange={(e) => set(k, e.currentTarget.value)} aria-label={f.label}>
              {#each f.choices as c (c)}<option>{c}</option>{/each}
            </select>
          {:else}
            <input type="number" value={s[k]} aria-label={f.label} onchange={(e) => set(k, Number(e.currentTarget.value))} />
          {/if}
        </dd>
      {/if}
    {/each}
    <dt>Encumbered</dt>
    <dd><input type="checkbox" checked={sheet.encumbered} aria-label="Encumbered" onchange={(e) => set('encumbered', e.currentTarget.checked)} /></dd>
  </dl>
  <label class="sheet-notes">
    <span class="field-label">Notes</span>
    <textarea value={sheet.notes} rows="2" onchange={(e) => set('notes', e.currentTarget.value, 'Notes')}></textarea>
  </label>
</div>
