/** Tests for the OSE bestiary through the engine: a fight against the monsters of an invented file in a temp rules library. */
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { FlextalePlugin } from '../../../plugins/flextale/server/index.ts'
import type { Attack } from '../../../plugins/ose/server/bestiary.ts'
import { OsePlugin } from '../../../plugins/ose/server/index.ts'
import type { Combat } from '../src/combat.ts'
import type { Engine } from '../src/engine.ts'
import { PLAYER, type Plugin } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { Event, Token } from '../src/state.ts'
import { copyOseTables, makeCampaign, one, OSE_DATA_DIR, reopen, tempFolder, wakes } from './fixtures.ts'
import { writeTables } from './flextale-fakes.ts'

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

function fens(t: TestContext, rolls: number[], monsters: Record<string, string>, dataDir = OSE_DATA_DIR, plugins = ['ose', 'ambush']): Fens {
  const root = tempFolder(t)
  const rules = join(root, 'rules')
  mkdirSync(join(rules, 'ose'), { recursive: true })
  const write: Fens['write'] = (blocks) => {
    const sections = Object.entries(blocks).map(([heading, text]) => `## ${heading}\n\n${text}\n`)
    writeFileSync(join(rules, 'ose', 'monsters.md'), ['# Monsters\n', ...sections].join('\n'))
  }
  write(monsters)
  const campaign = makeCampaign(join(root, 'campaign'), { plugins, party: [{ name: 'Brannoc', hp: { value: 8, max: 8 } }] })
  const factories = { ose: () => new OsePlugin(dataDir, rules, null), flextale: () => new FlextalePlugin(dataDir), ambush: () => AMBUSH }
  return { engine: reopen(campaign, new ScriptedDice(rolls), factories), write }
}

const ambush = (engine: Engine, monsters: string) => engine.act({ type: 'ambush.ambush', monsters })
const foes = (engine: Engine) => {
  const { rows, plugins } = engine.state().combat as Combat
  const { stats } = plugins.ose as unknown as { stats: Record<string, { ac: number; thac0: number; attacks: Attack[] }> }
  return rows.map(({ id, name, hp }) => {
    const { ac, thac0, attacks } = stats[id]!
    return { name, hp: (hp as { max: number }).max, ac, thac0, attacks: attacks.map((attack) => [attack.count, attack.name, attack.damage]) }
  })
}
const names = (engine: Engine) => foes(engine).map((foe) => foe.name)
const labels = (engine: Engine) => {
  const state = engine.state()
  return state.maps[state.active_map!]!.tokens.filter((token) => token.kind === 'monster').map((token) => token.label)
}

test("a monster fights with the armour class, hit dice, THAC0 and attacks of the player's book", (t) => {
  const bog = block({ ac: '–1 [20]', hd: '3+2** (15hp)', attacks: '1 × gaze (sleep), 2 × claw (1d4 + 1), 1 × bite (2d8)', thac0: '16 [+3]' })
  const { engine } = fens(t, [...HOSTILE, 5, 1, 8, ...PARTY_FIRST], { Bogwight: bog })

  ambush(engine, 'Bogwight')

  assert.deepEqual(foes(engine), [{ name: 'bogwight', hp: 16, ac: -1, thac0: 16, attacks: [[1, 'gaze', null], [2, 'claw', '1d4+1'], [1, 'bite', '2d8']] }])
})

test("the player's copy of a fight holds no stat block", (t) => {
  const { engine } = fens(t, [...HOSTILE, 4, ...PARTY_FIRST], { Grib: block() })

  ambush(engine, 'Grib')

  const { rows, plugins } = engine.playerState().combat as unknown as Combat
  assert.deepEqual(rows, (engine.state().combat as Combat).rows)
  assert.deepEqual({ ...plugins.ose as object }, { phase: 'party', next: 'monsters', acted: [], waiting: [] })
})

