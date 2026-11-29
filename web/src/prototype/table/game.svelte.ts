// PROTOTYPE (#49). Fake table state: the chat stream, the ADR 0009 sheet, rules and records. Nothing persists.

export type Tone = 'good' | 'mixed' | 'bad'
export interface Die { faces: number; value: number }
export interface Card {
  proc: string
  who: string
  outcome: string
  tone: Tone
  target?: { value: number; compare: string }
  dice: Die[]
  mod?: number
  total: number
  bands?: { label: string; range: string; on: boolean }[]
  detail: string
  cite?: string
  flags?: string[]
}
export type Entry =
  | { id: number; kind: 'recap'; session: number; text: string[] }
  | { id: number; kind: 'session'; text: string }
  | { id: number; kind: 'referee'; text: string; notes?: string[]; streaming?: boolean }
  | { id: number; kind: 'player'; text: string }
  | { id: number; kind: 'card'; card: Card }
  | { id: number; kind: 'action'; text: string; undo?: boolean }
  | { id: number; kind: 'ooc'; text: string }

let n = 0
const id = () => ++n

const ref = (text: string, notes?: string[]): Entry => ({ id: id(), kind: 'referee', text, notes })
const me = (text: string): Entry => ({ id: id(), kind: 'player', text })
const act = (text: string): Entry => ({ id: id(), kind: 'action', text })
const card = (c: Card): Entry => ({ id: id(), kind: 'card', card: c })

function priorLog(): Entry[] {
  return [
    { id: id(), kind: 'session', text: 'Session 3 began' },
    ref(
      'Wet stone steps take you down from the hillside. At the bottom the air turns cold and smells of old smoke. A broken stair landing opens north into a narrow passage. Water drips somewhere ahead, slow and steady.',
      ['make: level-1 from the generator, 15 areas', 'reveal: e1 explored, c1 known'],
    ),
    me('I light a torch and listen at the passage before I go in.'),
    card({
      proc: 'Listen',
      who: 'Odile',
      outcome: 'Nothing heard',
      tone: 'mixed',
      target: { value: 2, compare: '≤' },
      dice: [{ faces: 6, value: 4 }],
      total: 4,
      detail: 'Odile listens for a full turn. A 1 or 2 on the d6 hears what is beyond. The turn counts toward the torch.',
      cite: 'core:listening',
    }),
    act('Party moved: Broken stair > Passage > Guard room'),
    ref(
      'The passage ends in a square room. Three cots lie overturned, and a brass lantern hangs from a hook by the east arch. A heavy door stands shut to the west.',
      ['wake: party entered unexplored level-1/r1', 'reveal: r1 explored, c2 c3 c5 known'],
    ),
    card({
      proc: 'Wandering monster',
      who: 'Referee',
      outcome: 'No encounter',
      tone: 'good',
      dice: [{ faces: 6, value: 3 }],
      total: 3,
      detail: 'Checked every second turn. A 1 brings a wandering monster.',
      cite: 'core:wandering',
    }),
    { id: id(), kind: 'ooc', text: 'The lantern is worth taking. It frees a hand from the torch, and the light line goes up.' },
    me('I take the lantern and try the west door.'),
    act('Inventory: added Brass lantern'),
    card({
      proc: 'Force a door',
      who: 'Odile',
      outcome: 'Stuck',
      tone: 'bad',
      target: { value: 2, compare: '≤' },
      dice: [{ faces: 6, value: 5 }],
      total: 5,
      detail: 'A stuck door opens on a 1 or 2 for a character with STR 13. A failed try makes noise.',
      cite: 'core:doors',
      flags: ['Noise'],
    }),
  ]
}

export const RECAP = [
  'Odile Marsh went down the wet stair under the hill and found a guard room with no guards.',
  'She took a brass lantern from its hook. The west door did not move, and the noise carried.',
  'The east arch is still open. Something drips beyond it.',
]

export const game = $state({
  campaign: 'The Drowned Stair',
  ruleset: 'Old-school fantasy (test data)',
  session: 3,
  sessionOpen: true,
  log: [] as Entry[],
  thinking: false,
})

