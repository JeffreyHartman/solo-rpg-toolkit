/** PROTOTYPE (#169). The client half of Combat Notes, a second module that wraps the combat panel beside Monk's (G5). */
import type { ClientApi } from '../../plugin-api/api.svelte'
import NotesWrap from './NotesWrap.svelte'
import { bind } from './bound'

export function register(api: ClientApi): void {
  bind(api)
  api.wrap('combat', NotesWrap)
}
