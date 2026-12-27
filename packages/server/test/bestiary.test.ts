/** Tests for the OSE bestiary through the engine: a fight against the monsters of an invented file in a temp rules library. */
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { OsePlugin } from '../../../plugins/ose/server/index.ts'
import type { Combat } from '../src/combat.ts'
import type { Engine } from '../src/engine.ts'
import { PLAYER, type Plugin } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { Token } from '../src/state.ts'
import { copyOseTables, makeCampaign, one, OSE_DATA_DIR, reopen, tempFolder } from './fixtures.ts'

/** The rolls of an encounter with a hostile group, distance, surprise and reaction, and of an initiative that the party wins. */
const HOSTILE = [2, 2, 5, 5, 1, 1]
const PARTY_FIRST = [5, 2]

/** A stat block in the form of an imported monster file. */
function block({ ac = '6 [13]', hd = '1 (4hp)', attacks = '1 × nip (1d6)', thac0 = '19 [0]', appearing = '2d4 (4d6)' } = {}): string {
  return [
    'Pests of the fens.', `**AC** ${ac}, **HD** ${hd}, **Att** ${attacks},`,
    `**THAC0** ${thac0}, **MV** 90’ (30’), **ML** 7, **NA** ${appearing}, **TT** None`, '- **Smell:** Of old eggs.',
  ].join('\n\n')
}

/** `AMBUSH` sends an encounter of `monsters`, which OSE answers. */
const AMBUSH: Plugin = {
  name: 'ambush',
  kind: 'module',
  register(registry) {
    registry.addCommand('ambush.ambush', (_state, command) => [{
      type: 'encounter', cause: 'area', monsters: command.monsters, text: 'An ambush.',
    }], [PLAYER])
  },
}

interface Fens {
  engine: Engine
  /** Write the monster file of the rules library, with a stat block under each heading. */
  write: (monsters: Record<string, string>) => void
}

function fens(t: TestContext, rolls: number[], monsters: Record<string, string>, dataDir = OSE_DATA_DIR): Fens {
  const root = tempFolder(t)
  const rules = join(root, 'rules')
  mkdirSync(join(rules, 'ose'), { recursive: true })
  const write: Fens['write'] = (blocks) => {
    const sections = Object.entries(blocks).map(([heading, text]) => `## ${heading}\n\n${text}\n`)
    writeFileSync(join(rules, 'ose', 'monsters.md'), ['# Monsters\n', ...sections].join('\n'))
  }
  write(monsters)
  const campaign = makeCampaign(join(root, 'campaign'), { plugins: ['ose', 'ambush'] })
  const factories = { ose: () => new OsePlugin(dataDir, rules, null), ambush: () => AMBUSH }
  return { engine: reopen(campaign, new ScriptedDice(rolls), factories), write }
}

const ambush = (engine: Engine, monsters: string) => engine.act({ type: 'ambush.ambush', monsters })
const foes = (engine: Engine) => {
  const { rows, plugins } = engine.state().combat as Combat
  const { stats } = plugins.ose as unknown as { stats: Record<string, { ac: number; thac0: number; damage: string | null }> }
  return rows.map(({ id, name, hp }) => ({ name, hp: (hp as { max: number }).max, ac: stats[id]!.ac, thac0: stats[id]!.thac0, damage: stats[id]!.damage }))
}
const names = (engine: Engine) => foes(engine).map((foe) => foe.name)
const labels = (engine: Engine) => {
  const state = engine.state()
  return state.maps[state.active_map!]!.tokens.filter((token) => token.kind === 'monster').map((token) => token.label)
}

test("a monster fights with the armour class, hit dice, THAC0 and damage of the player's book", (t) => {
  const bog = block({ ac: '–1 [20]', hd: '3+2** (15hp)', attacks: '1 × gaze (sleep), 2 × claw (1d4 + 1), 1 × bite (2d8)', thac0: '16 [+3]' })
  const { engine } = fens(t, [...HOSTILE, 5, 1, 8, ...PARTY_FIRST], { Bogwight: bog })

  ambush(engine, 'Bogwight')

  assert.deepEqual(foes(engine), [{ name: 'bogwight', hp: 16, ac: -1, thac0: 16, damage: '1d4+1' }])
})

