/** PROTOTYPE (#169). The client half of Item Piles: the Piles panel (`dock.panel`) and "Leave here" on each sheet (`sheet.section`). */
import type { ClientApi } from '../../plugin-api/api.svelte'
import LeaveSection from './LeaveSection.svelte'
import PilesPanel from './PilesPanel.svelte'
import { bind } from './bound'

export function register(api: ClientApi): void {
  bind(api)
  api.addDockPanel({ id: 'item_piles', title: 'Piles', component: PilesPanel })
  api.addSheetSection({ component: LeaveSection })
}
