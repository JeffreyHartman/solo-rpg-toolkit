/**
 * Tests for item kinds (ADR 0011, ADR 0018): `Registry.setItemKinds`, the kind and data of an item that the player,
 * the Referee or a `gear_found` event adds, and the player's edits of the kind and the data on the character sheet.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { IllegalActionError, PluginError } from '../src/errors.ts'
import { gearFound } from '../src/gear.ts'
import { pyDict, type PyValue } from '../src/python.ts'
import { PLAYER, REFEREE, Registry, type Plugin, type PluginFactory } from '../src/registry.ts'
import { makeCampaign, reopen, tempFolder, testPlugin } from './fixtures.ts'

const KINDS = pyDict([
  ['gear', { label: 'Gear' }],
  ['weapon', {
    label: 'Weapon',
    fields: pyDict([
      ['damage', { type: 'string', label: 'Damage', dice: true }],
      ['equipped', { type: 'boolean', label: 'Equipped', one_per_carrier: true }],
      ['hands', { type: 'integer', label: 'Hands', default: 1 }],
    ]),
  }],
])

function kindRuleset(): Plugin {
  return testPlugin('kinds', 'ruleset', (registry, self) => {
    registry.addMemberFields(self, pyDict([['name', { type: 'string', label: 'Name', edit: 'free' }]]))
    registry.setItemKinds(self, KINDS, 'gear')
  })
}

/** A module whose `find` command returns a `gear_found` event of the items it gets. */
function finder(): Plugin {
  return testPlugin('finder', 'module', (registry) => {
    registry.addCommand('finder.find', (_state, command) => [gearFound(null, command.items as Record<string, PyValue>[])], [PLAYER])
  })
}

const FACTORIES: Record<string, PluginFactory> = { kinds: kindRuleset, finder }

function kindEngine(t: TestContext): Engine {
  const root = makeCampaign(join(tempFolder(t), 'kinds'), { plugins: ['kinds', 'finder'], party: [{ name: 'Wren' }] })
  return reopen(root, undefined, FACTORIES)
}

function records(engine: Engine) {
  return engine.state().items!.map(({ name, kind, data }) => ({ name, kind, data }))
}

function addSword(engine: Engine): string {
  engine.act({ type: 'set_field', who: 'c1', field: 'items', op: 'add', value: { name: 'Sword' } })
  return engine.state().items!.at(-1)!.id
}

const refused = (kind: new (...args: never[]) => Error, text: string) => (e: unknown) => e instanceof kind && e.message.includes(text)

test('an item that the player or the Referee adds gets the default kind of the ruleset and its data', (t) => {
  const engine = kindEngine(t)
  addSword(engine)
  engine.act({ type: 'edit', who: 'party', change: 'add_item', value: 'Rope', reason: 'found' }, REFEREE)

  assert.deepEqual(records(engine), [{ name: 'Sword', kind: 'gear', data: {} }, { name: 'Rope', kind: 'gear', data: {} }])
})

test('an item of a ruleset that declares no kinds has the engine kind item', (t) => {
  const root = makeCampaign(join(tempFolder(t), 'none'), { plugins: ['finder'], party: [{ name: 'Wren' }] })
  const engine = reopen(root, undefined, FACTORIES)
  engine.act({ type: 'finder.find', items: [{ name: 'Rope', quantity: 1 }] })

  assert.deepEqual(records(engine), [{ name: 'Rope', kind: 'item', data: {} }])
  assert.deepEqual(engine.fieldSpecs().item_kinds, [{ key: 'item', label: 'Item', fields: [] }])
})

test('a found item carries a kind and data, and the fields it leaves out get their empty value', (t) => {
  const engine = kindEngine(t)
  engine.act({ type: 'finder.find', items: [{ name: 'Sword', quantity: 1, kind: 'weapon', data: { damage: '1d8' } }, { name: 'Rope' }] })

  assert.deepEqual(records(engine), [
    { name: 'Sword', kind: 'weapon', data: { damage: '1d8', equipped: false, hands: 1 } },
    { name: 'Rope', kind: 'gear', data: {} },
  ])
})

