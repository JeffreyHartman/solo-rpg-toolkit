/** Tests for `dice`: NdN notation and one draw per die. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DiceError, DiceSpec, parseDice, rollDice } from '../src/dice.ts'
import { ScriptedDice } from '../src/rng.ts'

test('dice text with no count is one die', () => {
  assert.deepEqual(parseDice('d20'), new DiceSpec(1, 20, 0))
})

test('the number before the d is the count of dice', () => {
  assert.deepEqual(parseDice('3d6'), new DiceSpec(3, 6, 0))
})

test('a plus after the dice adds a modifier', () => {
  assert.deepEqual(parseDice('1d8+1'), new DiceSpec(1, 8, 1))
})

test('a minus after the dice subtracts a modifier', () => {
  assert.deepEqual(parseDice('2d6-2'), new DiceSpec(2, 6, -2))
})

test('spaces and a capital D in dice text do not matter', () => {
  assert.deepEqual(parseDice(' 2D6 + 1 '), new DiceSpec(2, 6, 1))
})

test('the decimal digits of any script parse', () => {
  assert.deepEqual(parseDice('٢d٦+١'), new DiceSpec(2, 6, 1))
  assert.deepEqual(parseDice('d𑛜'), new DiceSpec(1, 2, 0))
})

for (const bad of ['', 'd', '6', '0d6', '2d1', 'd0', '2d6+', 'xd6', '2d6+x']) {
  test(`dice text that is malformed is refused [${bad}]`, () => {
    assert.throws(() => parseDice(bad), DiceError)
  })
}

test('dice text with too many dice is refused', () => {
  assert.throws(() => parseDice('1000d6'), DiceError)
})

test('dice with no modifier go from one per die to all sides', () => {
  const spec = parseDice('2d6')
  assert.deepEqual([spec.minimum, spec.maximum], [2, 12])
})

test('a modifier moves both bounds of the dice', () => {
  const spec = parseDice('2d6+1')
  assert.deepEqual([spec.minimum, spec.maximum], [3, 13])
})

test('the total of a roll is the sum of its dice', () => {
  const payload = rollDice(parseDice('3d6'), new ScriptedDice([4, 1, 6]))
  assert.deepEqual(payload.rolls, [4, 1, 6])
  assert.equal(payload.total, 11)
})

test('the total of a roll includes the modifier', () => {
  const payload = rollDice(parseDice('1d8+2'), new ScriptedDice([5]))
  assert.deepEqual(payload.rolls, [5])
  assert.equal(payload.modifier, 2)
  assert.equal(payload.total, 7)
})

test('a roll names its dice in dice notation', () => {
  const payload = rollDice(parseDice('2d6-1'), new ScriptedDice([3, 3]))
  assert.equal(payload.dice, '2d6-1')
})

test('each die is rolled on its own', () => {
  const payload = rollDice(parseDice('2d6'), new ScriptedDice([1, 1]))
  assert.equal(payload.total, 2)
})