export function startTable(kind: 'resume' | 'new' | 'norecap') {
  game.log = priorLog()
  if (kind === 'resume') return
  game.session = 4
  game.sessionOpen = true
  game.log.push({ id: id(), kind: 'session', text: 'Session 3 closed. Write-up saved to the vault.' })
  if (kind === 'new') game.log.push({ id: id(), kind: 'recap', session: 3, text: RECAP })
  game.log.push({ id: id(), kind: 'session', text: 'Session 4 began' })
}

export const sheet = $state({
  name: 'Odile Marsh',
  cls: 'Fighter',
  level: 1,
  align: 'Neutral',
  xp: 120,
  abilities: { STR: 13, INT: 9, WIS: 10, DEX: 15, CON: 12, CHA: 8 } as Record<string, number>,
  hp: { value: 6, max: 8 },
  ac: 4,
  encumbered: false,
  notes: 'Owes the ferryman a silver piece. Afraid of deep water.',
})

export const SHEET_SPEC = {
  name: { type: 'string', label: 'Name', edit: 'correction' },
  cls: { type: 'choice', label: 'Class', edit: 'correction', choices: ['Fighter', 'Cleric', 'Magic-user', 'Thief'] },
  level: { type: 'integer', label: 'Level', edit: 'derived' },
  align: { type: 'choice', label: 'Alignment', edit: 'correction', choices: ['Lawful', 'Neutral', 'Chaotic'] },
  xp: { type: 'integer', label: 'Experience', edit: 'free' },
  abilities: { type: 'group', label: 'Abilities', edit: 'correction', roll: 'ability-check' },
  hp: { type: 'track', label: 'Hit points', edit: 'free' },
  ac: { type: 'integer', label: 'Armor class', edit: 'derived' },
  encumbered: { type: 'boolean', label: 'Encumbered', edit: 'free' },
  notes: { type: 'text', label: 'Notes', edit: 'free' },
} as const

export const inventory = $state([
  { name: 'Sword', qty: 1, wt: 6, worn: true },
  { name: 'Chain mail', qty: 1, wt: 40, worn: true },
  { name: 'Shield', qty: 1, wt: 10, worn: true },
  { name: 'Torches', qty: 5, wt: 1, worn: false },
  { name: 'Brass lantern', qty: 1, wt: 3, worn: false },
  { name: 'Oil flask', qty: 2, wt: 1, worn: false },
  { name: 'Iron rations', qty: 6, wt: 1, worn: false },
  { name: 'Rope, 50 ft', qty: 1, wt: 5, worn: false },
])

export const shop = [
  { name: 'Torch', price: '1 cp' },
  { name: 'Oil flask', price: '2 gp' },
  { name: 'Crowbar', price: '10 gp' },
  { name: 'Holy water', price: '25 gp' },
]

export const RULES: Record<string, { book: string; section: string; pages: string; body: string }> = {
  'core:doors': {
    book: 'Core rules (test data)',
    section: 'Doors',
    pages: 'p. 12',
    body: `## Doors

Most doors in a dungeon are **stuck**, **locked**, or both.

- **Stuck.** Roll a d6 to force it. The chance comes from Strength.
- **Locked.** A thief can pick the lock, or the party can break it with tools.
- **Noise.** A failed try makes noise. The Referee can check for wandering monsters.

A door that a monster holds shut does not open by force alone.`,
  },
  'core:listening': {
    book: 'Core rules (test data)',
    section: 'Listening at doors',
    pages: 'p. 12',
    body: `## Listening at doors

A character listens for one turn. Roll a d6: a 1 or 2 hears any sound beyond. Undead make no sound.`,
  },
  'core:wandering': {
    book: 'Core rules (test data)',
    section: 'Wandering monsters',
    pages: 'p. 15',
    body: `## Wandering monsters

The Referee rolls a d6 every second turn. On a 1, a monster arrives from a random direction.`,
  },
  'core:ability-checks': {
    book: 'Core rules (test data)',
    section: 'Ability checks',
    pages: 'p. 9',
    body: `## Ability checks

Roll a d20. A result **at or under** the ability score succeeds. A 1 always succeeds, and a 20 always fails.`,
  },
}