test('a found item whose data does not match its kind fails the command and changes nothing', (t) => {
  const engine = kindEngine(t)
  const find = (item: Record<string, unknown>) => () => engine.act({ type: 'finder.find', items: [{ name: 'Sword', ...item }] })

  assert.throws(find({ kind: 'weapon', data: { damage: 8 } }), refused(PluginError, 'gear_found: Damage is text, got 8'))
  assert.throws(find({ kind: 'weapon', data: { edge: 'keen' } }), refused(PluginError, "the item kind 'weapon' has no field 'edge'"))
  assert.throws(find({ kind: 'wand' }), refused(PluginError, "no item kind 'wand'; the kinds are gear, weapon"))
  assert.throws(find({ data: { damage: '1d8' } }), refused(PluginError, "the item kind 'gear' has no field 'damage'"))
  assert.deepEqual(engine.state().items, [])
})

test('the player changes the kind of an item, which gives it the empty data of the new kind', (t) => {
  const engine = kindEngine(t)
  const id = addSword(engine)
  const [card] = engine.act({ type: 'set_field', who: 'c1', field: 'items', row: id, cell: 'kind', value: 'weapon' })

  assert.deepEqual(records(engine), [{ name: 'Sword', kind: 'weapon', data: { damage: '', equipped: false, hands: 1 } }])
  assert.equal(card!.text, 'Player edit. Wren: Items Sword Kind Gear → Weapon')
  assert.throws(
    () => engine.act({ type: 'set_field', who: 'c1', field: 'items', row: id, cell: 'kind', value: 'wand' }),
    refused(IllegalActionError, "no item kind 'wand'"),
  )
})

test('the player changes one field of the data of an item, checked against its kind', (t) => {
  const engine = kindEngine(t)
  const id = addSword(engine)
  const set = (cell: string, value: unknown) => engine.act({ type: 'set_field', who: 'c1', field: 'items', row: id, cell, value })
  set('kind', 'weapon')
  const [card] = set('damage', '1d8')
  set('equipped', true)

  assert.deepEqual(records(engine)[0]!.data, { damage: '1d8', equipped: true, hands: 1 })
  assert.equal(card!.text, 'Player edit. Wren: Items Sword Damage not set → 1d8')
  assert.equal(card!.cell, 'damage')
  assert.throws(() => set('equipped', 'yes'), refused(IllegalActionError, 'Equipped is yes or no'))
  assert.throws(() => set('edge', 'keen'), refused(IllegalActionError, "Items has no sub-field 'edge'"))
})

test('a dice field takes dice notation or nothing, and an item with other text is refused', (t) => {
  const engine = kindEngine(t)
  const id = addSword(engine)
  const set = (cell: string, value: unknown) => engine.act({ type: 'set_field', who: 'c1', field: 'items', row: id, cell, value })
  set('kind', 'weapon')
  const before = engine.state()

  assert.throws(() => set('damage', '1-8'), refused(IllegalActionError, "Damage is dice notation such as 1d8, got '1-8'"))
  assert.deepEqual(engine.state(), before)
  set('damage', '2d6+1')
  set('damage', '')
  const found = [{ name: 'Axe', quantity: 1, kind: 'weapon', data: { damage: 'big' } }]
  assert.throws(() => engine.act({ type: 'finder.find', items: found }), refused(PluginError, "Damage is dice notation such as 1d8, got 'big'"))
})

/** Add a weapon named `name` to `who` and equip it, and return its id. */
function equip(engine: Engine, name: string, who = 'c1'): string {
  engine.act({ type: 'set_field', who, field: 'items', op: 'add', value: { name } })
  const row = engine.state().items!.at(-1)!.id
  engine.act({ type: 'set_field', who, field: 'items', row, cell: 'kind', value: 'weapon' })
  engine.act({ type: 'set_field', who, field: 'items', row, cell: 'equipped', value: true })
  return row
}

