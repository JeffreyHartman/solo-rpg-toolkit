/** Tests for the levels of the OSE classes through the engine: THAC0, the XP of the next level, and `ose.level_up`. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { CLASSES } from '../../../plugins/ose/server/character.ts'
import { OsePlugin } from '../../../plugins/ose/server/index.ts'
import type { ClassLevels } from '../../../plugins/ose/server/levels.ts'
import type { Engine } from '../src/engine.ts'
import { IllegalActionError } from '../src/errors.ts'
import { ScriptedDice } from '../src/rng.ts'
import { copyOseTables, makeCampaign, NO_RULES, one, OSE_DATA_DIR, reopen, tempFolder, type NewMember } from './fixtures.ts'

/** Invented levels, which no book holds. */
const LEVELS: ClassLevels = {
  Fighter: [{ xp: 0, thac0: 18 }, { xp: 100, thac0: 15 }, { xp: 250, thac0: 11 }, { xp: 700, thac0: 11, hit_points: 3 }],
  Thief: [{ xp: 0, thac0: 20 }, { xp: 80, thac0: 16 }],
}
const HOB: NewMember = {
  name: 'Hob', class: 'Fighter', level: 1, xp: 0, hp: { value: 5, max: 5 },
  abilities: { STR: 10, INT: 10, WIS: 10, DEX: 10, CON: 13, CHA: 10 },
}

/** An engine of `party` with the invented levels. */
function table(t: TestContext, party: NewMember[], rolls: number[] = []): Engine {
  const root = tempFolder(t)
  const data = join(root, 'data')
  copyOseTables(data)
  writeFileSync(join(data, 'classes.json'), JSON.stringify(LEVELS))
  const campaign = makeCampaign(join(root, 'campaign'), { plugins: ['ose'], party })
  return reopen(campaign, new ScriptedDice(rolls), { ose: () => new OsePlugin(data, NO_RULES, null) })
}

/** Start a fight against a goblin at the party's area. It takes three rolls: its hit points and the initiative of each side. */
function startFight(engine: Engine): void {
  engine.act({ type: 'token', change: 'place', kind: 'monster', ref: 'goblin', label: 'goblin', area: 'gate', reason: 'It prowls.' }, 'referee')
  engine.act(engine.availableActions().find((action) => action.id.startsWith('start_fight:'))!.command)
}

const attack = (engine: Engine, member: string) =>
  engine.act({ type: 'procedure', name: 'ose.attack', inputs: { member, monster: 'm1' } }).find((e) => e.procedure === 'ose.attack')!

test('an attack uses the THAC0 of the class and the level of the member', (t) => {
  const engine = table(t, [{ ...HOB, level: 2 }, { ...HOB, name: 'Wren', class: 'Thief', level: 2 }], [8, 5, 2, 2, 2])
  assert.deepEqual(engine.state().party.members.map((m) => m.thac0), [15, 16])
  startFight(engine)

  const targets = ['c1', 'c2'].map((id) => (attack(engine, id).target as { source: string }).source)

  assert.deepEqual(targets, ['OSE attack throw: THAC0 15 vs AC 6', 'OSE attack throw: THAC0 16 vs AC 6'])
})

test('with the ascending AC rule a member has an attack bonus in place of its THAC0', (t) => {
  const engine = table(t, [{ ...HOB, level: 2 }], [8, 5, 2, 2])
  const shown = () => {
    const { thac0, attack_bonus } = engine.state().party.members[0]!
    return [thac0, attack_bonus]
  }
  assert.deepEqual(shown(), [15, null])

  engine.changeSetting('ose', 'ascending_ac', 'on')

  assert.deepEqual(shown(), [null, '+4'])
  startFight(engine)
  assert.equal((attack(engine, 'c1').target as { source: string }).source, 'OSE attack throw, ascending AC: attack bonus +4 vs ascending AC 13')
})

test('a level past the table keeps the THAC0 of its last level', (t) => {
  assert.equal(table(t, [{ ...HOB, level: 9 }]).state().party.members[0]!.thac0, 11)
})

test('a member with no class, as in the demo campaign, attacks with THAC0 19 and has no next level', (t) => {
  const { thac0, next_level } = table(t, [{ name: 'Brannoc' }]).state().party.members[0]!

  assert.deepEqual([thac0, next_level], [19, null])
})

const levelUp = (engine: Engine, member = 'c1') => one(engine.act({ type: 'ose.level_up', member }))
const levelActions = (engine: Engine) => engine.availableActions().filter((action) => action.id.startsWith('ose.level_up:'))
const hob = (engine: Engine) => engine.state().party.members[0]!

