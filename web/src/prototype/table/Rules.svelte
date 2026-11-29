<!-- PROTOTYPE (#49). The read-only markdown panel for rules (ADR 0008) and vault records. -->
<script lang="ts">
  import { RECORDS, RULES } from './game.svelte'
  import { openRecord, openRule, ui } from './ui.svelte'

  function md(src: string) {
    const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;')
    const inline = (t: string) => esc(t).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/\*(.+?)\*/g, '<em>$1</em>')
    return src
      .split('\n\n')
      .map((b) => {
        if (b.startsWith('## ')) return `<h3>${inline(b.slice(3))}</h3>`
        if (b.startsWith('- ')) return `<ul>${b.split('\n').map((l) => `<li>${inline(l.slice(2))}</li>`).join('')}</ul>`
        return `<p>${inline(b)}</p>`
      })
      .join('')
  }
  let rule = $derived(ui.page.kind === 'rule' ? RULES[ui.page.key] : null)
  let record = $derived(ui.page.kind === 'record' ? RECORDS[ui.page.key] : null)
</script>

<div class="rules">
  <nav class="rules-index" aria-label="Pages">
    <select
      aria-label="Page"
      value="{ui.page.kind}|{ui.page.key}"
      onchange={(e) => {
        const [k, key] = e.currentTarget.value.split('|')
        if (k === 'rule') openRule(key)
        else openRecord(key)
      }}
    >
      <optgroup label="Rules">
        {#each Object.entries(RULES) as [k, r] (k)}<option value="rule|{k}">{r.section}</option>{/each}
      </optgroup>
      <optgroup label="Vault records">
        {#each Object.keys(RECORDS) as k (k)}<option value="record|{k}">{k}</option>{/each}
      </optgroup>
    </select>
  </nav>
  {#if rule}
    <p class="rules-source">{rule.book}, {rule.section}, {rule.pages}</p>
    <div class="prose">{@html md(rule.body)}</div>
  {:else if record}
    <p class="rules-source">{record.kind} record in the vault. Edit it in Obsidian.</p>
    <div class="prose">{@html md(record.body)}</div>
  {/if}
</div>
