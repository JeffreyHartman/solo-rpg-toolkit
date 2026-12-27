/** Ported from `tests/test_character.py`: the ability modifier table. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { abilityModifier } from '../src/character.ts'

test('a score past an end of the table has the modifier of that end', () => {
  assert.deepEqual([abilityModifier(25), abilityModifier(1), abilityModifier(19, 'CHA')], [3, -3, 2])
})
