/** Tests for multi-die tables and modifiers. */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { ScriptedDice } from '../src/rng.ts'
import { TableDataError, rollTable } from '../src/tables.ts'
import { tempFolder, writeTable as saveTable } from './fixtures.ts'

const REACTION = {
  name: 'ose/reaction',
  display_name: 'Monster Reaction',
  description: 'OSE 2d6 monster reaction roll.',
  dice: '2d6',
  ranges: [
    { min: -10, max: 2, result: 'Hostile, attacks' },
    { min: 3, max: 5, result: 'Unfriendly, may attack' },
    { min: 6, max: 8, result: 'Neutral, uncertain' },
    { min: 9, max: 11, result: 'Indifferent, uninterested' },
    { min: 12, max: 30, result: 'Friendly, helpful' },
  ],
}

function writeTable(t: TestContext, name: string, payload: unknown): string {
  const root = tempFolder(t)
  saveTable(root, name, payload)
  return root
}

test('a table with two dice rolls each die on its own', (t) => {
  const data = writeTable(t, 'ose/reaction', REACTION)
  const payload = rollTable('ose/reaction', data, new ScriptedDice([1, 1]))
  assert.deepEqual(payload.rolls, [1, 1])
  assert.equal(payload.roll, 2)
  assert.equal(payload.result, 'Hostile, attacks')
})

test('a total inside a range gives the result of that range', (t) => {
  const data = writeTable(t, 'ose/reaction', REACTION)
  const payload = rollTable('ose/reaction', data, new ScriptedDice([3, 4]))
  assert.equal(payload.roll, 7)
  assert.equal(payload.result, 'Neutral, uncertain')
})

test('a table with one die gives the entry at the roll', (t) => {
  const data = writeTable(t, 't', {
    name: 't', description: 'd', dice: 'd6', entries: ['a', 'b', 'c', 'd', 'e', 'f'],
  })
  const payload = rollTable('t', data, new ScriptedDice([3]))
  assert.equal(payload.result, 'c')
  assert.equal(payload.roll, 3)
})

test('entries on a table with two dice are refused', (t) => {
  const data = writeTable(t, 't', { name: 't', description: 'd', dice: '2d6', entries: Array(12).fill('a') })
  assert.throws(() => rollTable('t', data, new ScriptedDice([1, 1])), TableDataError)
})

test('a modifier moves the roll to another range', (t) => {
  const data = writeTable(t, 'ose/reaction', REACTION)
  const payload = rollTable('ose/reaction', data, new ScriptedDice([3, 4]), 2)
  assert.equal(payload.roll, 9)
  assert.equal(payload.natural, 7)
  assert.equal(payload.modifier, 2)
  assert.equal(payload.result, 'Indifferent, uninterested')
})

test('a modifier can move the roll past the totals of the dice', (t) => {
  const data = writeTable(t, 'ose/reaction', REACTION)
  const payload = rollTable('ose/reaction', data, new ScriptedDice([6, 6]), 2)
  assert.equal(payload.roll, 14)
  assert.equal(payload.result, 'Friendly, helpful')
})

test('a roll with no modifier has a modifier of 0', (t) => {
  const data = writeTable(t, 'ose/reaction', REACTION)
  const payload = rollTable('ose/reaction', data, new ScriptedDice([2, 2]))
  assert.equal(payload.modifier, 0)
})
