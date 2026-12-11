/**
 * PROTOTYPE, never merge (#108). Makes the campaign "Chat cards" in the folder `argv[2]`: a party of four in the demo
 * keep, with a delve and two and a half rounds of a fight already in the chat history. `argv[3]` is the data folder of
 * the OSE plugin, `templates/ose/data`.
 *
 * Every event comes from the engine, run with the dice below, so the cards have the shape that real play gives them.
 * Pass `--trace` to print each event and each die as the engine asks for it.
 */
import { join } from 'node:path'
import { CampaignPaths, createCampaign } from './campaign.ts'
import { DEMO_MAP, DEMO_MAPS, DEMO_START } from './demo.ts'
import { openCampaign, type Engine } from './engine.ts'
import { builtinPlugins } from './plugins/index.ts'
import { pyCopy, pyDict } from './python.ts'
import type { DiceSource } from './rng.ts'
import { REFEREE, type Event } from './state.ts'

const [folder, oseData] = process.argv.slice(2)
if (!folder || !oseData) throw new Error('usage: prototype-chat-demo.ts FOLDER OSE_DATA [--trace], where OSE_DATA is templates/ose/data')
const trace = process.argv.includes('--trace')

const PARTY = [
  {
    name: 'Brannoc', class: 'Fighter', level: 2, hp: { value: 14, max: 14 }, ac: 4, alignment: 'Lawful',
    description: 'A scarred gate guard who left his post to find the lost bell.',
    abilities: { STR: 16, INT: 9, WIS: 10, DEX: 12, CON: 13, CHA: 8 },
    saves: { death: 12, wands: 13, paralysis: 14, breath: 15, spells: 16 },
    weapon: { name: 'Sword', damage: '1d8' },
    items: [{ name: 'Sword', quantity: 1 }, { name: 'Shield', quantity: 1 }, { name: 'Torch', quantity: 3 }],
  },
  {
    name: 'Wren', class: 'Thief', level: 2, hp: { value: 6, max: 6 }, ac: 7, alignment: 'Neutral',
    description: 'A bell-founder’s runaway apprentice with quick hands.',
    abilities: { STR: 10, INT: 13, WIS: 9, DEX: 17, CON: 10, CHA: 12 },
    saves: { death: 13, wands: 14, paralysis: 13, breath: 16, spells: 15 },
    weapon: { name: 'Dagger', damage: '1d4' },
    items: [{ name: 'Dagger', quantity: 2 }, { name: "Thieves' tools", quantity: 1 }, { name: 'Rope (50 ft)', quantity: 1 }],
  },
  {
    name: 'Osric', class: 'Cleric', level: 2, hp: { value: 9, max: 9 }, ac: 5, alignment: 'Lawful',
    description: 'A road priest who keeps the abbey’s last ledger.',
    abilities: { STR: 12, INT: 10, WIS: 16, DEX: 9, CON: 12, CHA: 11 },
    saves: { death: 11, wands: 12, paralysis: 14, breath: 16, spells: 15 },
    weapon: { name: 'Mace', damage: '1d6' },
    items: [{ name: 'Mace', quantity: 1 }, { name: 'Holy symbol', quantity: 1 }, { name: 'Iron rations', quantity: 7 }],
  },
  {
    name: 'Mirela', class: 'Magic-user', level: 2, hp: { value: 5, max: 5 }, ac: 9, alignment: 'Neutral',
    description: 'A hedge scholar who reads the keep’s old wall script.',
    abilities: { STR: 8, INT: 17, WIS: 12, DEX: 13, CON: 9, CHA: 10 },
    saves: { death: 13, wands: 14, paralysis: 13, breath: 16, spells: 15 },
    weapon: { name: 'Staff', damage: '1d4' },
    items: [{ name: 'Staff', quantity: 1 }, { name: 'Spell book', quantity: 1 }, { name: 'Chalk', quantity: 4 }],
  },
]

/** Gives the dice of the current step in order, and fails with the range it was asked for when the step has none left. */
class StepDice implements DiceSource {
  queue: number[] = []
  step = ''

  roll(low: number, high: number): number {
    let value = this.queue.shift()
    if (trace) console.log(`    die ${low}-${high}: ${value ?? 'NONE'}`)
    if (value === undefined && trace) value = Math.min(high, 6)
    if (value === undefined) throw new Error(`step '${this.step}' has no die left for a roll of ${low}-${high}`)
    if (value < low || value > high) throw new Error(`step '${this.step}': ${value} is outside ${low}-${high}`)
    return value
  }
}

