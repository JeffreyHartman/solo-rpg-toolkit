/**
 * Tests for the party gear and the party coins: the `gear_found` event, party edits on the party sheet and by the
 * Referee (ADR 0009). Ported from `tests/test_harness_party_gear.py`.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { IllegalActionError, PluginError } from '../src/errors.ts'
import { gearFound } from '../src/gear.ts'
import { KeyError, pyDict, type PyValue } from '../src/python.ts'
import { REFEREE, Registry, type Plugin, type PluginFactory } from '../src/registry.ts'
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
    ])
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

test('a new party has no gear and zero of each coin of the ruleset', (t) => {
  const engine = gearEngine(t)
  assert.deepEqual(party(engine).gear, [])
  assert.deepEqual(party(engine).coins, { gp: 0, sp: 0 })
})

test('a plugin adds found treasure with gear found and the engine applies it', (t) => {
  const engine = gearEngine(t)
  engine.act({ type: 'finder.find', coins: { gp: 12 }, items: [{ name: 'Agate', quantity: 2 }] })
  const events = engine.act({
    type: 'finder.find', coins: { gp: 3, sp: 5 }, items: [{ name: 'Agate', quantity: 1 }, { name: 'Rope', quantity: 1 }],
  })

  assert.deepEqual(party(engine).coins, { gp: 15, sp: 5 })
  assert.deepEqual(party(engine).gear, [{ name: 'Agate', quantity: 3 }, { name: 'Rope', quantity: 1 }])
  assert.equal(events[0]!.type, 'gear_found')
  assert.equal(events[0]!.text, 'Found: 3 gp, 5 sp, Agate x1, Rope x1.')
})

test('the party sheet lists the gear and the ruleset coins as correction fields', (t) => {
  const specs = gearEngine(t).fieldSpecs().party as unknown as Record<string, PyValue>[]
  assert.deepEqual(specs.map((s) => [s.key, s.type, s.edit]), [['gear', 'list', 'correction'], ['coins', 'group', 'correction']])
  assert.deepEqual((specs[1]!.parts as { key: string }[]).map((p) => p.key), ['gp', 'sp'])
  assert.equal(specs[0]!.row_key, 'name')
})

test('the player edits a coin on the party sheet with a player edit card', (t) => {
  const engine = gearEngine(t)
  const events = engine.act({ type: 'set_field', who: 'party', field: 'coins', part: 'gp', value: 40 })

  assert.deepEqual(party(engine).coins, { gp: 40, sp: 0 })
  assert.deepEqual(events.map((e) => [e.type, e.outcome_label]), [['mechanics', 'Player edit']])
  assert.equal(events[0]!.text, 'Player edit. Party: Coins Gold 0 → 40')
})

test('the player adds changes and removes a gear row with a card each', (t) => {
  const engine = gearEngine(t)
  const added = engine.act({ type: 'set_field', who: 'party', field: 'gear', op: 'add', value: { name: 'Rope', quantity: 1 } })
  const changed = engine.act({ type: 'set_field', who: 'party', field: 'gear', row: 'Rope', cell: 'quantity', value: 2 })
  assert.deepEqual(party(engine).gear, [{ name: 'Rope', quantity: 2 }])
  const removed = engine.act({ type: 'set_field', who: 'party', field: 'gear', op: 'remove', row: 'Rope' })

  assert.deepEqual(party(engine).gear, [])
  assert.deepEqual([added, changed, removed].map((e) => e[0]!.outcome_label), ['Player edit', 'Player edit', 'Player edit'])
  assert.equal(changed[0]!.text, 'Player edit. Party: Party gear Rope Quantity 1 → 2')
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

function refereeEdit(engine: Engine, change: string, value: string) {
  return engine.act({ type: 'edit', who: 'party', change, value, reason: 'Found in the crypt.' }, REFEREE)
}

test('the referee edit adds an item to the party gear with its card', (t) => {
  const engine = gearEngine(t)
  const events = refereeEdit(engine, 'add_item', 'silver chalice')

  assert.deepEqual(party(engine).gear, [{ name: 'silver chalice', quantity: 1 }])
  assert.equal(events[0]!.outcome_label, 'Referee edit')
  assert.equal(events[0]!.text, 'The party gains silver chalice. Reason: Found in the crypt.')
  assert.deepEqual([events[1]!.type, events[1]!.side], ['item_added', 'party'])
})

test('the referee edit removes an item from the party gear', (t) => {
  const engine = gearEngine(t)
  refereeEdit(engine, 'add_item', 'rope')
  refereeEdit(engine, 'remove_item', 'rope')
  assert.deepEqual(party(engine).gear, [])
  assert.throws(() => refereeEdit(engine, 'remove_item', 'rope'), refused(IllegalActionError, 'no rope'))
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

test('the state note shows the party gear and coins', (t) => {
  const engine = gearEngine(t)
  engine.act({ type: 'finder.find', coins: { gp: 12 }, items: [{ name: 'Agate', quantity: 2 }, { name: 'Rope', quantity: 1 }] })

  const note = readFileSync(engine.paths.stateNote, 'utf8')
  assert.ok(note.includes('## Party gear\n\nCoins: 12 gp, 0 sp\n- Agate x2\n- Rope x1\n'), note)
})

test('only the ruleset names the coins', () => {
  assert.throws(() => new Registry().setCoins(finderGenerator(), pyDict([['gp', 'Gold']])), refused(PluginError, 'only the ruleset'))
})

test('a ruleset party field cannot take the key of the engine gear', (t) => {
  const squatter = () => testPlugin('squat', 'ruleset', (registry, self) => {
    registry.addPartyFields(self, pyDict([['gear', { type: 'text', label: 'Gear', edit: 'free' }]]))
  })
  const root = makeCampaign(join(tempFolder(t), 's'), { plugins: ['squat'], party: [] })

  assert.throws(() => reopen(root, undefined, { squat: squatter }), refused(PluginError, "engine owns the party field 'gear'"))
})

test('an item with no name raises a KeyError, as Python indexes the name', () => {
  assert.throws(() => gearFound(null, [{ quantity: 1 }]), new KeyError('name'))
})
