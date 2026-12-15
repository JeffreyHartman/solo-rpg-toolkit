/**
 * Tests for item records and the party coins (ADR 0011): the `gear_found` event, item edits on the character sheet and
 * the party sheet, and the Referee's `add_item`, `remove_item` and `coins` edits.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { IllegalActionError, PluginError } from '../src/errors.ts'
import { gearFound } from '../src/gear.ts'
import { KeyError, pyDict, type PyValue } from '../src/python.ts'
import { PLAYER, REFEREE, Registry, type Plugin, type PluginFactory } from '../src/registry.ts'
import { makeCampaign, oseEngine, reopen, tempFolder, testPlugin } from './fixtures.ts'

function coinRuleset(): Plugin {
  return testPlugin('coins', 'ruleset', (registry, self) => {
    registry.addMemberFields(self, pyDict([['name', { type: 'string', label: 'Name', edit: 'free' }]]))
    registry.setCoins(self, pyDict([['gp', 'Gold'], ['sp', 'Silver']]))
  })
}

/** A module that knows nothing of the party gear: its `find` command only returns a `gear_found` event. */
function finderGenerator(): Plugin {
  return testPlugin('finder', 'module', (registry) => {
    registry.addCommand('finder.find', (_state, command) => [
      gearFound(command.coins as Record<string, PyValue>, command.items as Record<string, PyValue>[]),
    ], [PLAYER])
  })
}

const FACTORIES: Record<string, PluginFactory> = { coins: coinRuleset, finder: finderGenerator }

function gearEngine(t: TestContext, plugins = ['coins', 'finder'], factories = FACTORIES): Engine {
  const root = makeCampaign(join(tempFolder(t), 'gear'), { plugins, party: [{ name: 'Wren' }] })
  return reopen(root, undefined, factories)
}

function party(engine: Engine) {
  return engine.state().party
}

const refused = (kind: new (...args: never[]) => Error, text: string | RegExp) => (e: unknown) =>
  e instanceof kind && (typeof text === 'string' ? e.message.includes(text) : text.test(e.message))

function items(engine: Engine) {
  return engine.state().items!.map(({ id, name, quantity, carrier }) => ({ id, name, quantity, carrier }))
}

test('a new campaign has no items and the party zero of each coin of the ruleset', (t) => {
  const engine = gearEngine(t)
  assert.deepEqual(engine.state().items, [])
  assert.deepEqual(party(engine).coins, { gp: 0, sp: 0 })
})

test('found treasure puts each item on the party as a new record, and adds the coins', (t) => {
  const engine = gearEngine(t)
  engine.act({ type: 'finder.find', coins: { gp: 12 }, items: [{ name: 'Agate', quantity: 2 }] })
  const events = engine.act({
    type: 'finder.find', coins: { gp: 3, sp: 5 }, items: [{ name: 'Agate', quantity: 1 }, { name: 'Rope', quantity: 1 }],
  })

  assert.deepEqual(party(engine).coins, { gp: 15, sp: 5 })
  assert.deepEqual(items(engine), [
    { id: 'i1', name: 'Agate', quantity: 2, carrier: 'party' },
    { id: 'i2', name: 'Agate', quantity: 1, carrier: 'party' },
    { id: 'i3', name: 'Rope', quantity: 1, carrier: 'party' },
  ])
  assert.deepEqual(engine.state().items![0]!.kind, 'item')
  assert.deepEqual(engine.state().items![0]!.data, {})
  assert.equal(events[0]!.type, 'gear_found')
  assert.equal(events[0]!.text, 'Found: 3 gp, 5 sp, Agate x1, Rope x1.')
})

test('a found coin that the ruleset does not name becomes an item on the party', (t) => {
  const engine = gearEngine(t)
  engine.act({ type: 'finder.find', coins: { pp: 4 }, items: [] })
  assert.deepEqual(items(engine), [{ id: 'i1', name: 'pp', quantity: 4, carrier: 'party' }])
})

test('the party sheet lists the ruleset coins and then the items, and each character sheet ends with the items', (t) => {
  const specs = gearEngine(t).fieldSpecs()
  const party = specs.party as unknown as Record<string, PyValue>[]
  const member = specs.member as unknown as Record<string, PyValue>[]
  assert.deepEqual(party.map((s) => [s.key, s.type, s.edit]), [['coins', 'group', 'correction'], ['items', 'list', 'correction']])
  assert.deepEqual((party[0]!.parts as { key: string }[]).map((p) => p.key), ['gp', 'sp'])
  assert.deepEqual(member.map((s) => s.key), ['name', 'items'])
  assert.deepEqual(member[1], party[1])
  assert.equal(party[1]!.row_key, 'id')
  assert.deepEqual((party[1]!.fields as { key: string }[]).map((f) => f.key), ['name', 'quantity'])
})

test('the player edits a coin on the party sheet with a player edit card', (t) => {
  const engine = gearEngine(t)
  const events = engine.act({ type: 'set_field', who: 'party', field: 'coins', part: 'gp', value: 40 })

  assert.deepEqual(party(engine).coins, { gp: 40, sp: 0 })
  assert.deepEqual(events.map((e) => [e.type, e.outcome_label]), [['mechanics', 'Player edit']])
  assert.equal(events[0]!.text, 'Player edit. Party: Coins Gold 0 → 40')
})