const root = createCampaign(join(folder, 'chat-cards'), ['ose'], {
  name: 'Chat cards', mapData: DEMO_MAP, start: DEMO_START, party: pyCopy(PARTY),
  settings: pyDict([['ose', pyDict([['variable_weapon_damage', 'on']])]]),
  extraMaps: pyDict(Object.entries(DEMO_MAPS)),
  premise: 'Find the lost bell of the drowned abbey, which the keep’s last garrison carried off.',
})
const dice = new StepDice()
const engine: Engine = openCampaign(root, dice, builtinPlugins(join(folder, 'no-flextale'), oseData))

function show(events: Event[]): void {
  if (!trace) return
  for (const e of events) console.log(`    ${e.type}${e.type === 'mechanics' ? ` ${String(e.procedure)}/${String(e.outcome)}` : ''}: ${e.text ?? ''}`)
}

/** Runs one engine command with `rolls` as its dice, and fails if the command leaves a die unused. */
function act(step: string, rolls: number[], command: Record<string, unknown>, actor?: string): Event[] {
  if (trace) console.log(`\n== ${step}`)
  dice.step = step
  dice.queue = [...rolls]
  const events = actor ? engine.act(command, actor) : engine.act(command)
  show(events)
  if (dice.queue.length && trace) console.log(`    UNUSED ${dice.queue.join(', ')}`)
  else if (dice.queue.length) throw new Error(`step '${step}' left dice unused: ${dice.queue.join(', ')}`)
  return events
}

const referee = (step: string, rolls: number[], command: Record<string, unknown>): Event[] => act(step, rolls, command, REFEREE)
const player = (text: string): void => engine.logChat('Player', text)
const narrate = (text: string): void => engine.logChat('Referee', text)
const attack = (step: string, rolls: number[], member: string, monster: string): Event[] =>
  act(step, rolls, { type: 'procedure', name: 'attack', inputs: { member, monster } })
const monster = (step: string, rolls: number[], id: string, target: string, action: string, reason: string): Event[] =>
  referee(step, rolls, { type: 'monster_action', monster: id, kind: 'attack', action, target, reason })

engine.sessionCard()

// The delve

player('Into the hall. Wren checks every door for traps before anyone touches one.')
act('move to hall', [], { type: 'move', to: 'hall' })
act('search hall', [1, 6], { type: 'procedure', name: 'search' })
narrate(
  'The east arch opens on a long hall of grey stone. Two pillars hold up a roof that the torchlight does not reach. '
  + 'Wren works along the wall with her fingertips and stops at the east door. A thin wire runs from the latch up into '
  + 'the lintel, where a blade waits on a spring. The north door stands open on darkness, and the iron door to the '
  + 'south is shut.',
)

player('Listen at the iron door. If it is quiet, try it.')
act('listen', [4], { type: 'procedure', name: 'listen' })
act('open iron door', [], { type: 'move', to: 'cells' })
referee('judgment lock', [], {
  type: 'judgment', category: 'rules', question: 'Wren has thieves’ tools. How often may she try the lock of the iron door?',
  suggestion: 'Once only', options: ['Once only', 'Once each turn'],
  reason: 'The book gives a thief one try at a lock until she gains a level. A second try each turn makes every lock a matter of time.',
})
narrate(
  'Wren presses her ear to the cold iron and hears only her own pulse. The ring handle turns a finger’s width and '
  + 'stops. The door is locked, and the keyhole is as wide as her thumb.',
)
act('answer lock', [], { type: 'answer_judgment', id: 'j1', answer: 'Once only' })
narrate('One try, then. Wren puts the picks away for now: she wants to see the rest of the hall first.')

player('Leave the lock. Brannoc trips the blade with the pole from the side, then puts a shoulder to the east door.')
act('spring trap', [], { type: 'door', connection: 'hall-well', action: 'spring' })
act('force east door 1', [5, 6], { type: 'move', to: 'well' })
act('force east door 2', [2], { type: 'move', to: 'well' })
narrate(
  'The pole snaps the wire. The blade swings out of the lintel, cuts the air where a neck would be, and hangs there '
  + 'on its rusted arm. Brannoc’s first charge only shakes dust from the frame. The second tears the swollen door off '
  + 'its latch with a crack that rolls down the hall and comes back. Beyond is a round room, with an old well at its center.',
)

player('Search the well room.')
act('search well', [5, 6], { type: 'procedure', name: 'search' })
narrate('The well is dry to the depth of the rope. Nothing in the room is newer than the dust, apart from one thing: bare footprints, small and many, that go in and out of the narrow crawl to the north.')

player('That crack will bring them. Back to the gatehouse, where the arch gives us a wall at our backs.')
act('light torch', [], { type: 'light', op: 'light', who: 'Osric', source: 'torch' })
act('route to gate', [6], { type: 'drop', at: [20, 75] })

// The fight

