/** PROTOTYPE (#169). The client half of Midi-QOL: the combo card (`card.body`). */
import type { ClientApi } from '../../plugin-api/api.svelte'
import ComboCard from './ComboCard.svelte'

export function register(api: ClientApi): void {
  api.addCardBody({ procedure: 'midi_qol.combo', component: ComboCard })
}
