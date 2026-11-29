// PROTOTYPE (#49). View state shared by the panels: what the rules panel shows, and the player display options.
import { reveal } from './layout.svelte'

export const ui = $state({
  page: { kind: 'rule' as 'rule' | 'record', key: 'core:doors' },
  show: { names: true, key: false, hover: true, doorIcons: false },
  cardsOnly: false,
})

export function openRule(key: string) {
  ui.page = { kind: 'rule', key }
  reveal('rules')
}

export function openRecord(key: string) {
  ui.page = { kind: 'record', key }
  reveal('rules')
}
