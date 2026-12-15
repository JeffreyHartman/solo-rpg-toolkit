/**
 * Tests for the player's `give` command (ADR 0011): it moves an item, or part of one, to another member or the party.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { CampaignPaths, loadState, writeJson } from '../src/campaign.ts'
import type { Engine } from '../src/engine.ts'
import { ActorError, IllegalActionError } from '../src/errors.ts'
import { ENGINE_TOOLS } from '../src/referee/tools.ts'
import { WAKE } from '../src/state.ts'
import { makeCampaign, reopen, tempFolder } from './fixtures.ts'

/** An engine on the `fake` ruleset with the members Aldric (c1) and Brena (c2). */
function giveEngine(t: TestContext): Engine {
  return reopen(makeCampaign(join(tempFolder(t), 'give'), { plugins: ['fake'], party: [{ name: 'Aldric' }, { name: 'Brena' }] }))
}

function items(engine: Engine) {
  return engine.state().items!.map(({ id, name, quantity, carrier }) => ({ id, name, quantity, carrier }))
}

function add(engine: Engine, who: string, name: string, quantity: number): void {
  engine.act({ type: 'set_field', who, field: 'items', op: 'add', value: { name, quantity } })
}

test('a give with no quantity moves the whole item to another member', (t) => {
  const engine = giveEngine(t)
  add(engine, 'c1', 'Rope', 1)

  const events = engine.act({ type: 'give', item: 'i1', to: 'c2' })

  assert.deepEqual(items(engine), [{ id: 'i1', name: 'Rope', quantity: 1, carrier: 'c2' }])
  assert.deepEqual(events, [{
    type: 'item_given', from: 'c1', to: 'c2', item: 'i1', name: 'Rope', quantity: 1, text: 'Aldric gave Rope to Brena.',
  }])
})

test('giving part of a stack leaves two records, the new one with the same kind and data', (t) => {
  let engine = giveEngine(t)
  add(engine, 'c1', 'Sword', 3)
  const paths = new CampaignPaths(engine.paths.root)
  const saved = loadState(paths)
  saved.items![0]!.kind = 'weapon'
  saved.items![0]!.data = { damage: '1d8' }
  writeJson(paths.state, saved)
  engine = reopen(engine.paths.root)

  const events = engine.act({ type: 'give', item: 'i1', quantity: 2, to: 'c2' })

  assert.deepEqual(items(engine), [
    { id: 'i1', name: 'Sword', quantity: 1, carrier: 'c1' },
    { id: 'i2', name: 'Sword', quantity: 2, carrier: 'c2' },
  ])
  const given = engine.state().items![1]!
  assert.deepEqual([given.kind, given.data], ['weapon', { damage: '1d8' }])
  assert.deepEqual(events.map((e) => [e.item, e.quantity, e.text]), [['i2', 2, 'Aldric gave Sword x2 to Brena.']])
})

test('a member gives to the party and the party gives to a member', (t) => {
  const engine = giveEngine(t)
  add(engine, 'c1', 'Rope', 1)
  add(engine, 'party', 'Agate', 3)

  const toParty = engine.act({ type: 'give', item: 'i1', to: 'party' })
  const fromParty = engine.act({ type: 'give', item: 'i2', quantity: 1, to: 'c2' })

  assert.deepEqual(items(engine), [
    { id: 'i1', name: 'Rope', quantity: 1, carrier: 'party' },
    { id: 'i2', name: 'Agate', quantity: 2, carrier: 'party' },
    { id: 'i3', name: 'Agate', quantity: 1, carrier: 'c2' },
  ])
  assert.deepEqual([toParty[0]!.text, fromParty[0]!.text], ['Aldric gave Rope to the party.', 'The party gave Agate to Brena.'])
})

test('a give is refused for a bad item, receiver or quantity, and changes nothing', (t) => {
  const engine = giveEngine(t)
  add(engine, 'c1', 'Torch', 6)
  const cases: [Record<string, unknown>, string][] = [
    [{ item: 'Torch', to: 'c2' }, "'Torch' is a name, not an id"],
    [{ item: 'i1', to: 'Brena' }, "'Brena' is a name, not an id"],
    [{ item: 'i1', to: 'c1' }, 'Aldric already carries Torch'],
    [{ item: 'i1', quantity: 0, to: 'c2' }, 'take a quantity of 1 or more, got 0'],
    [{ item: 'i1', quantity: 7, to: 'c2' }, 'Torch has a quantity of only 6'],
    [{ item: 'i1', quantity: '2', to: 'c2' }, "take a quantity of 1 or more, got '2'"],
  ]
  for (const [command, text] of cases) {
    assert.throws(() => engine.act({ type: 'give', ...command }), (e) => e instanceof IllegalActionError && e.message.includes(text), text)
  }
  assert.deepEqual(items(engine), [{ id: 'i1', name: 'Torch', quantity: 6, carrier: 'c1' }])
})

test('only the player can give', (t) => {
  const engine = giveEngine(t)
  add(engine, 'c1', 'Rope', 1)
  assert.throws(() => engine.act({ type: 'give', item: 'i1', to: 'c2' }, 'referee'), (e) => e instanceof ActorError)
})

test('a give holds no wake, and writes one digest line', (t) => {
  const engine = giveEngine(t)
  add(engine, 'c1', 'Torch', 6)
  engine.moveCursor()

  const events = engine.act({ type: 'give', item: 'i1', quantity: 2, to: 'c2' })

  assert.ok(!events.some((e) => e.type === WAKE))
  assert.deepEqual(engine.unseenDigest().referee!.split('\n').slice(1), ['- Aldric gave Torch x2 to Brena.'])
})

test('the referee has no give tool', () => {
  assert.ok(!ENGINE_TOOLS.some((tool) => tool.name === 'give'))
})
