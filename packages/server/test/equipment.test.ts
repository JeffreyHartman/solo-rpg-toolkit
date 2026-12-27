/**
 * Tests for the OSE equipment list: the committed file, and the kind and data that an item with a listed name gets when
 * the player, the Referee or found gear adds it.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { EquipmentRow } from '../../../plugins/ose/server/equipment.ts'
import type { Engine } from '../src/engine.ts'
import { gearFound } from '../src/gear.ts'
import type { PyValue } from '../src/python.ts'
import { PLAYER, REFEREE, type Plugin } from '../src/registry.ts'
import { makeCampaign, NO_WANDERING_PLUGINS, OSE_DATA_DIR, oseEngine, reopen, tempFolder, testPlugin } from './fixtures.ts'

/** A module whose `finder.find` command finds the gear `items`. */
const finder = (): Plugin => testPlugin('finder', 'module', (registry) => {
  registry.addCommand('finder.find', (_state, command) => [gearFound(null, command.items as Record<string, PyValue>[])], [PLAYER])
})

function find(t: TestContext, ...items: Record<string, PyValue>[]): Engine {
  const root = makeCampaign(join(tempFolder(t), 'finds'), { plugins: ['ose', 'finder'] })
  const engine = reopen(root, undefined, { ...NO_WANDERING_PLUGINS, finder })
  engine.act({ type: 'finder.find', items })
  return engine
}

const refereeAdds = (engine: Engine, value: string) =>
  engine.act({ type: 'edit', who: 'c1', change: 'add_item', value, reason: 'A gift.' }, REFEREE)

const added = (engine: Engine) => engine.state().items!.map(({ name, carrier, kind, data }) => ({ name, carrier, kind, data }))

const weapon = (damage: string) => ({ kind: 'weapon', data: { damage, equipped: false } })

test('an item that the Referee adds by the name of a listed weapon is that weapon, in any case and in the plural', (t) => {
  const engine = oseEngine(t)
  for (const name of ['Sword', 'swords', 'TORCH', 'Battle Axes', 'staves']) refereeAdds(engine, name)

  assert.deepEqual(added(engine), [
    { name: 'Sword', carrier: 'c1', ...weapon('1d8') },
    { name: 'swords', carrier: 'c1', ...weapon('1d8') },
    { name: 'TORCH', carrier: 'c1', kind: 'item', data: {} },
    { name: 'Battle Axes', carrier: 'c1', ...weapon('1d8') },
    { name: 'staves', carrier: 'c1', ...weapon('1d4') },
  ])
})

test('a weapon of two words is found by its one-word spelling', (t) => {
  const engine = oseEngine(t)
  for (const name of ['Battleaxe', 'longbow', 'Shortbow', 'Shortsword', 'Warhammer']) refereeAdds(engine, name)

  assert.deepEqual(added(engine).map(({ kind, data }) => ({ kind, data })), ['1d8', '1d6', '1d6', '1d6', '1d6'].map(weapon))
})

test('an item that the player adds on the sheet gets its kind from the list', (t) => {
  const engine = oseEngine(t)
  engine.act({ type: 'set_field', who: 'c1', field: 'items', op: 'add', value: { name: ' dagger ' } })

  assert.deepEqual(added(engine), [{ name: 'dagger', carrier: 'c1', ...weapon('1d4') }])
})

test('the American spelling of a name finds the armour of the book', (t) => {
  const engine = oseEngine(t)
  refereeAdds(engine, 'Leather armor')
  engine.act({ type: 'set_field', who: 'c1', field: 'items', op: 'add', value: { name: 'leather armor' } })

  const armour = { carrier: 'c1', kind: 'armour', data: { ac: 7, worn: false } }
  assert.deepEqual(added(engine), [{ name: 'Leather armor', ...armour }, { name: 'leather armor', ...armour }])
})

