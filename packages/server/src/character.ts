/**
 * OSE character generation, ported from `character.py`: 3d6 down the line, class hit die, CON-modified HP.
 *
 * It stays outside the OSE plugin because the FlexTale checks (#157) read `ABILITIES` too.
 */
import { parseDice, rollDice } from './dice.ts'
import { byCodePoint, pyDict, type PyDict } from './python.ts'
import type { DiceSource } from './rng.ts'

/** An unknown class or an ability score off the modifier table. */
export class CharacterError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CharacterError'
  }
}

export const ABILITIES = ['STR', 'INT', 'WIS', 'DEX', 'CON', 'CHA'] as const

/** Bard is Advanced Fantasy (Advanced Player's Tome p34). The rest are Classic Fantasy. */
export const CLASS_HIT_DICE: Readonly<Record<string, string>> = {
  Bard: 'd6', Cleric: 'd6', Dwarf: 'd8', Elf: 'd6', Fighter: 'd8', Halfling: 'd6', 'Magic-User': 'd4', Thief: 'd4',
}

export const SAVES = ['death', 'wands', 'paralysis', 'breath', 'spells'] as const

type SaveRow = readonly [number, readonly number[]]

// Saving throw targets by level (OSE Classic Fantasy: Characters, class tables), in `SAVES` order. Each row is
// `[first level, targets]` and holds until the next row. The Bard row (Advanced Fantasy) is the Thief row.
const THIEF_SAVES: SaveRow[] = [[1, [13, 14, 13, 16, 15]], [5, [12, 13, 11, 14, 13]], [9, [10, 11, 9, 12, 10]], [13, [8, 9, 7, 10, 8]]]
const SMALL_SAVES: SaveRow[] = [[1, [8, 9, 10, 13, 12]], [4, [6, 7, 8, 10, 10]], [7, [4, 5, 6, 7, 8]], [10, [2, 3, 4, 4, 6]]]
export const SAVE_TABLES: Readonly<Record<string, readonly SaveRow[]>> = {
  Bard: THIEF_SAVES,
  Cleric: [[1, [11, 12, 14, 16, 15]], [5, [9, 10, 12, 14, 12]], [9, [6, 7, 9, 11, 9]], [13, [3, 5, 7, 8, 7]]],
  Dwarf: SMALL_SAVES,
  Elf: [[1, [12, 13, 13, 15, 15]], [4, [10, 11, 11, 13, 12]], [7, [8, 9, 9, 10, 10]], [10, [6, 7, 8, 8, 8]]],
  Fighter: [[1, [12, 13, 14, 15, 16]], [4, [10, 11, 12, 13, 14]], [7, [8, 9, 10, 10, 12]], [10, [6, 7, 8, 8, 10]], [13, [4, 5, 6, 5, 8]]],
  Halfling: SMALL_SAVES.slice(0, 3),
  'Magic-User': [[1, [13, 14, 13, 16, 15]], [6, [11, 12, 11, 14, 12]], [11, [8, 9, 8, 11, 8]]],
  Thief: THIEF_SAVES,
}

/** The saving throw targets of `characterClass` at `level`. A level past the table keeps its last row. */
export function classSaves(characterClass: string, level: number): PyDict<number> {
  const [, targets] = [...SAVE_TABLES[characterClass]!].reverse().find(([first]) => level >= first || first === 1)!
  return pyDict(SAVES.map((save, i) => [save, targets[i]!]))
}

/** Level 1 saving throw targets by class. */
export const CLASS_SAVES: Readonly<PyDict<PyDict<number>>> = pyDict(Object.keys(SAVE_TABLES).map((c) => [c, classSaves(c, 1)]))

/** Descending armor class of a character with no armor (OSE Classic Fantasy: Characters). */
export const UNARMORED_AC = 9

