/** Tests for `rng`: scripted dice, and reproducible seeded dice. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { RandomDice, ScriptedDice } from '../src/rng.ts'

test('scripted dice give their values in order', () => {
  const dice = new ScriptedDice([3, 7, 1])
  assert.equal(dice.roll(1, 10), 3)
  assert.equal(dice.roll(1, 10), 7)
  assert.equal(dice.roll(1, 10), 1)
})

test('a roll past the last scripted value is an error', () => {
  const dice = new ScriptedDice([5])
  dice.roll(1, 10)
  assert.throws(() => dice.roll(1, 10), { name: 'RuntimeError', message: 'ScriptedDice exhausted after 1 rolls' })
})

test('a scripted value that the die cannot roll is an error', () => {
  const dice = new ScriptedDice([11])
  assert.throws(() => dice.roll(1, 10), { name: 'ValueError', message: 'ScriptedDice value 11 out of bounds [1, 10]' })
})

test('random dice stay in their bounds', () => {
  const dice = new RandomDice(0)
  for (let i = 0; i < 100; i++) {
    const value = dice.roll(1, 10)
    assert.ok(1 <= value && value <= 10)
  }
})

test('random dice with the same seed give the same rolls', () => {
  const a = new RandomDice(42)
  const b = new RandomDice(42)
  for (let i = 0; i < 20; i++) assert.equal(a.roll(1, 100), b.roll(1, 100))
})