test('half a hit die rolls 1d4, and a modifier never takes the hit points below 1', (t) => {
  const monsters = { Mote: block({ hd: '½ (2hp)' }), Wisp: block({ hd: '1–1 (3hp)' }) }
  const { engine } = fens(t, [...HOSTILE, 4, ...PARTY_FIRST, ...HOSTILE, 1], monsters)

  ambush(engine, 'Mote')
  ambush(engine, 'Wisp')

  assert.deepEqual(foes(engine).map(({ name, hp }) => [name, hp]), [['mote', 4], ['wisp', 1]])
  assert.throws(() => ambush(fens(t, [...HOSTILE, 5], monsters).engine, 'Mote'), /out of bounds \[1, 4\]/)
})

test('a monster with no damage dice hits and does no damage', (t) => {
  const { engine } = fens(t, [...HOSTILE, 4, 2, 5, 20], { Shrill: block({ attacks: '1 × wail (fear)' }) })
  ambush(engine, 'Shrill')

  const events = engine.act({ type: 'ose.monster_action', monster: 'm1', kind: 'attack', target: 'c1', action: 'wails', reason: 'It is hungry.' }, 'referee')

  assert.equal(events.find((e) => e.procedure === 'ose.monster_attack')!.outcome, 'hit')
  assert.ok(!events.some((e) => e.procedure === 'ose.damage'))
})

const GRIBS = { Grib: block({ appearing: '1d4+1 (0)' }), Hobgrib: block({ ac: '3 [16]', appearing: '1 (1d6)' }), Fenling: block({ appearing: '0 (2d6)' }) }
/** What each text means: the monster, the roll of its number appearing, and the count. */
const TEXTS: [text: string, name: string, rolls: number[], count: number][] = [
  ['Grib', 'grib', [], 1],
  ['A Grib', 'grib', [], 1],
  ['Gribs', 'grib', [2], 3],
  ['The fen GRIBS of the mire', 'grib', [1], 2],
  ['2 gribs', 'grib', [], 2],
  ['Three fen gribs', 'grib', [], 3],
  ['hobgribs', 'hobgrib', [], 1],
  ['Two hob-gribs', 'hobgrib', [], 2],
  ['Grib and hobgrib', 'hobgrib', [], 1],
  ['Fenlings', 'fenling', [], 1],
]
for (const [text, name, rolls, count] of TEXTS) {
  test(`"${text}" is a group of ${count} ${name}`, (t) => {
    const { engine } = fens(t, [...rolls, ...HOSTILE, ...Array<number>(count).fill(4), ...PARTY_FIRST], GRIBS)

    ambush(engine, text)

    assert.deepEqual(names(engine), Array<string>(count).fill(name))
  })
}

test('the names of the book are found inverted, joined and in the plural', (t) => {
  const monsters = { 'Wyrm, Bog': block(), 'Mud Man': block(), 'Marsh Wolf': block(), 'Fen Harpy': block(), 'Imp (Lesser)': block() }
  const texts = ['1 bog wyrm', '1 Wyrm, Bog', '1 Mudman', '2 marsh wolves', '2 fen harpies', '2 lesser imps']
  const fight = [...HOSTILE, 4, 4]
  const { engine } = fens(t, [...HOSTILE, 4, ...PARTY_FIRST, ...HOSTILE, 4, ...HOSTILE, 4, ...fight, ...fight, ...fight], monsters)

  for (const text of texts) ambush(engine, text)

  assert.deepEqual(labels(engine), ['bog wyrm', 'bog wyrm', 'mud man', '2 marsh wolves', '2 fen harpies', '2 lesser imps'])
  assert.deepEqual(new Set(names(engine)), new Set(['bog wyrm', 'mud man', 'marsh wolf', 'fen harpy', 'lesser imp']))
})

