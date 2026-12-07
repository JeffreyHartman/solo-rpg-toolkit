/** Tests for `dice`: NdN notation and one draw per die. Ported from `tests/test_dice.py`. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DiceError, DiceSpec, parseDice, rollDice } from '../src/dice.ts'
import { ScriptedDice } from '../src/rng.ts'

test('plain die', () => {
  assert.deepEqual(parseDice('d20'), new DiceSpec(1, 20, 0))
})

test('multiple dice', () => {
  assert.deepEqual(parseDice('3d6'), new DiceSpec(3, 6, 0))
})

test('positive modifier', () => {
  assert.deepEqual(parseDice('1d8+1'), new DiceSpec(1, 8, 1))
})

test('negative modifier', () => {
  assert.deepEqual(parseDice('2d6-2'), new DiceSpec(2, 6, -2))
})

test('whitespace and case', () => {
  assert.deepEqual(parseDice(' 2D6 + 1 '), new DiceSpec(2, 6, 1))
})

test('Unicode decimal digits parse as Python int parses them', () => {
  assert.deepEqual(parseDice('٢d٦+١'), new DiceSpec(2, 6, 1))
  assert.deepEqual(parseDice('d𑛜'), new DiceSpec(1, 2, 0))
})

for (const bad of ['', 'd', '6', '0d6', '2d1', 'd0', '2d6+', 'xd6', '2d6+x']) {
  test(`rejects malformed [${bad}]`, () => {
    assert.throws(() => parseDice(bad), DiceError)
  })
}

test('rejects absurd count', () => {
  assert.throws(() => parseDice('1000d6'), DiceError)
})

test('bounds without modifier', () => {
  const spec = parseDice('2d6')
  assert.deepEqual([spec.minimum, spec.maximum], [2, 12])
})

test('bounds with modifier', () => {
  const spec = parseDice('2d6+1')
  assert.deepEqual([spec.minimum, spec.maximum], [3, 13])
})

test('sums individual dice', () => {
  const payload = rollDice(parseDice('3d6'), new ScriptedDice([4, 1, 6]))
  assert.deepEqual(payload.rolls, [4, 1, 6])
  assert.equal(payload.total, 11)
})

test('applies modifier', () => {
  const payload = rollDice(parseDice('1d8+2'), new ScriptedDice([5]))
  assert.deepEqual(payload.rolls, [5])
  assert.equal(payload.modifier, 2)
  assert.equal(payload.total, 7)
})

test('reports notation', () => {
  const payload = rollDice(parseDice('2d6-1'), new ScriptedDice([3, 3]))
  assert.equal(payload.dice, '2d6-1')
})

test('each die rolled separately', () => {
  const payload = rollDice(parseDice('2d6'), new ScriptedDice([1, 1]))
  assert.equal(payload.total, 2)
})