test('half a hit die rolls 1d4, and a modifier never takes the hit points below 1', (t) => {
  const monsters = { Mote: block({ hd: '½ (2hp)' }), Wisp: block({ hd: '1–1 (3hp)' }) }
  const { engine } = fens(t, [...HOSTILE, 4, ...PARTY_FIRST, ...HOSTILE, 1], monsters)

  ambush(engine, 'Mote')
  ambush(engine, 'Wisp')

  assert.deepEqual(foes(engine).map(({ name, hp }) => [name, hp]), [['mote', 4], ['wisp', 1]])
  assert.throws(() => ambush(fens(t, [...HOSTILE, 5], monsters).engine, 'Mote'), /out of bounds \[1, 4\]/)
})

/** The first of the routines of an attacks value: its count, name and damage. */
const ROUTINES: [attacks: string, routine: [number, string | null, string | null][]][] = [
  ['[2 × claw (1d4), 1 × bite (1d8)] or spells', [[2, 'claw', '1d4'], [1, 'bite', '1d8']]],
  ['1 × club (1d6 or by weapon + 1) or [2 × fist (1d3), 1 × kick (1d4)]', [[1, 'club', '1d6']]],
  ['1 × wail (fear) or 1 × bite (1d6)', [[1, 'wail', null]]],
  ['1 × wail or 1 × bite (1d6)', [[1, 'wail', null]]],
  ['1 × bite (1d6), [2 × claw (1d3) or 1 × tail]', [[1, 'bite', '1d6'], [2, 'claw', '1d3']]],
  ['1 × gaze (sleep) or breath, 1 × tail (1d6)', [[1, 'gaze', null], [1, 'tail', '1d6']]],
  ['1 × touch or club (1d6)', [[1, 'touch', '1d6']]],
  ['1 or 2 × club (1d6)', [[1, 'club', '1d6']]],
  ['1 × bite (1d6 + poison), spells', [[1, 'bite', '1d6'], [1, 'spells', null]]],
  ['1 × spit (1d10 + 1d6 heat)', [[1, 'spit', '1d10']]],
  ['1 × gaze (sleep, for 2d4 turns), 1 × peck (1hp + itch)', [[1, 'gaze', null], [1, 'peck', '1']]],
  ['2 × peck (1 or 1hp)', [[2, 'peck', '1']]],
  ['None', []],
]
for (const [attacks, routine] of ROUTINES) {
  test(`"${attacks}" is read as its first routine`, (t) => {
    const { engine } = fens(t, [...HOSTILE, 4, ...PARTY_FIRST], { Bogwight: block({ attacks }) })

    ambush(engine, 'Bogwight')

    assert.deepEqual(foes(engine)[0]!.attacks, routine)
  })
}

const MONSTERS_FIRST = [2, 5]
const wyrm = (attacks: string) => ({ 'Wyrm, Bog': block({ attacks }) })
const CLAWS_AND_BITE = wyrm('2 × claw (1d4), 1 × bite (2d8)')
const strike = (engine: Engine) => engine.act({
  type: 'ose.monster_action', monster: 'm1', kind: 'attack', target: 'c1', action: 'strikes', reason: 'It is hungry.',
}, 'referee')
/** The cards of the monsters' attacks and of their damage. */
const attackCards = (events: Event[]) => events
  .filter((e) => e.procedure === 'ose.monster_attack' || e.procedure === 'ose.damage')
  .map((e) => [e.attacker ?? 'damage', e.outcome, e.dice, e.rolls])

test('a monster makes each attack of its routine, in the order of the stat block', (t) => {
  const { engine } = fens(t, [...HOSTILE, 4, ...MONSTERS_FIRST, 19, 2, 2, 18, 1, 1], CLAWS_AND_BITE)
  ambush(engine, 'Bog Wyrm')

  const events = strike(engine)

  assert.deepEqual(attackCards(events), [
    ['bog wyrm m1, claw', 'hit', 'd20', [19]], ['damage', 'damage', '1d4', [2]],
    ['bog wyrm m1, claw', 'miss', 'd20', [2]],
    ['bog wyrm m1, bite', 'hit', 'd20', [18]], ['damage', 'damage', '2d8', [1, 1]],
  ])
  assert.deepEqual(wakes(events), [])
})

