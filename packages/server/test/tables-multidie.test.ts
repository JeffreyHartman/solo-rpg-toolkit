/** Tests for multi-die tables and modifiers. Ported from `tests/test_tables_multidie.py`. */
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { ScriptedDice } from '../src/rng.ts'
import { TableDataError, rollTable } from '../src/tables.ts'
import { tempFolder } from './fixtures.ts'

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
  const path = join(root, 'tables', `${name}.json`)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(payload))
  return root
}

test('rolls each die separately', (t) => {
  const data = writeTable(t, 'ose/reaction', REACTION)
  const payload = rollTable('ose/reaction', data, new ScriptedDice([1, 1]))
  assert.deepEqual(payload.rolls, [1, 1])
  assert.equal(payload.roll, 2)
  assert.equal(payload.result, 'Hostile, attacks')
})

test('midpoint band', (t) => {
  const data = writeTable(t, 'ose/reaction', REACTION)
  const payload = rollTable('ose/reaction', data, new ScriptedDice([3, 4]))
  assert.equal(payload.roll, 7)
  assert.equal(payload.result, 'Neutral, uncertain')
})

test('flat entries still work', (t) => {
  const data = writeTable(t, 't', {
    name: 't', description: 'd', dice: 'd6', entries: ['a', 'b', 'c', 'd', 'e', 'f'],
  })
  const payload = rollTable('t', data, new ScriptedDice([3]))
  assert.equal(payload.result, 'c')
  assert.equal(payload.roll, 3)
})

test('flat entries rejected for multi die', (t) => {
  const data = writeTable(t, 't', { name: 't', description: 'd', dice: '2d6', entries: Array(12).fill('a') })
  assert.throws(() => rollTable('t', data, new ScriptedDice([1, 1])), TableDataError)
})

test('modifier shifts result', (t) => {
  const data = writeTable(t, 'ose/reaction', REACTION)
  const payload = rollTable('ose/reaction', data, new ScriptedDice([3, 4]), 2)
  assert.equal(payload.roll, 9)
  assert.equal(payload.natural, 7)
  assert.equal(payload.modifier, 2)
  assert.equal(payload.result, 'Indifferent, uninterested')
})

test('modifier can push past the ends', (t) => {
  const data = writeTable(t, 'ose/reaction', REACTION)
  const payload = rollTable('ose/reaction', data, new ScriptedDice([6, 6]), 2)
  assert.equal(payload.roll, 14)
  assert.equal(payload.result, 'Friendly, helpful')
})

test('modifier omitted when zero', (t) => {
  const data = writeTable(t, 'ose/reaction', REACTION)
  const payload = rollTable('ose/reaction', data, new ScriptedDice([2, 2]))
  assert.equal(payload.modifier, 0)
})
