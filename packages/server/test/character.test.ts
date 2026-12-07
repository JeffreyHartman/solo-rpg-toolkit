/** Ported from `tests/test_character.py`: `rollCharacter` scores, hit points and class minimums, and `CharacterError`. */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { abilityModifier, CharacterError, qualifyingClasses, rollCharacter } from '../src/character.ts'
import { ScriptedDice } from '../src/rng.ts'

test('ability modifier rejects a score off the table', () => {
  assert.throws(() => abilityModifier(25), (error) => error instanceof CharacterError && /out of range: 25/.test(error.message))
})

describe('TestCharacter', () => {
  test('rolls six scores in order', () => {
    const rolled = rollCharacter(new ScriptedDice([...Array<number>(18).fill(3), 5]))
    assert.deepEqual(Object.keys(rolled.abilities), ['STR', 'INT', 'WIS', 'DEX', 'CON', 'CHA'])
    assert.equal(rolled.abilities.STR, 9)
  })

  test('three dice per score', () => {
    const rolled = rollCharacter(new ScriptedDice([1, 2, 3, 4, 5, 6, 1, 1, 1, 6, 6, 6, 2, 2, 2, 3, 3, 3, 4]))
    assert.equal(rolled.abilities.STR, 6)
    assert.equal(rolled.abilities.INT, 15)
    assert.equal(rolled.abilities.WIS, 3)
    assert.equal(rolled.abilities.CON, 6)
  })

  test('hit points use the class hit die', () => {
    const rolled = rollCharacter(new ScriptedDice([...Array<number>(18).fill(3), 7]), 'Fighter')
    assert.equal(rolled.hit_die, 'd8')
    assert.equal(rolled.hit_points, 7)
  })

  test('hit points never below one', () => {
    const rolled = rollCharacter(new ScriptedDice([1, 1, 1, ...Array<number>(15).fill(3), 1]), 'Magic-User')
    assert.ok(rolled.hit_points >= 1)
  })

  test('constitution modifies hit points', () => {
    const rolled = rollCharacter(new ScriptedDice([...Array<number>(12).fill(3), 6, 6, 6, 3, 3, 3, 4]), 'Fighter')
    assert.equal(rolled.abilities.CON, 18)
    assert.equal(rolled.hit_points, 7)
  })

  test('rejects unknown class', () => {
    assert.throws(
      () => rollCharacter(new ScriptedDice(Array<number>(19).fill(3)), 'Warlock'),
      new CharacterError("unknown class 'Warlock' — one of Bard, Cleric, Dwarf, Elf, Fighter, Halfling, Magic-User, Thief"),
    )
  })
})

describe('TestClassRequirements', () => {
  function rolled(scores: number[], cls: string) {
    const dice = scores.flatMap((score) => Array<number>(3).fill(Math.floor(score / 3)))
    return rollCharacter(new ScriptedDice([...dice, 1]), cls)
  }

  test('dwarf with low con is not eligible', () => {
    const out = rolled([10, 10, 10, 10, 6, 10], 'Dwarf')
    assert.equal(out.eligible, false)
    assert.deepEqual(out.unmet_requirements, ['CON 9 (rolled 6)'])
  })

  test('dwarf meeting the minimum is eligible', () => {
    const out = rolled([10, 10, 10, 10, 9, 10], 'Dwarf')
    assert.equal(out.eligible, true)
    assert.deepEqual(out.unmet_requirements, [])
  })

  test('halfling needs both con and dex', () => {
    assert.equal(rolled([10, 10, 10, 6, 6, 10], 'Halfling').unmet_requirements.length, 2)
  })

  test('fighter has no minimums', () => {
    assert.equal(rolled([3, 3, 3, 3, 3, 3], 'Fighter').eligible, true)
  })

  test('int is not given a modifier', () => {
    const out = rolled([10, 6, 10, 10, 10, 10], 'Fighter')
    assert.ok(!('INT' in out.modifiers))
    assert.equal(out.modifiers.STR, 0)
  })
})

test('the qualifying classes are sorted by code point', () => {
  const scores = { STR: 10, INT: 6, WIS: 10, DEX: 10, CON: 10, CHA: 10 }
  assert.deepEqual(qualifyingClasses(scores), ['Cleric', 'Dwarf', 'Fighter', 'Halfling', 'Magic-User', 'Thief'])
})