test('a target that drops to 0 hit points gets no more attacks', (t) => {
  const { engine } = fens(t, [...HOSTILE, 4, ...MONSTERS_FIRST, 19, 4, 19, 4], CLAWS_AND_BITE)
  ambush(engine, 'Bog Wyrm')

  assert.deepEqual(attackCards(strike(engine)).filter(([who]) => who !== 'damage').map(([who]) => who), ['bog wyrm m1, claw', 'bog wyrm m1, claw'])
})

test('an attack with no damage dice gives a card with no roll, and wakes the Referee', (t) => {
  const { engine } = fens(t, [...HOSTILE, 4, ...MONSTERS_FIRST, 2], wyrm('1 × gaze (sleep), 1 × bite (2d8)'))
  ambush(engine, 'Bog Wyrm')

  const events = strike(engine)

  assert.deepEqual(attackCards(events), [['bog wyrm m1, gaze', 'referee', '', []], ['bog wyrm m1, bite', 'miss', 'd20', [2]]])
  assert.equal(events.find((e) => e.outcome === 'referee')!.text, 'bog wyrm m1, gaze, against Brannoc: the Referee rules on it.')
  assert.deepEqual(wakes(events).map((e) => e.reason), ['bog wyrm m1 attacks Brannoc with gaze, which the Referee rules on'])
})

test('several attacks with no damage dice give one card and one wake, with their count', (t) => {
  const { engine } = fens(t, [...HOSTILE, 4, ...MONSTERS_FIRST, 2], wyrm('8 × tentacle (sleep), 1 × bite (2d8)'))
  ambush(engine, 'Bog Wyrm')

  const events = strike(engine)

  assert.deepEqual(attackCards(events).map(([who]) => who), ['bog wyrm m1, 8 × tentacle', 'bog wyrm m1, bite'])
  assert.deepEqual(wakes(events).map((e) => e.reason), ['bog wyrm m1 attacks Brannoc with 8 × tentacle, which the Referee rules on'])
})

test('a monster with no listed attack that is told to attack gives one card with no roll, and wakes the Referee', (t) => {
  const { engine } = fens(t, [...HOSTILE, 4, ...MONSTERS_FIRST], wyrm('None'))
  ambush(engine, 'Bog Wyrm')

  const events = strike(engine)

  assert.deepEqual(attackCards(events), [['bog wyrm m1', 'referee', '', []]])
  assert.equal(events.find((e) => e.outcome === 'referee')!.text, 'bog wyrm m1 has no listed attack: the Referee rules on it.')
  assert.deepEqual(wakes(events).map((e) => e.reason), ['bog wyrm m1 attacks Brannoc with no listed attack, which the Referee rules on'])
})

test('a monster with no listed attack does nothing to a party that runs', (t) => {
  const { engine } = fens(t, [...HOSTILE, 4, ...PARTY_FIRST, 1], wyrm('None'))
  ambush(engine, 'Bog Wyrm')
  const run = engine.availableActions().find((action) => action.command.type === 'ose.run')!

  assert.deepEqual(attackCards(engine.act(run.command)), [])
})

test('an attack with a fixed number of damage takes that number with no roll', (t) => {
  const { engine } = fens(t, [...HOSTILE, 4, ...MONSTERS_FIRST, 19], wyrm('1 × peck (2hp)'))
  ambush(engine, 'Bog Wyrm')

  const events = strike(engine)

  assert.deepEqual(attackCards(events), [['bog wyrm m1, peck', 'hit', 'd20', [19]], ['damage', 'damage', '', []]])
  assert.equal(events.find((e) => e.procedure === 'ose.damage')!.text, 'Brannoc takes 2 damage.')
})