test('the player adds, changes and removes an item on a sheet with a card each', (t) => {
  const engine = gearEngine(t)
  const added = engine.act({ type: 'set_field', who: 'c1', field: 'items', op: 'add', value: { name: 'Rope', quantity: 1 } })
  engine.act({ type: 'set_field', who: 'c1', field: 'items', op: 'add', value: { name: 'Rope' } })
  const changed = engine.act({ type: 'set_field', who: 'c1', field: 'items', row: 'i1', cell: 'quantity', value: 2 })
  const renamed = engine.act({ type: 'set_field', who: 'c1', field: 'items', row: 'i1', cell: 'name', value: 'Silk rope' })
  assert.deepEqual(items(engine), [
    { id: 'i1', name: 'Silk rope', quantity: 2, carrier: 'c1' },
    { id: 'i2', name: 'Rope', quantity: 1, carrier: 'c1' },
  ])
  const removed = engine.act({ type: 'set_field', who: 'c1', field: 'items', op: 'remove', row: 'i2' })

  assert.deepEqual(items(engine), [{ id: 'i1', name: 'Silk rope', quantity: 2, carrier: 'c1' }])
  assert.deepEqual([added, changed, renamed, removed].map((e) => [e.length, e[0]!.outcome_label]), Array(4).fill([1, 'Player edit']))
  assert.deepEqual([added, changed, renamed, removed].map((e) => e[0]!.text), [
    'Player edit. Wren: Items + Rope',
    'Player edit. Wren: Items Rope Quantity 1 → 2',
    'Player edit. Wren: Items Rope Item Rope → Silk rope',
    'Player edit. Wren: Items − Rope',
  ])
  assert.deepEqual([changed[0]!.row, changed[0]!.cell, changed[0]!.old, changed[0]!.new], ['i1', 'quantity', 1, 2])
})

test('a quantity of 0 removes the item', (t) => {
  const engine = gearEngine(t)
  engine.act({ type: 'finder.find', items: [{ name: 'Agate', quantity: 2 }] })
  engine.act({ type: 'set_field', who: 'party', field: 'items', row: 'i1', cell: 'quantity', value: 0 })
  assert.deepEqual(items(engine), [])
})

test('a sheet changes only the items of its own carrier', (t) => {
  const engine = gearEngine(t)
  engine.act({ type: 'finder.find', items: [{ name: 'Agate', quantity: 2 }] })
  assert.throws(
    () => engine.act({ type: 'set_field', who: 'c1', field: 'items', row: 'i1', cell: 'quantity', value: 1 }),
    refused(IllegalActionError, 'Wren does not carry Agate; the party does'),
  )
  assert.throws(
    () => engine.act({ type: 'set_field', who: 'party', field: 'items', op: 'add', value: { name: ' ' } }),
    refused(IllegalActionError, 'an item needs a name'),
  )
})

test('a member field is not a party field', (t) => {
  const engine = gearEngine(t)
  assert.throws(
    () => engine.act({ type: 'set_field', who: 'party', field: 'name', value: 'Crew' }),
    refused(IllegalActionError, "party has no field 'name'"),
  )
})

test('a member cannot take the name party', (t) => {
  const engine = gearEngine(t)
  assert.throws(() => engine.act({ type: 'set_field', who: 'c1', field: 'name', value: 'Party' }), refused(IllegalActionError, 'party'))
})

function refereeEdit(engine: Engine, change: string, value: string, who = 'party', quantity?: number) {
  return engine.act({ type: 'edit', who, change, value, reason: 'Found in the crypt.', ...(quantity === undefined ? {} : { quantity }) }, REFEREE)
}

test('the referee adds an item to the party or a member as a new record each time', (t) => {
  const engine = gearEngine(t)
  const events = refereeEdit(engine, 'add_item', 'silver chalice')
  refereeEdit(engine, 'add_item', 'silver chalice')
  const torches = refereeEdit(engine, 'add_item', 'torch', 'c1', 3)

  assert.deepEqual(items(engine), [
    { id: 'i1', name: 'silver chalice', quantity: 1, carrier: 'party' },
    { id: 'i2', name: 'silver chalice', quantity: 1, carrier: 'party' },
    { id: 'i3', name: 'torch', quantity: 3, carrier: 'c1' },
  ])
  assert.equal(events[0]!.outcome_label, 'Referee edit')
  assert.equal(events[0]!.text, 'The party gains silver chalice. Reason: Found in the crypt.')
  assert.deepEqual(
    [events[1]!.type, events[1]!.side, events[1]!.item, events[1]!.name, events[1]!.quantity],
    ['item_added', 'party', 'i1', 'silver chalice', 1],
  )
  assert.equal(torches[0]!.text, 'Wren gains torch x3. Reason: Found in the crypt.')
})

