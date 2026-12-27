/** Tests for the levels of the OSE classes through the engine: THAC0, the XP of the next level, and `ose.level_up`. */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { CLASSES } from '../../../plugins/ose/server/character.ts'
import { OsePlugin } from '../../../plugins/ose/server/index.ts'
import type { ClassLevel } from '../../../plugins/ose/server/levels.ts'
import type { Engine } from '../src/engine.ts'
import { ScriptedDice } from '../src/rng.ts'
import { copyOseTables, makeCampaign, NO_RULES, OSE_DATA_DIR, reopen, tempFolder, type NewMember } from './fixtures.ts'

/** Invented levels, which no book holds. */
const LEVELS: Record<string, ClassLevel[]> = {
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

  assert.deepEqual(targets, ['OSE attack throw: THAC0 15 vs AC 9', 'OSE attack throw: THAC0 16 vs AC 9'])
})

test('a level past the table keeps the THAC0 of its last level', (t) => {
  assert.equal(table(t, [{ ...HOB, level: 9 }]).state().party.members[0]!.thac0, 11)
})

test('the committed table has every level of each class, and the XP rises with the level', () => {
  const committed = JSON.parse(readFileSync(join(OSE_DATA_DIR, 'classes.json'), 'utf8')) as Record<string, ClassLevel[]>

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
