/**
 * OSE character creation: `ose.roll_scores` rolls the ability scores as often as the player likes, and the procedure
 * `ose.create_character` makes a character with the scores of the last roll, or with the numbers that the player typed in.
 */
import {
  ABILITIES, abilityModifier, abilityScore, CLASS_HIT_DICE, classSaves, rollAbilities, rollHitPoints, SAVES, SCORE_METHODS,
  unmetRequirements, type ScoreMethod, type Scores,
} from '../../../packages/server/src/character.ts'
import { given, wholeNumber } from '../../../packages/server/src/cells.ts'
import { parseDice, rollDice } from '../../../packages/server/src/dice.ts'
import { IllegalActionError } from '../../../packages/server/src/errors.ts'
import type { FieldSpecData } from '../../../packages/server/src/fields.ts'
import { pyDict, pyItem, pyOr, pyRepr, pySigned, pyStr, pyStrip, type PyDict, type PyValue } from '../../../packages/server/src/python.ts'
import type { CommandHandler, CreationFormState, InputSpec, Trigger } from '../../../packages/server/src/registry.ts'
import { addMember } from '../../../packages/server/src/party.ts'
import type { DiceSource } from '../../../packages/server/src/rng.ts'
import { noRoll, PLAYER, type Event, type Member, type State } from '../../../packages/server/src/state.ts'
import { classLevels } from './classes.ts'
import { oseData } from './data.ts'
import { wornArmorClass } from './items.ts'

/** Every class in `CLASS_HIT_DICE`, in the order the creation form lists them. */
export const CLASSES = ['Fighter', 'Cleric', 'Magic-User', 'Thief', 'Dwarf', 'Elf', 'Halfling', 'Bard']

export const CREATE_CHARACTER_INPUTS: PyDict<InputSpec> = pyDict<InputSpec>([
  ['class', { type: 'string', label: 'Class', choices: CLASSES }],
  ['character_name', { type: 'string', label: 'Name' }],
  ['description', { type: 'text', label: 'Description', default: '' }],
])

/** The numbers of a typed-in character, `name -> label`, in the order the creation form lists them. */
const TYPED_NUMBERS: PyDict<string> = pyDict([...ABILITIES.map((a) => [a, a] as const), ['level', 'Level'], ['hp', 'Hit points'], ['gp', 'Gold']])

export const CREATE_CHARACTER_OUTCOMES = [
  { id: 'created', label: 'Character created', tone: 'good' },
]

export const ROLL_SCORES = 'ose.roll_scores'
export const ROLL_SCORES_OUTCOMES = [{ id: 'rolled', label: 'Scores rolled', tone: 'mixed' }]

/** The fields of the character sheet, with the group `thiefSkills` of the thief skills. */
export const memberFields = (thiefSkills: FieldSpecData): PyDict<FieldSpecData> => pyDict<FieldSpecData>([
  ['name', { type: 'string', label: 'Name', edit: 'free' }],
  ['class', { type: 'choice', label: 'Class', edit: 'correction', card: true, choices: CLASSES }],
  ['level', { type: 'integer', label: 'Level', edit: 'correction', card: true }],
  ['xp', { type: 'integer', label: 'XP', edit: 'correction' }],
  ['next_level', { type: 'string', label: 'Next level at', edit: 'derived' }],
  ['hp', { type: 'track', label: 'Hit points', edit: 'correction', card: true, min: 0 }],
  ['ac', { type: 'integer', label: 'Armour class', edit: 'derived', card: true }],
  ['ac_modifier', { type: 'integer', label: 'AC modifier', edit: 'correction' }],
  ['thac0', { type: 'integer', label: 'THAC0', edit: 'derived' }],
  ['abilities', {
    type: 'group', label: 'Ability scores', edit: 'correction', card: true, parts: pyDict(ABILITIES.map((a) => [a, a])),
    roll: { procedure: 'ose.ability_check', member: 'member', part: 'ability' },
  }],
  ['saves', {
    type: 'group', label: 'Saving throw targets', edit: 'derived',
    parts: pyDict(SAVES.map((s) => [s, `${s[0]!.toUpperCase()}${s.slice(1)}`])),
    roll: { procedure: 'ose.saving_throw', member: 'member', part: 'save' },
  }],
  ['thief_skills', thiefSkills],
  ['hit_die', { type: 'string', label: 'Hit die', edit: 'derived' }],
  ['description', { type: 'text', label: 'Description', edit: 'free' }],
])