/** Minimum ability scores (OSE Classic Fantasy Characters, p10-13. Bard from Advanced Fantasy). */
export const CLASS_REQUIREMENTS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  Bard: { DEX: 9, INT: 9 }, Dwarf: { CON: 9 }, Elf: { INT: 9 }, Halfling: { CON: 9, DEX: 9 },
}

// OSE Classic Fantasy: Characters, p13. The same bands serve STR melee, WIS magic saves, DEX, and CON hit points.
// CHA reactions use a flatter spread.
const MODIFIER_BANDS = [[3, 3, -3], [4, 5, -2], [6, 8, -1], [9, 12, 0], [13, 15, 1], [16, 17, 2], [18, 18, 3]] as const
const CHA_REACTION_BANDS = [[3, 3, -2], [4, 5, -1], [6, 8, -1], [9, 12, 0], [13, 15, 1], [16, 17, 1], [18, 18, 2]] as const

export function abilityModifier(score: number, ability = 'STR'): number {
  const bands = ability.toUpperCase() === 'CHA' ? CHA_REACTION_BANDS : MODIFIER_BANDS
  for (const [low, high, modifier] of bands) {
    if (low <= score && score <= high) return modifier
  }
  throw new CharacterError(`ability score out of range: ${score}`)
}

export type Scores = Record<string, number>

/** Roll 3d6 for each ability in `ABILITIES` order. */
export function rollAbilities(dice: DiceSource): PyDict<number> {
  return pyDict(ABILITIES.map((ability) => [ability, rollDice(parseDice('3d6'), dice).total]))
}

export function unmetRequirements(scores: Scores, characterClass: unknown): string[] {
  const minimums = typeof characterClass === 'string' && Object.hasOwn(CLASS_REQUIREMENTS, characterClass)
    ? CLASS_REQUIREMENTS[characterClass]! : {}
  return Object.entries(minimums)
    .filter(([ability, minimum]) => scores[ability]! < minimum)
    .map(([ability, minimum]) => `${ability} ${minimum} (rolled ${scores[ability]})`)
}

export function qualifyingClasses(scores: Scores): string[] {
  return Object.keys(CLASS_HIT_DICE).filter((c) => !unmetRequirements(scores, c).length).sort(byCodePoint)
}

export interface RolledCharacter {
  class: string
  hit_die: string
  abilities: PyDict<number>
  modifiers: PyDict<number>
  eligible: boolean
  unmet_requirements: string[]
  hit_point_roll: number
  constitution_modifier: number
  hit_points: number
}

/** Roll a character of `characterClass`. `abilities` reuses earlier scores in place of new ones. */
export function rollCharacter(dice: DiceSource, characterClass: unknown = 'Fighter', abilities: Scores | null = null): RolledCharacter {
  if (typeof characterClass !== 'string' || !Object.hasOwn(CLASS_HIT_DICE, characterClass)) {
    throw new CharacterError(
      `unknown class '${String(characterClass)}' — one of ${Object.keys(CLASS_HIT_DICE).sort(byCodePoint).join(', ')}`,
    )
  }
  const scores = abilities === null ? rollAbilities(dice) : pyDict(Object.entries(abilities))
  const unmet = unmetRequirements(scores, characterClass)
  const hitDie = CLASS_HIT_DICE[characterClass]!
  const hpRoll = rollDice(parseDice(hitDie), dice).total
  const con = abilityModifier(scores.CON!, 'CON')
  return {
    class: characterClass,
    hit_die: hitDie,
    abilities: scores,
    // INT has no ability modifier in OSE, so it is not listed.
    modifiers: pyDict(Object.entries(scores).filter(([a]) => a !== 'INT').map(([a, s]) => [a, abilityModifier(s, a)])),
    eligible: !unmet.length,
    unmet_requirements: unmet,
    hit_point_roll: hpRoll,
    constitution_modifier: con,
    hit_points: Math.max(1, hpRoll + con), // always at least 1 per Hit Die
  }
}
