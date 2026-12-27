/**
 * The OSE `ose.create_character` procedure, ported from `plugins/ose/character.py`: 3d6 in order, a class hit die, and a
 * name from the player.
 */
import {
  ABILITIES, abilityModifier, CLASS_HIT_DICE, CLASS_SAVES, classSaves, qualifyingClasses, rollAbilities, rollCharacter, SAVES,
  unmetRequirements, type Scores,
} from '../../../packages/server/src/character.ts'
import { IllegalActionError } from '../../../packages/server/src/errors.ts'
import type { FieldSpecData } from '../../../packages/server/src/fields.ts'
import { pyCopy, pyDict, pyItem, pyOr, pyStr, pyStrip, truthy, type PyDict, type PyValue } from '../../../packages/server/src/python.ts'
import type { CommandHandler, InputSpec, Trigger } from '../../../packages/server/src/registry.ts'
import { addMember } from '../../../packages/server/src/party.ts'
import { withArticle } from '../../../packages/server/src/words.ts'
import type { Member, State } from '../../../packages/server/src/state.ts'
import { oseData } from './data.ts'
import { wornArmorClass } from './items.ts'

/** Every class in `CLASS_HIT_DICE`, in the order the creation form lists them. */
export const CLASSES = ['Fighter', 'Cleric', 'Magic-User', 'Thief', 'Dwarf', 'Elf', 'Halfling', 'Bard']

export const CREATE_CHARACTER_INPUTS: PyDict<InputSpec> = pyDict<InputSpec>([
  ['class', { type: 'string', label: 'Class', choices: CLASSES }],
  ['character_name', { type: 'string', label: 'Name' }],
  ['description', { type: 'text', label: 'Description', default: '' }],
])

export const CREATE_CHARACTER_OUTCOMES = [
  { id: 'created', label: 'Character created', tone: 'good' },
  { id: 'kept', label: 'Scores kept', tone: 'mixed' },
]

export const MEMBER_FIELDS: PyDict<FieldSpecData> = pyDict<FieldSpecData>([
  ['name', { type: 'string', label: 'Name', edit: 'free' }],
  ['class', { type: 'choice', label: 'Class', edit: 'correction', card: true, choices: CLASSES }],
  ['level', { type: 'integer', label: 'Level', edit: 'correction', card: true }],
  ['xp', { type: 'integer', label: 'XP', edit: 'correction' }],
  ['hp', { type: 'track', label: 'Hit points', edit: 'correction', card: true, min: 0 }],
  ['ac', { type: 'integer', label: 'Armor class', edit: 'derived', card: true }],
  ['ac_modifier', { type: 'integer', label: 'AC modifier', edit: 'correction' }],
  ['abilities', {
    type: 'group', label: 'Ability scores', edit: 'correction', card: true, parts: pyDict(ABILITIES.map((a) => [a, a])),
    roll: { procedure: 'ose.ability_check', member: 'member', part: 'ability' },
  }],
  ['saves', {
    type: 'group', label: 'Saving throw targets', edit: 'derived',
    parts: pyDict(SAVES.map((s) => [s, `${s[0]!.toUpperCase()}${s.slice(1)}`])),
    roll: { procedure: 'ose.saving_throw', member: 'member', part: 'save' },
  }],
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

/** Recalculate `saves` and `hit_die` of the member whose class or level a `set_field` card changed. */
export const deriveMember: Trigger = (state, event) => {
  if (event.procedure !== 'set_field' || (event.field !== 'class' && event.field !== 'level')) return []
  const found = state.party.members.find((m) => m.id === event.who)
  if (found === undefined) return []
  const characterClass = pyItem(found, 'class') as string
  found.saves = classSaves(characterClass, pyItem(found, 'level') as number)
  found.hit_die = CLASS_HIT_DICE[characterClass]!
  return []
}

/**
 * Roll a character with `rollCharacter` and add it to the party.
 *
 * The command inputs are `class`, `character_name` and an optional `description`. Scores that miss the class
 * minimums are kept in `state.ose.kept_roll` and reused by the next command, so a failed roll cannot be rerolled. A
 * successful creation clears them. While scores are kept, a class they do not allow is refused with
 * `IllegalActionError`.
 */
export const createCharacter: CommandHandler = (state, command, ctx) => {
  const inputs = command.inputs as PyDict<PyValue>
  const name = pyStrip(pyStr(pyOr(inputs.character_name, '')))
  const characterClass = inputs.class
  const members = state.party.members
  if (!name) throw new IllegalActionError('a character needs a name')
  if (members.some((m) => m.name === name)) throw new IllegalActionError(`the party already has a character named '${name}'`)

  const data = oseData(state)
  const kept = data.kept_roll
  const scores: Scores = truthy(kept as PyValue) ? pyCopy(kept!.abilities) : rollAbilities(ctx.dice)
  const unmet = unmetRequirements(scores, characterClass)
  if (unmet.length) {
    const qualifies = qualifyingClasses(scores)
    const listed = Object.entries(scores).map(([a, v]) => `${a} ${v}`).join(', ')
    if (truthy(kept as PyValue)) {
      throw new IllegalActionError(
        `${pyStr(characterClass)} needs ${unmet.join(', ')}. The kept scores are ${listed}; choose one of: ${qualifies.join(', ')}.`,
      )
    }
    data.kept_roll = { abilities: scores, qualifies_for: qualifies }
    return [{
      type: 'mechanics',
      text: `Rolled ${listed}. Cannot be ${withArticle(pyStr(characterClass))}: needs ${unmet.join(', ')}. ` +
        `These scores are kept; choose one of: ${qualifies.join(', ')}.`,
      procedure: 'ose.create_character',
      dice: '3d6 x6',
      rolls: ABILITIES.map((a) => scores[a]!),
      outcome: 'kept',
      detail: '3d6 for each ability, in order',
    }]
  }
  const rolled = rollCharacter(ctx.dice, characterClass, scores)
  data.kept_roll = null

  const abilities = rolled.abilities
  const created = pyDict<PyValue>([
    ['name', name],
    ['class', characterClass],
    ['level', 1],
    ['xp', 0],
    ['description', pyStrip(pyStr(pyOr(inputs.description, '')))],
    ['abilities', abilities],
    ['saves', pyCopy(CLASS_SAVES[characterClass as string]!)],
    ['ac_modifier', 0],
    ['hit_die', rolled.hit_die],
    ['hp', pyDict([['value', rolled.hit_points], ['max', rolled.hit_points]])],
  ])
  const added = addMember(state, created)
  const listed = Object.entries(abilities).map(([a, v]) => `${a} ${v}`).join(', ')
  return [
    {
      type: 'mechanics',
      text: `Rolled ${name} the ${pyStr(characterClass)}: ${listed}; ${rolled.hit_die} hit die gave ${rolled.hit_points} HP.`,
      procedure: 'ose.create_character',
      dice: '3d6 x6',
      rolls: Object.values(abilities),
      total: rolled.hit_points,
      outcome: 'created',
      detail: `3d6 for each ability, in order; hit die ${rolled.hit_die}`,
    },
    { type: 'character_created', member: added.id, text: `${name} the ${pyStr(characterClass)} joins the party.` },
  ]
}
