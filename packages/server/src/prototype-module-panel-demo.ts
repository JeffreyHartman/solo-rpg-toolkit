/**
 * PROTOTYPE (#131), never merge. Makes the campaign "Module panel" in the folder `argv[2]`, from the checkout
 * `argv[3]`: OSE with the Mythic prototype module and the stand-in oracles module, a vault with four records, and some
 * Mythic history that it plays through the engine with seeded dice.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { createCampaign, writeJson } from './campaign.ts'
import { DEMO_MAP, DEMO_MAPS, DEMO_START } from './demo.ts'
import { openCampaign } from './engine.ts'
import { builtinPlugins } from './plugins/index.ts'
import { pyCopy, pyDict, pyPath, type PyValue } from './python.ts'
import { RandomDice } from './rng.ts'

const [folder, repo] = process.argv.slice(2)
if (!folder || !repo) throw new Error('usage: prototype-module-panel-demo.ts FOLDER CHECKOUT')

const PARTY = [{
  name: 'Brannoc', class: 'Fighter', level: 1, hp: { value: 6, max: 6 }, ac: 5, hit_die: 'd8',
  description: 'A scarred gate guard who left his post to find the lost bell.',
  abilities: { STR: 14, DEX: 12, CON: 11, INT: 9, WIS: 10, CHA: 8 },
  saves: { death: 12, wands: 13, paralysis: 14, breath: 15, spells: 16 },
  items: [{ name: 'Torch', quantity: 6 }, { name: 'Rope, 50 ft', quantity: 1 }, { name: 'Iron rations', quantity: 7 }],
}]

const RECORDS: [path: string, type: string, text: string][] = [
  ['NPCs/Old Marta', 'npc', 'The ferrywoman at the drowned abbey. She lent Brannoc the boat and wants it back before the thaw.'],
  ['NPCs/The bell-warden', 'npc', 'Nobody has seen the warden of the abbey bell in a year. The rope in the long hall is still his.'],
  ['Threads/Find the lost bell', 'thread', 'The abbey bell rang with no hand on the rope, and then it was gone. Brannoc left his post to find it.'],
  ['Locations/The Old Keep', 'location', 'The keep above the drowned abbey. The gatehouse stands open, and the hall behind it does not.'],
]

const root = createCampaign(pyPath(folder, 'module-panel'), ['ose', 'mythic', 'ironsworn_oracles'], {
  name: 'Module panel', mapData: DEMO_MAP, start: DEMO_START, party: pyCopy(PARTY),
  settings: pyDict([['ose', pyDict([['ascending_ac', 'off']])]]),
  extraMaps: pyDict(Object.entries(DEMO_MAPS)),
  premise: 'Find the lost bell in the drowned abbey.',
})

const plugins = builtinPlugins(pyPath(folder, 'no-flextale'), pyPath(repo, 'templates', 'ose', 'data'))
const engine = openCampaign(root, new RandomDice(131), plugins)

for (const [path, type, text] of RECORDS) {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const file = pyPath(engine.paths.vault, `${path}.md`)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `---\nname: ${name}\ntype: ${type}\n---\n# ${name}\n\n${text}\n`)
}

function list(field: string, name: string, lines: number, record = ''): void {
  engine.act({
    type: 'set_module_field', plugin: 'mythic', field, op: 'add',
    value: pyDict<PyValue>([['name', name], ['lines', pyDict([['value', lines], ['max', 3]])], ['record', record]]),
  })
}
function roll(name: string, inputs: Record<string, string> = {}): void {
  engine.act({ type: 'procedure', name, inputs: pyDict(Object.entries(inputs)) })
}

list('threads', 'Find the lost bell', 2, 'Threads/Find the lost bell')
list('threads', 'Who rang it last?', 1)
list('threads', "Pay Old Marta for the boat", 1)
list('characters', 'Old Marta', 1, 'NPCs/Old Marta')
list('characters', 'The bell-warden', 2)
list('characters', 'The gate guards', 1)

roll('mythic.start_scene', { expected: 'Brannoc slips into the keep by the gatehouse' })
roll('mythic.fate_check', { odds: 'Likely', question: 'Is the gatehouse unguarded?' })
roll('mythic.fate_check', { odds: '50/50', question: 'Does the well still hold water?' })
roll('mythic.meaning', { table: 'Actions' })
roll('mythic.end_scene', { chaos: 'Out of control' })
roll('mythic.start_scene', { expected: 'He searches the long hall for the bell rope' })
roll('mythic.fate_check', { odds: 'Unlikely', question: 'Is the iron door unlocked?' })
roll('mythic.random_event', { table: 'Actions' })
roll('mythic.end_scene', { chaos: 'Out of control' })
roll('mythic.start_scene', { expected: 'Down the narrow crawl to the crypt' })
roll('mythic.fate_check', { odds: 'Very likely', question: 'Does something hear him?' })

// The table opens with the module panel on show in a right dock that is wide enough for it.
const dock = (tabs: string[], open: string, width: number) => ({ tabs, open, before: null, width, collapsed: false })
writeJson(engine.paths.preferences, {
  layout: {
    docks: {
      left: dock(['chat'], 'chat', 400),
      right: dock(['modules', 'mythic', 'party', 'maps', 'combat', 'reader', 'context'], 'modules', 380),
    },
    floating: [],
  },
})

console.log(`Made the prototype campaign in ${root}`)
