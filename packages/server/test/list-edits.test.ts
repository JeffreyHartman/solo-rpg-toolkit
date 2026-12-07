/**
 * Tests for `set_field` on a `list` field: the player adds a row, removes a row, or changes a cell (ADR 0009). Ported
 * from `tests/test_harness_list_edits.py`.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { IllegalActionError } from '../src/errors.ts'
import { REFEREE } from '../src/registry.ts'
import type { Member } from '../src/state.ts'
import { characterNote } from '../src/vault.ts'
import { bareEngine, oseEngine, one } from './fixtures.ts'

const ROPE = { name: 'Rope', count: 1, wear: { value: 0, max: 3 } }
const WREN: Member = { name: 'Wren', grit: { value: 3, max: 3 }, pack: [{ ...ROPE }] }

function fakeEngine(t: TestContext, member: Member = WREN): Engine {
  return bareEngine(t, { plugins: ['fake'], party: [member] })
}

function pack(engine: Engine): unknown[] {
  return engine.state().party.members[0]!.pack as unknown[]
}

test('the player adds a row and gets a player edit card', (t) => {
  const engine = fakeEngine(t)

  const [card, ...rest] = engine.act({ type: 'set_field', who: 'Wren', field: 'pack', op: 'add', value: { name: 'Lantern', count: 2 } })

  assert.equal(rest.length, 0)
  assert.deepEqual(pack(engine), [ROPE, { name: 'Lantern', count: 2, wear: { value: 0, max: 0 } }])
  assert.equal((card!.cite as { rule: string }).rule, 'toolkit.set_field')
  assert.ok(!('reason' in card!))
  assert.deepEqual([card!.op, card!.row, card!.old], ['add', 'Lantern', null])
  assert.equal(card!.text, 'Player edit. Wren: Pack + Lantern (Count 2, Wear 0/0)')
})

test('the player removes a row and gets a player edit card', (t) => {
  const engine = fakeEngine(t)

  const card = one(engine.act({ type: 'set_field', who: 'Wren', field: 'pack', op: 'remove', row: 'Rope' }))

  assert.deepEqual(pack(engine), [])
  assert.deepEqual([card.old, card.new], [ROPE, null])
  assert.equal(card.text, 'Player edit. Wren: Pack − Rope (Count 1, Wear 0/3)')
})

test('the player changes a cell and gets a player edit card', (t) => {
  const engine = fakeEngine(t)

  const card = one(engine.act({ type: 'set_field', who: 'Wren', field: 'pack', row: 'Rope', cell: 'count', value: 4 }))

  assert.equal((pack(engine)[0] as typeof ROPE).count, 4)
  assert.deepEqual([card.row, card.cell, card.old, card.new], ['Rope', 'count', 1, 4])
  assert.equal(card.text, 'Player edit. Wren: Pack Rope Count 1 → 4')
})

test('the player changes the value of a track cell', (t) => {
  const engine = fakeEngine(t)

  const card = one(engine.act({ type: 'set_field', who: 'Wren', field: 'pack', row: 'Rope', cell: 'wear', part: 'value', value: 2 }))

  assert.deepEqual((pack(engine)[0] as typeof ROPE).wear, { value: 2, max: 3 })
  assert.equal(card.text, 'Player edit. Wren: Pack Rope Wear 0/3 → 2/3')
})

const BAD_ROW_EDITS: [string, Record<string, unknown>, string][] = [
  ['second row with the same key', { op: 'add', value: { name: 'Rope' } }, 'already'],
  ['unknown sub-field', { op: 'add', value: { name: 'Lantern', colour: 'red' } }, 'colour'],
  ['empty key', { op: 'add', value: { name: ' ' } }, 'needs'],
  ['no key', { op: 'add', value: { count: 1 } }, 'needs'],
  ['bad cell type', { op: 'add', value: { name: 'Lantern', count: 'many' } }, 'whole number'],
  ['remove a missing row', { op: 'remove', row: 'Lantern' }, 'no row'],
  ['change an unknown sub-field', { row: 'Rope', cell: 'colour', value: 1 }, 'colour'],
  ['unknown op', { op: 'swap', row: 'Rope' }, 'swap'],
]

for (const [id, command, problem] of BAD_ROW_EDITS) {
  test(`the engine refuses a bad row edit and changes nothing [${id}]`, (t) => {
    const engine = fakeEngine(t)

    assert.throws(
      () => engine.act({ type: 'set_field', who: 'Wren', field: 'pack', ...command }),
      (e) => e instanceof IllegalActionError && e.message.includes(problem),
    )

    assert.deepEqual(pack(engine), [ROPE])
  })
}

test('a player track cell above its maximum raises the maximum', (t) => {
  const engine = fakeEngine(t)

  engine.act({ type: 'set_field', who: 'Wren', field: 'pack', row: 'Rope', cell: 'wear', part: 'value', value: 9 })

  assert.deepEqual((pack(engine)[0] as typeof ROPE).wear, { value: 9, max: 9 })
})

test('the engine refuses a referee track cell above its maximum', (t) => {
  const engine = fakeEngine(t)
  const command = { type: 'set_field', who: 'Wren', field: 'pack', row: 'Rope', cell: 'wear', part: 'value', value: 9 }

  assert.throws(() => engine.act(command, REFEREE), (e) => e instanceof IllegalActionError && e.message.includes('at most'))

  assert.deepEqual(pack(engine), [ROPE])
})

test('the engine refuses a new key that another row holds', (t) => {
  const engine = fakeEngine(t, { ...WREN, pack: [{ ...ROPE }, { ...ROPE, name: 'Torch' }] })

  assert.throws(
    () => engine.act({ type: 'set_field', who: 'Wren', field: 'pack', row: 'Torch', cell: 'name', value: 'Rope' }),
    (e) => e instanceof IllegalActionError && e.message.includes('already'),
  )
})

const BRANNOC: Member = { name: 'Brannoc', class: 'Fighter', level: 1, hp: { value: 6, max: 6 } }

test('the mechanical block prints a list on one line', (t) => {
  const engine = fakeEngine(t)

  engine.act({ type: 'set_field', who: 'Wren', field: 'pack', op: 'add', value: { name: 'Lantern' } })

  const note = readFileSync(characterNote(engine.paths, 'Wren'), 'utf8')
  assert.ok(note.includes('> - Pack: Rope (Count 1, Wear 0/3); Lantern (Count 0, Wear 0/0)\n'), note)
})

test('the referee edit and the player change the same ose item list', (t) => {
  const engine = oseEngine(t, [], { party: [{ ...BRANNOC }] })

  engine.act({ type: 'edit', who: 'Brannoc', change: 'add_item', value: 'rope', reason: 'found' }, REFEREE)
  const [card, ...others] = engine.act({ type: 'set_field', who: 'Brannoc', field: 'items', row: 'rope', cell: 'quantity', value: 3 })
  engine.act({ type: 'edit', who: 'Brannoc', change: 'remove_item', value: 'rope', reason: 'used' }, REFEREE)

  assert.deepEqual(others, [])
  assert.equal((card!.cite as { rule: string }).rule, 'toolkit.set_field')
  assert.deepEqual(engine.state().party.members[0]!.items, [{ name: 'rope', quantity: 2 }])
  const note = readFileSync(characterNote(engine.paths, 'Brannoc'), 'utf8')
  assert.ok(note.includes('> - Items: rope (Quantity 2)\n'), note)
})

test('a new ose item row without a quantity gets quantity one', (t) => {
  const engine = oseEngine(t, [], { party: [{ ...BRANNOC }] })

  engine.act({ type: 'set_field', who: 'Brannoc', field: 'items', op: 'add', value: { name: 'Rope' } })

  assert.deepEqual(engine.state().party.members[0]!.items, [{ name: 'Rope', quantity: 1 }])
})