test('the referee removes part of an item by id, and all of it with no quantity', (t) => {
  const engine = gearEngine(t)
  refereeEdit(engine, 'add_item', 'torch', 'c1', 3)

  const part = refereeEdit(engine, 'remove_item', 'i1', 'c1', 2)
  assert.deepEqual(items(engine), [{ id: 'i1', name: 'torch', quantity: 1, carrier: 'c1' }])
  const rest = refereeEdit(engine, 'remove_item', 'i1', 'c1')

  assert.deepEqual(items(engine), [])
  assert.equal(part[0]!.text, 'Wren loses torch x2. Reason: Found in the crypt.')
  assert.deepEqual([rest[1]!.type, rest[1]!.item, rest[1]!.name, rest[1]!.quantity], ['item_removed', 'i1', 'torch', 1])
})

test('the referee removes only an item that who carries, named by its id', (t) => {
  const engine = gearEngine(t)
  refereeEdit(engine, 'add_item', 'rope')

  assert.throws(() => refereeEdit(engine, 'remove_item', 'i1', 'c1'), refused(IllegalActionError, 'Wren does not carry rope; the party does'))
  assert.throws(() => refereeEdit(engine, 'remove_item', 'rope'), refused(IllegalActionError, "'rope' is a name, not an id; name an item by id: i1 (rope, the party)"))
  assert.throws(() => refereeEdit(engine, 'remove_item', 'i1', 'party', 2), refused(IllegalActionError, 'quantity of only 1'))
  assert.throws(() => refereeEdit(engine, 'add_item', 'rope', 'party', 0), refused(IllegalActionError, 'quantity of 1 or more'))
  assert.equal(items(engine).length, 1)
})

test('the referee edit changes the party coins', (t) => {
  const engine = gearEngine(t)
  refereeEdit(engine, 'coins', '+30 gp')
  const events = refereeEdit(engine, 'coins', '-5 gp')

  assert.deepEqual(party(engine).coins, { gp: 25, sp: 0 })
  assert.equal(events[0]!.text, 'The party loses 5 gp. Reason: Found in the crypt.')
  assert.throws(() => refereeEdit(engine, 'coins', '-26 gp'), refused(IllegalActionError, 'only 25 gp'))
  assert.throws(() => refereeEdit(engine, 'coins', '+1 zz'), refused(IllegalActionError, "no coin 'zz'"))
})

test('the party takes no hp condition or light edit', (t) => {
  const engine = gearEngine(t)
  for (const [change, value] of [['hp', '-1'], ['condition', 'tired']] as const) {
    assert.throws(() => refereeEdit(engine, change, value), refused(IllegalActionError, new RegExp(`the party takes only .*, not ${change}`)))
  }
  const lit = oseEngine(t, [], {}, 'lit')
  assert.throws(() => refereeEdit(lit, 'light', 'torch'), refused(IllegalActionError, /the party takes only .*, not light/))
})

test('coins is an edit only for the party', (t) => {
  const engine = gearEngine(t)
  assert.throws(
    () => engine.act({ type: 'edit', who: 'c1', change: 'coins', value: '+1 gp', reason: 'x' }, REFEREE),
    refused(IllegalActionError, 'party'),
  )
})

test('the state note shows the party gear and coins, and each character note the items of its member', (t) => {
  const engine = gearEngine(t)
  engine.act({ type: 'finder.find', coins: { gp: 12 }, items: [{ name: 'Agate', quantity: 2 }, { name: 'Rope', quantity: 1 }] })
  engine.act({ type: 'edit', who: 'c1', change: 'add_item', value: 'Torch', quantity: 6, reason: 'Bought.' }, REFEREE)

  const note = readFileSync(engine.paths.stateNote, 'utf8')
  assert.ok(note.includes('## Party gear\n\nCoins: 12 gp, 0 sp\n- Agate x2\n- Rope\n'), note)
  const character = readFileSync(join(engine.paths.vault, 'Characters', 'Wren.md'), 'utf8')
  assert.ok(character.includes('> - Items: Torch x6\n'), character)
})

test('only the ruleset names the coins', () => {
  assert.throws(() => new Registry().setCoins(finderGenerator(), pyDict([['gp', 'Gold']])), refused(PluginError, 'only the ruleset'))
})

test('a ruleset member field or party field cannot take the key of the engine items', (t) => {
  const field = pyDict([['items', { type: 'text', label: 'Items', edit: 'free' }]])
  const onMembers = () => testPlugin('squat', 'ruleset', (registry, self) => registry.addMemberFields(self, field))
  const onParty = () => testPlugin('squat', 'ruleset', (registry, self) => registry.addPartyFields(self, field))
  const root = makeCampaign(join(tempFolder(t), 's'), { plugins: ['squat'], party: [] })

  assert.throws(() => reopen(root, undefined, { squat: onMembers }), refused(PluginError, "engine owns the member field 'items'"))
  assert.throws(() => reopen(root, undefined, { squat: onParty }), refused(PluginError, "engine owns the party field 'items'"))
})

test('an item with no name raises a KeyError, as Python indexes the name', () => {
  assert.throws(() => gearFound(null, [{ quantity: 1 }]), new KeyError('name'))
})