test('a member with the XP takes the next level: hit points with the CON modifier, the saves and THAC0', (t) => {
  const engine = table(t, [{ ...HOB, xp: 100 }], [5])
  const [action, ...others] = levelActions(engine)
  assert.deepEqual([action!.label, others], ['Level up Hob to level 2', []])

  const card = one(engine.act(action!.command))

  assert.equal(card.text, 'Hob is now level 2. Hit points: 1d8 + 1 = 6. 5/5 becomes 11/11.')
  assert.equal((card.cite as { rule: string }).rule, 'ose.gaining_levels')
  const { level, xp, hp, saves, thac0 } = hob(engine)
  assert.deepEqual({ level, xp, hp, saves, thac0 }, {
    level: 2, xp: 100, hp: { value: 11, max: 11 }, saves: { death: 12, wands: 13, paralysis: 14, breath: 15, spells: 16 }, thac0: 15,
  })
  assert.deepEqual(levelActions(engine), [])
})

test('a wounded member keeps the wound', (t) => {
  const engine = table(t, [{ ...HOB, xp: 100, hp: { value: 2, max: 5 } }], [5])

  assert.match(levelUp(engine).text as string, / 2\/5 becomes 8\/11\.$/)
})

test('a roll and a modifier below 1 add 1 hit point', (t) => {
  const engine = table(t, [{ ...HOB, xp: 100, abilities: { ...(HOB.abilities as object), CON: 3 } }], [2])

  assert.equal(levelUp(engine).text, 'Hob is now level 2. Hit points: 1d8 - 3 = 1. 5/5 becomes 6/6.')
})

test('a level with a fixed number adds it with no roll and no modifier', (t) => {
  const engine = table(t, [{ ...HOB, level: 3, xp: 700 }])

  assert.equal(levelUp(engine).text, 'Hob is now level 4. Hit points: +3. 5/5 becomes 8/8.')
  assert.equal(hob(engine).level, 4)
})

test('a member with the XP of two levels takes them one by one', (t) => {
  const engine = table(t, [{ ...HOB, xp: 250 }], [1, 1])

  for (const level of [2, 3]) {
    assert.deepEqual(levelActions(engine).map((action) => action.label), [`Level up Hob to level ${level}`])
    levelUp(engine)
  }

  assert.deepEqual(levelActions(engine), [])
  assert.deepEqual(hob(engine).hp, { value: 9, max: 9 })
})

for (const [what, member, message] of [
  ['with too little XP', { ...HOB, xp: 60 }, 'Hob needs 40 more XP for level 2'],
  ['that is dead', { ...HOB, xp: 100, conditions: ['dead'] }, 'Hob is dead'],
  ['at the highest level of the class', { ...HOB, level: 4, xp: 9000 }, 'Hob is at the highest level of the class'],
] as const) {
  test(`a member ${what} gets no new level`, (t) => {
    const engine = table(t, [member, { ...HOB, name: 'Wren' }] as NewMember[])

    assert.deepEqual(levelActions(engine), [])
    assert.throws(() => levelUp(engine), new IllegalActionError(message))
  })
}

test('nobody takes a level during a fight', (t) => {
  const engine = table(t, [{ ...HOB, xp: 100 }], [8, 5, 2])
  startFight(engine)

  assert.deepEqual(levelActions(engine), [])
  assert.throws(() => levelUp(engine), new IllegalActionError('nobody takes a level during a fight'))
})

test('a level that the player types rolls no hit points', (t) => {
  const engine = table(t, [HOB])

  engine.act({ type: 'set_field', who: 'c1', field: 'level', value: 3 })

  assert.deepEqual(hob(engine).hp, { value: 5, max: 5 })
})

test('the sheet gives the XP of the next level, or says that there is none', (t) => {
  const party = [HOB, { ...HOB, name: 'Wren', class: 'Thief', level: 2 }]

  assert.deepEqual(table(t, party).state().party.members.map((m) => m.next_level), ['100', 'highest level'])
})

test('the committed table has every level of each class, and the XP rises with the level', () => {
  const committed = JSON.parse(readFileSync(join(OSE_DATA_DIR, 'classes.json'), 'utf8')) as ClassLevels

  assert.deepEqual(Object.keys(committed).sort(), [...CLASSES].sort())
  assert.deepEqual(Object.entries(committed).map(([name, levels]) => [name, levels.length]), [
    ['Bard', 14], ['Cleric', 14], ['Dwarf', 12], ['Elf', 10], ['Fighter', 14], ['Halfling', 8], ['Magic-User', 14], ['Thief', 14],
  ])
  for (const [name, levels] of Object.entries(committed)) {
    assert.equal(levels[0]!.xp, 0)
    levels.slice(1).forEach((level, i) => {
      assert.ok(level.xp > levels[i]!.xp && level.thac0 <= levels[i]!.thac0, `${name} ${i + 2}`)
      assert.equal(level.hit_points !== undefined, i + 2 > 9, `${name} ${i + 2}`)
    })
  }
})
