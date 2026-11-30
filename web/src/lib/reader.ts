/** Opens pages in the markdown panel: the page request goes to the server, and the panel comes into view. */
import { reveal } from './layout.svelte'
import { openPage } from './socket.svelte'

export const READER = 'reader'

export function openRule(key: string): void {
  openPage({ source: 'rule', key })
  reveal(READER)
}