/** The modifier of `ability` of `member`, or 0 for a member with no ability scores. */
export function memberModifier(member: Member, ability: string): number {
  const scores = (member.abilities ?? {}) as Scores
  return Object.hasOwn(scores, ability) ? abilityModifier(scores[ability]!, ability) : 0
}

/** The armor class of `member`, in descending AC: worn gear, less the Dexterity modifier and the AC modifier. */
export function armorClass(state: State, member: Member): number {
  return wornArmorClass(state, member.id) - memberModifier(member, 'DEX') - ((member.ac_modifier ?? 0) as number)
}

/** Recalculate the `saves` and the `hit_die` of `member` from its class and level. */
export function deriveMember(member: Member): void {
  const characterClass = pyItem(member, 'class') as string
  member.saves = classSaves(characterClass, pyItem(member, 'level') as number)
  member.hit_die = CLASS_HIT_DICE[characterClass]!
}

/** Derive the member whose class or level a `set_field` card changed. */
export const deriveTrigger: Trigger = (state, event) => {
  if (event.procedure !== 'set_field' || (event.field !== 'class' && event.field !== 'level')) return []
  const found = state.party.members.find((m) => m.id === event.who)
  if (found !== undefined) deriveMember(found)
  return []
}

/** Roll the scores by `method`, keep them in place of the scores of the roll before, and return their card. */
function rollScores(state: State, method: ScoreMethod, dice: DiceSource): Event & { text: string } {
  const rolls = rollAbilities(dice, method)
  const abilities = pyDict(Object.entries(rolls).map(([ability, values]) => [ability, abilityScore(values)]))
  oseData(state).scores = { method, abilities }
  return {
    type: 'mechanics',
    text: `Ability scores (${SCORE_METHODS[method]}): ${listed(abilities)}.`,
    procedure: ROLL_SCORES,
    dice: `${method} x6`,
    rolls: Object.values(abilities),
    total: null,
    outcome: 'rolled',
    detail: Object.entries(rolls).map(([ability, values]) => `${ability} ${values.join(' ')}`).join(', '),
  }
}

/** The player command `ose.roll_scores` `{method}`, with no limit on how often. */
export const rollScoresCommand: CommandHandler = (state, { method }, ctx) => {
  if (typeof method !== 'string' || !Object.hasOwn(SCORE_METHODS, method)) {
    throw new IllegalActionError(`method must be one of ${Object.keys(SCORE_METHODS).join(', ')}, got ${pyRepr(method)}`)
  }
  return [rollScores(state, method as ScoreMethod, ctx.dice)]
}

/** The numbers to type in, and the part of the creation form that the kept scores decide: the scores, and the classes that they allow. */
export const creationFormState: CreationFormState = (state) => {
  const kept = oseData(state).scores
  const roll = { command: ROLL_SCORES, methods: Object.entries(SCORE_METHODS).map(([id, label]) => ({ id, label })) }
  const typed = Object.entries(TYPED_NUMBERS).map(([name, label]) => ({ name, label }))
  if (!kept) return { roll: { ...roll, kept: null }, typed }
  // INT has no modifier in OSE.
  const scores = Object.entries(kept.abilities).map(([label, score]) =>
    label === 'INT' ? { label, score } : { label, score, modifier: abilityModifier(score, label) })
  return { roll: { ...roll, kept: { method: kept.method, scores } }, allowed: { class: allowedClasses(kept.abilities) }, typed }
}

function allowedClasses(scores: Scores): string[] {
  return CLASSES.filter((c) => !unmetRequirements(scores, c).length)
}

function listed(scores: Scores): string {
  return Object.entries(scores).map(([ability, score]) => `${ability} ${score}`).join(', ')
}

function typedNumber(typed: Record<string, unknown>, name: string, low: number, high = Infinity): number {
  const label = TYPED_NUMBERS[name]!
  const value = wholeNumber(label, given(typed, name))
  if (value >= low && value <= high) return value
  throw new IllegalActionError(`${label} must be ${high === Infinity ? `at least ${low}` : `from ${low} to ${high}`}, got ${value}`)
}

interface NewCharacter {
  name: string
  characterClass: string
  description: string
  level: number
  xp: number
  abilities: Scores
  hp: number
  gp: number
}