test('a party that runs gets the first attack of the routine, once and at +2', (t) => {
  const { engine } = fens(t, [...HOSTILE, 4, ...PARTY_FIRST, 1, 2], CLAWS_AND_BITE)
  ambush(engine, 'Bog Wyrm')
  const run = engine.availableActions().find((action) => action.command.type === 'ose.run')!

  const cards = engine.act(run.command).filter((e) => e.procedure === 'ose.monster_attack')

  assert.deepEqual(cards.map((e) => [e.attacker, e.total]), [['bog wyrm m1, claw', 4]])
})

for (const [monster, rolls, attackers] of [
  [CLAWS_AND_BITE, [2, 2, 2], ['bog wyrm m1, claw', 'bog wyrm m1, claw', 'bog wyrm m1, bite']],
  [wyrm('None'), [], ['bog wyrm m1']],
] as const) {
  test(`the FlexTale Simple AI makes the full routine: ${attackers.join('; ')}`, (t) => {
    const data = tempFolder(t)
    copyOseTables(data)
    writeTables(data, { 'simple-ai-action': [[1, 20, 'Attack the nearest']], 'simple-ai-target': [[1, 20, 'Closest foe']] })
    const { engine } = fens(t, [...HOSTILE, 4, ...MONSTERS_FIRST, 1, 1, ...rolls], monster, data, ['ose', 'flextale', 'ambush'])

    assert.deepEqual(attackCards(ambush(engine, 'Bog Wyrm')).map(([who]) => who), attackers)
  })
}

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
  assert.deepEqual(foes(engine)[0], { name: 'gribling', hp: 5, ac: 9, thac0: 19, attacks: [[1, null, '1d6']] })
})

test('a monster that fights with the stat block of a shorter name has a line for the Referee that names the block', (t) => {
  const { engine } = fens(t, [...HOSTILE, 4, ...PARTY_FIRST, ...HOSTILE, 4, 4, ...HOSTILE, 4, 4], GRIBS)

  const told = (text: string) => ambush(engine, text).filter((e) => e.hidden).map((e) => e.text)

  assert.deepEqual(told('Young Fen Grib'), ['No stat block for "young fen grib": it fights with that of "grib".'])
  assert.deepEqual(told('2 young hob-gribs'), ['No stat block for "young hob gribs": it fights with that of "hobgrib".'])
  assert.deepEqual(told('Two hob-gribs'), [])
})

test('a token of the Referee tells of a borrowed stat block only when its ref has a longer name', (t) => {
  const { engine } = fens(t, [4, ...PARTY_FIRST, 4], GRIBS)
  const told = (ref: string) => {
    const placed = one(engine.act({ type: 'token', change: 'place', kind: 'monster', ref, label: 'old grib', area: 'gate', reason: 'It nests here.' }, 'referee'))
    return engine.act({ type: 'ose.start_fight', tokens: [(placed.token as Token).id] }).filter((e) => e.hidden).length
  }

  assert.deepEqual([told('grib'), told('old grib')], [0, 1])
})

/** A monster of several sizes, or with no hit dice: its values, the rolls of its hit points, and the row that it gives. */
const SIZES: [form: string, values: Parameters<typeof block>[0], rolls: number[], row: object][] = [
  ['a list of sizes', { ac: '4 [15] / 2 [17] / –1 [20]', hd: '2/4/6* (9/18/27hp)', attacks: '1 × slap (1d4/2d4/3d4)', thac0: '18 [+1] / 16 [+3] / 14 [+5]' },
    [3, 5], { hp: 8, ac: 4, thac0: 18, attacks: [[1, 'slap', '1d4']] }],
  ['a range of hit dice', { hd: '3* to 5** (13/18/ 22hp)', attacks: '3 to 5 × nip (1d8)', thac0: 'By **HD** (17 [+2] to 15 [+4])' },
    [3, 5, 1], { hp: 9, ac: 6, thac0: 17, attacks: [[3, 'nip', '1d8']] }],
  ['hit points in place of hit dice', { hd: '2hp*' }, [], { hp: 2, ac: 6, thac0: 19, attacks: [[1, 'nip', '1d6']] }],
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