referee('goblins', [], { type: 'token', change: 'place', kind: 'monster', ref: 'goblin', label: '3 goblins', area: 'gate', reason: 'The noise of the east door brings the keep’s goblins.' })
referee('ogre', [], { type: 'token', change: 'place', kind: 'monster', ref: 'ogre', label: 'ogre', area: 'gate', reason: 'The goblins’ ogre comes behind them.' })
if (trace) console.log(JSON.stringify(engine.state().maps[engine.state().active_map!]!.tokens))
referee('start fight', [4, 5, 3, 6, 5, 4, 4, 5, 2], { type: 'start_fight', tokens: ['monster-1', 'monster-2'], reason: 'The goblins rush the party in the gatehouse.' })
narrate(
  'They are not fast enough. Three goblins spill out of the arch with notched blades, and the thing that ducks under '
  + 'the lintel behind them is twice Brannoc’s height. The ogre drags a length of gate chain. The party has the first move.',
)

player('Brannoc takes the nearest goblin. Wren and Osric go for the next one. Mirela, get the oil ready.')
referee('propose attack', [], { type: 'propose', procedure: 'attack', inputs: { member: 'Brannoc', monster: 'm1' }, reason: 'Brannoc cuts at the nearest goblin.' })
narrate('Brannoc steps in on the first goblin. The attack waits for your confirmation.')
act('confirm attack', [15, 4], { type: 'answer_proposal', id: 'p1', answer: 'confirm' })
attack('wren 1', [4], 'Wren', 'm2')
attack('osric 1', [14, 2], 'Osric', 'm2')
act('mirela 1', [], { type: 'procedure', name: 'special_action', inputs: { member: 'Mirela', description: 'pulls the stopper from a flask of oil and lights the rag' } })
monster('goblin m2 r1', [16, 3], 'm2', 'Wren', 'stabs at Wren', 'Wren just missed it.')
monster('goblin m3 r1', [7], 'm3', 'Osric', 'swings at Osric', 'Osric is the nearest foe.')
monster('ogre r1', [3, 2, 5], 'm4', 'Brannoc', 'whips the chain at Brannoc', 'Brannoc killed its goblin.')
narrate(
  'Brannoc’s sword opens the first goblin from collar to hip, and it folds without a sound. Wren’s dagger finds only '
  + 'air. Osric’s mace cracks the second goblin’s shield arm, and it answers with a stab that slides under Wren’s '
  + 'guard. The chain comes round in a wide arc and takes a bite out of the arch above Brannoc’s head. Mirela’s rag '
  + 'catches, and the gatehouse fills with the smell of lamp oil.',
)

player('Hold the arch. Brannoc goes for the ogre.')
monster('ogre r2', [20, 9], 'm4', 'Brannoc', 'brings the chain down on Brannoc', 'Brannoc stands in the arch.')
monster('goblin m2 r2', [1], 'm2', 'Wren', 'lunges at Wren again', 'It drew blood last round.')
monster('goblin m3 r2', [17, 4], 'm3', 'Mirela', 'runs at the one with the fire', 'The lit flask scares it.')
attack('brannoc 2', [20, 8], 'Brannoc', 'm4')
attack('wren 2', [16, 3], 'Wren', 'm2')
attack('osric 2', [6], 'Osric', 'm3')
act('mirela 2', [4, 3], { type: 'procedure', name: 'special_action', inputs: { member: 'Mirela', description: 'throws the burning flask at the ogre' } })
narrate(
  'The ogre moves first this time. The chain lands across Brannoc’s shield and shoulder like a falling beam, and he '
  + 'goes to one knee. He comes up inside its reach and drives the sword in under the ribs to the hilt. The second '
  + 'goblin trips on its dead friend, and Wren does not miss twice. The third gets a cut across Mirela’s arm before '
  + 'the flask leaves her hand and bursts on the ogre’s chest.',
)

referee('burning oil', [2], { type: 'edit', who: 'm4', change: 'hp', value: '-1d6', reason: 'Burning oil from Mirela’s flask.' })
player('Finish it, Brannoc!')
attack('brannoc 3', [13, 7], 'Brannoc', 'm4')
referee('judgment morale', [], {
  type: 'judgment', category: 'rules', question: 'The last goblin sees the ogre fall. Does it check morale now?',
  suggestion: 'It flees', options: ['It flees', 'It checks morale', 'It fights on'],
  reason: 'A side checks morale at its first death and when half of it is down. This goblin lost its leader and both friends in three rounds.',
})
narrate(
  'The ogre takes one more step, with fire on its chest and Brannoc’s sword through its throat, and then the floor '
  + 'shakes as it lands. The last goblin stands very still between Osric and the burning oil.',
)

console.log(`Made the campaign in ${new CampaignPaths(root).root}`)
