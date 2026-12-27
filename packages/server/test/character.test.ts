/** Ported from `tests/test_character.py`: the ability modifier table and `CharacterError`. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { abilityModifier, CharacterError } from '../src/character.ts'

test('ability modifier rejects a score off the table', () => {
  assert.throws(() => abilityModifier(25), (error) => error instanceof CharacterError && /out of range: 25/.test(error.message))
})