const equipped = (engine: Engine) => engine.state().items!.map((i) => [i.name, i.carrier, i.data.equipped])

test('a member has one equipped weapon: equipping a second one unequips the first', (t) => {
  const engine = kindEngine(t)
  const sword = equip(engine, 'Sword')
  engine.act({ type: 'set_field', who: 'c1', field: 'items', op: 'add', value: { name: 'Mace' } })
  const mace = engine.state().items!.at(-1)!.id
  engine.act({ type: 'set_field', who: 'c1', field: 'items', row: mace, cell: 'kind', value: 'weapon' })

  const [card] = engine.act({ type: 'set_field', who: 'c1', field: 'items', row: mace, cell: 'equipped', value: true })

  assert.deepEqual(equipped(engine), [['Sword', 'c1', false], ['Mace', 'c1', true]])
  assert.equal(card!.text, 'Player edit. Wren: Items Mace Equipped no → yes. Sword Equipped yes → no')
  assert.equal(engine.state().items!.find((i) => i.id === sword)!.data.equipped, false)
})

test('a given weapon arrives unequipped beside the equipped weapon of the receiver', (t) => {
  const root = makeCampaign(join(tempFolder(t), 'kinds'), { plugins: ['kinds', 'finder'], party: [{ name: 'Wren' }, { name: 'Brena' }] })
  const engine = reopen(root, undefined, FACTORIES)
  equip(engine, 'Dagger', 'c2')
  const sword = equip(engine, 'Sword')

  engine.act({ type: 'give', item: sword, to: 'c2' })

  assert.deepEqual(equipped(engine), [['Dagger', 'c2', true], ['Sword', 'c2', false]])
})

test('the field specs carry the item kinds for the character sheet', (t) => {
  const kinds = kindEngine(t).fieldSpecs().item_kinds
  assert.deepEqual(kinds.map((k) => [k.key, k.label, k.fields.map((f) => [f.key, f.type, f.edit])]), [
    ['gear', 'Gear', []],
    ['weapon', 'Weapon', [['damage', 'string', 'correction'], ['equipped', 'boolean', 'correction'], ['hands', 'integer', 'correction']]],
  ])
})

test('the registry refuses bad item kinds', () => {
  const ruleset = testPlugin('rules', 'ruleset')
  const declare = (kinds: Record<string, unknown>, fallback = 'gear') => () =>
    new Registry().setItemKinds(ruleset, pyDict(Object.entries(kinds)) as never, fallback)

  assert.throws(declare({ gear: { label: 'Gear' } }, 'loot'), refused(PluginError, "the default item kind 'loot' is not one of gear"))
  assert.throws(declare({}), refused(PluginError, 'at least one kind'))
  assert.throws(declare({ gear: {} }), refused(PluginError, "item kind 'gear' needs a label"))
  assert.throws(declare({ gear: { label: 'Gear', fields: { name: { type: 'string', label: 'Name' } } } }), refused(PluginError, "'name' is a key of the item record"))
  assert.throws(declare({ gear: { label: 'Gear', fields: { worn: { type: 'group', label: 'Worn' } } } }), refused(PluginError, "sub-field 'worn': type 'group'"))
  assert.throws(declare({ gear: { label: 'Gear', fields: { worn: { type: 'boolean', label: 'Worn', dice: true } } } }), refused(PluginError, "'worn': dice is for a string field"))
  assert.throws(declare({ gear: { label: 'Gear', fields: { uses: { type: 'integer', label: 'Uses', one_per_carrier: true } } } }), refused(PluginError, "'uses': one_per_carrier is for a boolean field"))
  const registry = new Registry()
  registry.setItemKinds(ruleset, pyDict([['gear', { label: 'Gear' }]]), 'gear')
  assert.throws(() => registry.setItemKinds(ruleset, pyDict([['gear', { label: 'Gear' }]]), 'gear'), refused(PluginError, 'already declared'))
})