/** Add the character to the party at full hit points, and return the event that says so. */
function joinParty(state: State, { name, characterClass, description, level, xp, abilities, hp, gp }: NewCharacter): Event {
  const added = addMember(state, pyDict<PyValue>([
    ['name', name],
    ['class', characterClass],
    ['level', level],
    ['xp', xp],
    ['description', description],
    ['abilities', abilities],
    ['saves', classSaves(characterClass, level)],
    ['ac_modifier', 0],
    ['hit_die', CLASS_HIT_DICE[characterClass]],
    ['hp', pyDict([['value', hp], ['max', hp]])],
    ['coins', pyDict([['gp', gp]])],
  ]))
  return { type: 'character_created', member: added.id, text: `${name} the ${characterClass} joins the party.` }
}

/**
 * Make a character with the numbers in `typed` and the XP that its level needs. The class minimums do not apply, because
 * the character is the player's own.
 */
function typeInCharacter(
  dataDir: string, state: State, who: Pick<NewCharacter, 'name' | 'characterClass' | 'description'>, typed: Record<string, unknown>,
): Event[] {
  const { name, characterClass } = who
  const abilities = pyDict(ABILITIES.map((ability) => [ability, typedNumber(typed, ability, 3, 18)]))
  const levels = classLevels(dataDir, characterClass)
  const level = typedNumber(typed, 'level', 1, levels.length)
  const hp = typedNumber(typed, 'hp', 1)
  const gp = typedNumber(typed, 'gp', 0)
  return [
    {
      type: 'mechanics',
      text: `${name} the ${characterClass}: ${listed(abilities)}; level ${level}; ${hp} HP; ${gp} gp. Typed in by the player.`,
      procedure: 'ose.create_character',
      ...noRoll(),
      outcome: 'created',
    },
    joinParty(state, { ...who, level, xp: levels[level - 1]!.xp, abilities, hp, gp }),
  ]
}

/**
 * Make a character and add it to the party: with the numbers that the player typed in, or with the kept scores, a roll
 * of the class hit die and 3d6 × 10 gp.
 *
 * With no kept scores, the player is refused, and the Referee's call rolls 3d6 in order. When that roll misses the
 * class minimums, it stays in the log and is kept, and no character is made.
 */
export const createCharacter = (dataDir: string): CommandHandler => (state, command, ctx) => {
  const inputs = command.inputs as PyDict<PyValue>
  const name = pyStrip(pyStr(pyOr(inputs.character_name, '')))
  const characterClass = inputs.class as string
  const description = pyStrip(pyStr(pyOr(inputs.description, '')))
  const members = state.party.members
  if (!name) throw new IllegalActionError('a character needs a name')
  if (members.some((m) => m.name === name)) throw new IllegalActionError(`the party already has a character named '${name}'`)

  if (command.typed !== undefined) {
    return typeInCharacter(dataDir, state, { name, characterClass, description }, command.typed as Record<string, unknown>)
  }

  const data = oseData(state)
  if (!data.scores && command.starter === PLAYER) throw new IllegalActionError('roll the ability scores first')
  const card = data.scores ? null : rollScores(state, '3d6', ctx.dice)
  const { abilities } = data.scores!
  const unmet = unmetRequirements(abilities, characterClass)
  if (unmet.length) {
    const refusal = `${characterClass} needs ${unmet.join(', ')}. Choose one of: ${allowedClasses(abilities).join(', ')}.`
    if (card === null) throw new IllegalActionError(refusal)
    return [{ ...card, text: `${card.text} ${refusal}` }]
  }
  delete data.scores

  const hitDie = CLASS_HIT_DICE[characterClass]!
  const hp = rollHitPoints(ctx.dice, characterClass, abilities.CON!)
  const gold = rollDice(parseDice('3d6'), ctx.dice)
  const gp = gold.total * 10
  return [
    ...(card === null ? [] : [card]),
    {
      type: 'mechanics',
      text: `${name} the ${characterClass}: ${listed(abilities)}; ${hp.total} HP. Starting gold: ${gold.dice} × 10 = ${gp} gp.`,
      procedure: 'ose.create_character',
      dice: hitDie,
      rolls: [hp.roll],
      total: hp.total,
      outcome: 'created',
      detail: `Hit points: ${hitDie} ${hp.roll}, CON ${pySigned(hp.modifier)}; starting gold: ${gold.dice} ${gold.rolls.join(' ')}`,
    },
    joinParty(state, { name, characterClass, description, level: 1, xp: 0, abilities, hp: hp.total, gp }),
  ]
}
