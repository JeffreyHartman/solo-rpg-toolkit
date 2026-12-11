/**
 * PROTOTYPE (#131), never merge. The client half of the Mythic module: it puts `MythicPanel` in the `dock.panel`
 * slot. The panel shows only in a campaign that has the `mythic` plugin.
 */
import { addDockPanel } from '../../lib/panels'
import { game } from '../../lib/socket.svelte'
import MythicPanel from './MythicPanel.svelte'

addDockPanel({
  id: 'mythic', title: 'Mythic GME', side: 'right', component: MythicPanel,
  available: () => game.modules.some((m) => m.plugin === 'mythic'),
})