test('an irregular name finds its monster only through an alias', (t) => {
  const data = tempFolder(t)
  copyOseTables(data)
  const monsters = { 'Mud Man': block({ appearing: '1d4 (0)' }) }
  const { engine: without } = fens(t, [...HOSTILE, 4, ...PARTY_FIRST], monsters, data)
  ambush(without, 'Mudmen')
  assert.deepEqual(names(without), ['mudmen'])

  writeFileSync(join(data, 'monster-aliases.json'), JSON.stringify({ mudmen: 'Mud Man' }))
  const { engine } = fens(t, [2, ...HOSTILE, 4, 4, ...PARTY_FIRST], monsters, data)
  ambush(engine, 'Mudmen')

  assert.deepEqual(names(engine), ['mud man', 'mud man'])
  assert.deepEqual(labels(engine), ['2 mud men'])
})

test('a placed token whose label is in the plural rolls its number appearing once, and its label keeps the count', (t) => {
  const { engine } = fens(t, [2, 4, 4, 4, ...PARTY_FIRST], GRIBS)
  const placed = one(engine.act({ type: 'token', change: 'place', kind: 'monster', ref: 'grib', label: 'gribs', area: 'gate', reason: 'They nest here.' }, 'referee'))

  engine.act({ type: 'ose.start_fight', tokens: [(placed.token as Token).id] })

  assert.deepEqual(names(engine), ['grib', 'grib', 'grib'])
  assert.deepEqual(labels(engine), ['3 gribs'])
})

test('a monster in no book fights with the generic numbers, and a line that only the Referee gets names it', (t) => {
  const { engine } = fens(t, [...HOSTILE, 5, ...PARTY_FIRST, ...HOSTILE, 5, ...HOSTILE, 5], GRIBS)

  const told = (text: string) => ambush(engine, text).filter((e) => e.type === 'ose.generic_monster').map((e) => [e.hidden, e.text])

  const line = [[true, 'No stat block for "gribling": it fights with generic numbers.']]
  assert.deepEqual([told('A gribling'), told('Gribling'), told('Grib')], [line, line, []])
  assert.deepEqual(foes(engine)[0], { name: 'gribling', hp: 5, ac: 9, thac0: 19, damage: '1d6' })
})

/** A monster of several sizes, or with no hit dice: its values, the rolls of its hit points, and the row that it gives. */
const SIZES: [form: string, values: Parameters<typeof block>[0], rolls: number[], row: object][] = [
  ['a list of sizes', { ac: '4 [15] / 2 [17] / –1 [20]', hd: '2/4/6* (9/18/27hp)', attacks: '1 × slap (1d4/2d4/3d4)', thac0: '18 [+1] / 16 [+3] / 14 [+5]' },
    [3, 5], { hp: 8, ac: 4, thac0: 18, damage: '1d4' }],
  ['a range of hit dice', { hd: '3* to 5** (13/18/ 22hp)', attacks: '3 to 5 × nip (1d8)', thac0: 'By **HD** (17 [+2] to 15 [+4])' },
    [3, 5, 1], { hp: 9, ac: 6, thac0: 17, damage: '1d8' }],
  ['hit points in place of hit dice', { hd: '2hp*' }, [], { hp: 2, ac: 6, thac0: 19, damage: '1d6' }],
]
for (const [form, values, rolls, row] of SIZES) {
  test(`a stat block with ${form} gives the first of each value`, (t) => {
    const { engine } = fens(t, [...HOSTILE, ...rolls, ...PARTY_FIRST], { 'Many-Head': block(values) })

    ambush(engine, 'Many-Head')

    assert.deepEqual(foes(engine), [{ name: 'many-head', ...row }])
  })
}

test('a stat block that cannot be read leaves its monster out', (t) => {
  const { engine } = fens(t, [...HOSTILE, 5, ...PARTY_FIRST], { Ooze: block({ ac: 'No hit roll required' }) })

  ambush(engine, 'Ooze')

  assert.equal(foes(engine)[0]!.ac, 9)
})

test('a stat block of the library wins over the committed one, and a change of the file counts at the next fight', (t) => {
  const { engine, write } = fens(t, [...HOSTILE, 4, ...PARTY_FIRST, ...HOSTILE, 4], {})

  ambush(engine, 'Goblin')
  write({ Goblin: block({ ac: '1 [18]' }) })
  ambush(engine, 'Goblin')

  assert.deepEqual(foes(engine).map((foe) => foe.ac), [6, 1])
})
