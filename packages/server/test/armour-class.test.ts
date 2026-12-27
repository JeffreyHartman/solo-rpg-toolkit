/** Tests for the armor class of an OSE member: worn gear, Dexterity and the AC modifier, on the sheet and in a fight. */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { DerivedFieldError } from '../src/errors.ts'
import { PLAYER, REFEREE } from '../src/registry.ts'
import { carry, goblinFight, one, oseEngine, serveApp, type CampaignOptions, type NewMember } from './fixtures.ts'

const BRANNOC: NewMember = {
  name: 'Brannoc', class: 'Fighter', level: 1, hp: { value: 6, max: 6 },
  abilities: { STR: 10, INT: 10, WIS: 10, DEX: 10, CON: 10, CHA: 10 },
}

const fighter = (t: TestContext, rolls: number[] = [], options: CampaignOptions = {}) =>
  oseEngine(t, rolls, { party: [BRANNOC], ...options })

const withDex = (DEX: number): NewMember => ({ ...BRANNOC, abilities: { ...(BRANNOC.abilities as object), DEX } })

const ac = (engine: Engine) => engine.state().party.members[0]!.ac

const set = (engine: Engine, command: Record<string, unknown>) => engine.act({ type: 'set_field', who: 'c1', ...command })

const mark = (engine: Engine, row: string, worn: boolean) => set(engine, { field: 'items', row, cell: 'worn', value: worn })

function wear(engine: Engine, name: string): string {
  const row = carry(engine, 'c1', name)
  mark(engine, row, true)
  return row
}

test('a member with no armour has AC 9, and worn armour and a worn shield lower it', (t) => {
  const engine = fighter(t)
  assert.equal(ac(engine), 9)

  wear(engine, 'Chainmail')
  assert.equal(ac(engine), 5)

  wear(engine, 'Shield')
  assert.equal(ac(engine), 4)
})

for (const [name, expected] of [['Leather armour', 7], ['Chainmail', 5], ['Plate mail', 3], ['Shield', 8]] as const) {
  test(`${name} arrives not worn, and gives AC ${expected} when it is worn`, (t) => {
    const engine = fighter(t)
    const row = carry(engine, 'c1', name)
    assert.equal(ac(engine), 9)

    mark(engine, row, true)
    assert.equal(ac(engine), expected)

    mark(engine, row, false)
    assert.equal(ac(engine), 9)
  })
}

test('a second worn armour takes the mark off the first', (t) => {
  const engine = fighter(t)
  wear(engine, 'Plate mail')
  wear(engine, 'Leather armour')

  assert.deepEqual(engine.state().items!.map((i) => [i.name, i.data.worn]), [['Plate mail', false], ['Leather armour', true]])
  assert.equal(ac(engine), 7)
})

test('armour that a member gives away no longer counts', (t) => {
  const engine = fighter(t)
  const row = wear(engine, 'Plate mail')
  engine.act({ type: 'give', item: row, to: 'party' })

  assert.equal(ac(engine), 9)
})

test('an item that the player makes armour gives no protection before it has an AC', (t) => {
  const engine = fighter(t)
  const row = carry(engine, 'c1', 'Bone coat')
  set(engine, { field: 'items', row, cell: 'kind', value: 'armour' })
  mark(engine, row, true)
  assert.equal(ac(engine), 9)

  set(engine, { field: 'items', row, cell: 'ac', value: 6 })
  assert.equal(ac(engine), 6)
})

for (const [dex, expected] of [[13, 8], [8, 10]] as const) {
  test(`Dexterity ${dex} gives AC ${expected}`, (t) => {
    assert.equal(ac(fighter(t, [], { party: [withDex(dex)] })), expected)
  })
}

test('an edit of Dexterity changes the AC', (t) => {
  const engine = fighter(t)
  set(engine, { field: 'abilities', part: 'DEX', value: 18 })

  assert.equal(ac(engine), 6)
})

test('an AC modifier of 2 lowers the AC by 2', (t) => {
  const engine = fighter(t)
  const card = one(set(engine, { field: 'ac_modifier', value: 2 }))

  assert.equal(card.text, 'Player edit. Brannoc: AC modifier not set → 2')
  assert.equal(ac(engine), 7)
})

test('nobody edits the AC, and a saved AC is not read', (t) => {
  const engine = fighter(t, [], { party: [{ ...BRANNOC, ac: 2 }] })
  for (const actor of [PLAYER, REFEREE]) {
    assert.throws(() => engine.act({ type: 'set_field', who: 'c1', field: 'ac', value: 1 }, actor), DerivedFieldError)
  }

  assert.equal(ac(engine), 9)
})

test('the ascending AC rule turns the number on the sheet around, from the moment it is on', (t) => {
  const engine = fighter(t)
  wear(engine, 'Leather armour')
  wear(engine, 'Shield')
  assert.equal(ac(engine), 6)

  engine.changeSetting('ose', 'ascending_ac', 'on')

  assert.equal(ac(engine), 13)
})

test('the field spec of the AC of an armour says how the ascending AC rule shows it', (t) => {
  const armour = fighter(t).fieldSpecs().item_kinds.find((k) => k.key === 'armour')!

  assert.deepEqual(armour.fields.find((f) => f.key === 'ac')!.mirrored, { section: 'ose', key: 'ascending_ac', label: 'Ascending AC', sum: 19 })
})

test('a change of the AC rule reaches the open character sheet', async (t) => {
  const client = await (await serveApp(t, fighter(t))).connect()
  await client.receive()
  client.send({ type: 'set_setting', section: 'ose', key: 'ascending_ac', value: 'on' })

  const message = await client.receive()
  assert.ok(message.type === 'settings')
  assert.equal(message.state.party.members[0]!.ac, 10)
})

// Party 2, monsters 5: the monsters act first. The goblin has THAC0 19, so it hits AC 9 from 10 and AC 5 from 14.
for (const [thrown, outcome] of [[13, 'miss'], [14, 'hit']] as const) {
  test(`a goblin that rolls ${thrown} against worn chainmail is a ${outcome}`, (t) => {
    const engine = fighter(t, [2, 5, thrown, 1], { changes: { combat: goblinFight('level-1') } })
    wear(engine, 'Chainmail')
    engine.act({ type: 'procedure', name: 'ose.initiative' }, REFEREE)

    const events = engine.act({
      type: 'ose.monster_action', monster: 'm1', kind: 'attack', action: 'stabs', target: 'c1', reason: 'It is cornered.',
    }, REFEREE)

    const card = events.find((e) => e.procedure === 'ose.monster_attack')!
    assert.equal(card.outcome, outcome)
    assert.equal((card.target as { value: number }).value, 14)
  })
}
