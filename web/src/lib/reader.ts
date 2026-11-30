/** Opens pages in the markdown panel: the page request goes to the server, and the panel comes into view. */
import { reveal } from './layout.svelte'
import { openPage } from './socket.svelte'

export const READER = 'reader'

export function openRule(key: string): void {
  openPage({ source: 'rule', key })
  reveal(READER)
}

/** Opens the record that the wiki link `target` names, or the list of the records that a bare name matches. */
export function openRecord(target: string): void {
  openPage({ source: 'record', key: target })
  reveal(READER)
}

export function searchRecords(query: string): void {
  if (query.trim()) openPage({ source: 'search', key: query })
}