test('gear with the name of another game is the OSE gear that matches it, under its own name', (t) => {
  const engine = oseEngine(t)
  const matches: [string, string, Record<string, unknown>][] = [
    ['Longsword', 'weapon', { damage: '1d8' }], ['Greatsword', 'weapon', { damage: '1d10' }], ['Halberd', 'weapon', { damage: '1d10' }],
    ['Leather', 'armour', { ac: 7 }], ['Full plate', 'armour', { ac: 3 }], ['Light shield', 'shield', { bonus: 1 }], ['Heavy shield', 'shield', { bonus: 1 }],
  ]
  for (const [name] of matches) refereeAdds(engine, name)
  refereeAdds(engine, 'Breastplate')

  assert.deepEqual(
    added(engine).map(({ name, kind, data }) => [name, kind, data]),
    [...matches.map(([name, kind, data]) => [name, kind, { ...data, ...(kind === 'weapon' ? { equipped: false } : { worn: false }) }]), ['Breastplate', 'item', {}]],
  )
})

test('an item whose name only holds a listed name is a plain item', (t) => {
  const engine = oseEngine(t)
  for (const name of ['Swordfish', 'Sword of dawn', 'Agate']) refereeAdds(engine, name)

  assert.deepEqual(added(engine).map((i) => [i.kind, i.data]), [['item', {}], ['item', {}], ['item', {}]])
})

test('found gear with the name of a listed weapon is that weapon in the party gear', (t) => {
  const engine = find(t, { name: 'Dagger', quantity: 2 }, { name: 'Agate' })

  assert.deepEqual(added(engine), [
    { name: 'Dagger', carrier: 'party', ...weapon('1d4') },
    { name: 'Agate', carrier: 'party', kind: 'item', data: {} },
  ])
})

test('the data that the Referee gives a listed item goes over the data of the list, field by field', (t) => {
  const engine = oseEngine(t)
  const add = (value: string, data: unknown) =>
    engine.act({ type: 'edit', who: 'c1', change: 'add_item', value, data, reason: 'A gift.' }, REFEREE)

  add('Chainmail', { worn: true })
  add('Sword', { damage: '1d10' })

  assert.deepEqual(added(engine).map(({ kind, data }) => ({ kind, data })), [{ kind: 'armour', data: { ac: 5, worn: true } }, weapon('1d10')])
  assert.throws(() => add('Sword', 'sharp'), /the data of an item is a set of fields, got 'sharp'/)
})

test('an item that comes with a kind keeps its kind and its data', (t) => {
  const engine = find(
    t, { name: 'Sword', kind: 'weapon', data: { damage: '1d12' } }, { name: 'Sword', kind: 'weapon' }, { name: 'Sword', kind: 'item' },
  )

  assert.deepEqual(added(engine).map(({ kind, data }) => ({ kind, data })), [weapon('1d12'), weapon(''), { kind: 'item', data: {} }])
})

test('each row of the equipment list has a name, a kind, a price and a count, and the numbers of its kind', () => {
  const rows = JSON.parse(readFileSync(join(OSE_DATA_DIR, 'equipment.json'), 'utf8')) as EquipmentRow[]

  assert.ok(rows.length > 0)
  assert.equal(new Set(rows.map((r) => r.name.toLowerCase())).size, rows.length)
  for (const row of rows) {
    assert.ok(row.name.trim(), 'a row has no name')
    assert.ok(Number.isInteger(row.price) && row.price > 0, `${row.name}: price`)
    assert.ok(Number.isInteger(row.count) && row.count > 0, `${row.name}: count`)
    if (row.kind === 'weapon') assert.match(row.data?.damage as string, /^1d\d+$/, `${row.name}: damage`)
    else if (row.kind === 'armour') assert.ok(Number.isInteger(row.data?.ac), `${row.name}: ac`)
    else if (row.kind === 'shield') assert.ok(Number.isInteger(row.data?.bonus), `${row.name}: bonus`)
    else assert.deepEqual([row.kind, row.data], ['item', undefined], row.name)
  }
})
