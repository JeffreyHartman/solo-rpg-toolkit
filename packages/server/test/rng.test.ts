/** Tests for `rng`: scripted dice, and reproducible seeded dice. Ported from `tests/test_rng.py`. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RandomDice, ScriptedDice } from '../src/rng.ts'

test('scripted dice yields in order', () => {
  const dice = new ScriptedDice([3, 7, 1])
  assert.equal(dice.roll(1, 10), 3)
  assert.equal(dice.roll(1, 10), 7)
  assert.equal(dice.roll(1, 10), 1)
})

test('scripted dice raises when exhausted', () => {
  const dice = new ScriptedDice([5])
  dice.roll(1, 10)
  assert.throws(() => dice.roll(1, 10), { name: 'RuntimeError', message: 'ScriptedDice exhausted after 1 rolls' })
})

test('scripted dice validates against bounds', () => {
  const dice = new ScriptedDice([11])
  assert.throws(() => dice.roll(1, 10), { name: 'ValueError', message: 'ScriptedDice value 11 out of bounds [1, 10]' })
})

test('random dice stays in bounds', () => {
  const dice = new RandomDice(0)
  for (let i = 0; i < 100; i++) {
    const value = dice.roll(1, 10)
    assert.ok(1 <= value && value <= 10)
  }
})

test('random dice reproducible with same seed', () => {
  const a = new RandomDice(42)
  const b = new RandomDice(42)
  for (let i = 0; i < 20; i++) assert.equal(a.roll(1, 100), b.roll(1, 100))
})

test('scripted dice fixture returns working instance', () => {
  const scriptedDice = (values: number[]) => new ScriptedDice(values)
  const dice = scriptedDice([4, 5])
  assert.equal(dice.roll(1, 6), 4)
  assert.equal(dice.roll(1, 6), 5)
})