export const RECORDS: Record<string, { kind: string; body: string }> = {
  'Odile Marsh': {
    kind: 'Character',
    body: `## Odile Marsh

A ferryman's daughter who left the river for steadier pay. She keeps her sword oiled and her boots dry.

**Wants:** enough coin to buy the ferry outright.

**Fears:** deep water, and debt.`,
  },
  'The guard room': {
    kind: 'Place',
    body: `## The guard room

Overturned cots, no bodies. A lantern hook by the east arch. The west door is stuck.

*Found in session 3.*`,
  },
}

const REPLIES = [
  'You put your shoulder to the door again. The wood groans, gives a finger width, and then holds. Through the gap comes a breath of colder air and a smell like river weed.\n\nBehind you, from somewhere past the east arch, a single wet slap echoes, as if something heavy turned over in shallow water. Then silence. The drip goes on.',
  'You step back from the door and raise the lantern. Its light catches scratches low on the frame: four parallel grooves, old and worn smooth. They lead under the door.\n\nThe east arch waits. The passage beyond it bends south, and its floor is wet.',
]
let reply = 0

function stream(text: string, notes: string[]) {
  const e: Entry = { id: id(), kind: 'referee', text: '', notes, streaming: true }
  game.log.push(e)
  const live = game.log[game.log.length - 1] as Extract<Entry, { kind: 'referee' }>
  const words = text.split(/(?<=\s)/)
  let i = 0
  const iv = setInterval(() => {
    live.text += words.slice(i, i + 3).join('')
    i += 3
    if (i >= words.length) {
      clearInterval(iv)
      live.streaming = false
      game.thinking = false
    }
  }, 70)
}

export function send(text: string) {
  game.log.push(me(text))
  game.thinking = true
  setTimeout(() => stream(REPLIES[reply++ % REPLIES.length], ['wake: player message', 'no roll: the result is not uncertain']), 650)
}

export function longTurn() {
  game.thinking = true
  stream(Array(4).fill(REPLIES[0]).join('\n\n'), ['prototype: a long streamed turn for the scroll test'])
}

export function action(text: string) {
  game.log.push(act(text))
}

const d = (f: number) => 1 + Math.floor(Math.random() * f)

export function abilityCheck(key: string) {
  const score = sheet.abilities[key]
  const v = d(20)
  const ok = v === 1 || (v !== 20 && v <= score)
  game.log.push(
    card({
      proc: `${key} check`,
      who: sheet.name.split(' ')[0],
      outcome: ok ? 'Success' : 'Failure',
      tone: ok ? 'good' : 'bad',
      target: { value: score, compare: '≤' },
      dice: [{ faces: 20, value: v }],
      total: v,
      bands: [
        { label: 'Success', range: `1–${score}`, on: ok },
        { label: 'Failure', range: `${score + 1}–20`, on: !ok },
      ],
      detail: `Roll a d20 at or under ${key} ${score}. The player started this roll from the sheet.`,
      cite: 'core:ability-checks',
    }),
  )
}

export function reaction() {
  const a = d(6)
  const b = d(6)
  const t = a + b - 1
  const [outcome, tone]: [string, Tone] = t <= 2 ? ['Hostile', 'bad'] : t <= 5 ? ['Unfriendly', 'bad'] : t <= 8 ? ['Uncertain', 'mixed'] : t <= 11 ? ['Indifferent', 'mixed'] : ['Friendly', 'good']
  game.log.push(
    card({
      proc: 'Reaction',
      who: 'Referee',
      outcome,
      tone,
      dice: [{ faces: 6, value: a }, { faces: 6, value: b }],
      mod: -1,
      total: t,
      bands: [
        { label: 'Hostile', range: '2 or less', on: t <= 2 },
        { label: 'Unfriendly', range: '3–5', on: t > 2 && t <= 5 },
        { label: 'Uncertain', range: '6–8', on: t > 5 && t <= 8 },
        { label: 'Indifferent', range: '9–11', on: t > 8 && t <= 11 },
        { label: 'Friendly', range: '12+', on: t >= 12 },
      ],
      detail: '2d6 with the CHA modifier. The Referee rolled this for the eel priest.',
      flags: t <= 2 ? ['Attacks'] : undefined,
    }),
  )
}
