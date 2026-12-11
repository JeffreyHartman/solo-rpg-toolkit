/**
 * PROTOTYPE, never merge (#169). Makes the two campaigns of the plugin power prototype in the folder `argv[2]`:
 * "Plugin power" with OSE and the four modules, and "Override clash", where two modules override `ose.attack`.
 */
import { join } from 'node:path'
import { createCampaign, CampaignPaths, loadState, writeJson } from './campaign.ts'
import { DEMO_MAP, DEMO_MAPS, DEMO_START } from './demo.ts'
import { pyCopy, pyDict, type PyDict } from './python.ts'

const folder = process.argv[2]
if (!folder) throw new Error('usage: prototype-demo.ts FOLDER')

const PARTY = [
  {
    name: 'Brannoc', class: 'Fighter', level: 1, hp: { value: 8, max: 8 }, ac: 4, alignment: 'Lawful',
    abilities: { STR: 16, INT: 9, WIS: 10, DEX: 12, CON: 13, CHA: 8 },
    saves: { death: 12, wands: 13, paralysis: 14, breath: 15, spells: 16 },
    weapon: { name: 'Sword', damage: '1d8' },
    items: [{ name: 'Sword', quantity: 1 }, { name: 'Shield', quantity: 1 }, { name: 'Torch', quantity: 3 }],
  },
  {
    name: 'Wren', class: 'Thief', level: 1, hp: { value: 4, max: 4 }, ac: 7, alignment: 'Neutral',
    abilities: { STR: 10, INT: 13, WIS: 9, DEX: 17, CON: 10, CHA: 12 },
    saves: { death: 13, wands: 14, paralysis: 13, breath: 16, spells: 15 },
    weapon: { name: 'Dagger', damage: '1d4' },
    items: [{ name: 'Dagger', quantity: 2 }, { name: "Thieves' tools", quantity: 1 }, { name: 'Rope (50 ft)', quantity: 1 }],
  },
]

function make(id: string, name: string, plugins: string[]): CampaignPaths {
  const root = createCampaign(join(folder!, id), plugins, {
    name, mapData: DEMO_MAP, start: DEMO_START, party: pyCopy(PARTY) as never,
    settings: pyDict([['ose', pyDict([['ascending_ac', 'off'], ['variable_weapon_damage', 'on']])]]) as PyDict<PyDict>,
    extraMaps: pyDict(Object.entries(DEMO_MAPS)),
  })
  return new CampaignPaths(root)
}

const main = make('plugin-power', 'Plugin power', ['ose', 'item_piles', 'midi_qol', 'dice_so_nice', 'monks_combat', 'combat_notes', 'proto_tools'])
const state = loadState(main)
state.party.gear = [{ name: 'Rations (1 day)', quantity: 6 }, { name: 'Lantern', quantity: 1 }, { name: 'Oil flask', quantity: 2 }]
state.party.coins = { pp: 0, gp: 40, ep: 0, sp: 25, cp: 10 }
state.item_piles = { piles: {}, hidden: { hall: [{ name: 'Silver chalice', quantity: 1 }, { name: 'Potion of healing', quantity: 1 }] } }
writeJson(main.state, state)

make('override-clash', 'Override clash', ['ose', 'midi_qol', 'crit_fumble'])
console.log(`Made the prototype campaigns in ${folder}`)
