/**
 * The OSE `create_character` procedure, ported from `plugins/ose/character.py`: 3d6 in order, a class hit die, and a
 * name from the player.
 */
import {
  ABILITIES, CLASS_HIT_DICE, CLASS_SAVES, classSaves, qualifyingClasses, rollAbilities, rollCharacter, SAVES,
  UNARMORED_AC, unmetRequirements, type Scores,
} from '../../../packages/server/src/character.ts'
import { IllegalActionError } from '../../../packages/server/src/errors.ts'
import type { FieldSpecData } from '../../../packages/server/src/fields.ts'
import { LIGHT, type LightSource } from '../../../packages/server/src/light.ts'
import { pyCopy, pyDict, pyItem, pyOr, pyStr, pyStrip, truthy, type PyDict, type PyValue } from '../../../packages/server/src/python.ts'
import type { CommandHandler, InputSpec, Trigger } from '../../../packages/server/src/registry.ts'
import { addMember } from '../../../packages/server/src/party.ts'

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
  ['hp', { type: 'track', label: 'Hit points', edit: 'correction', card: true, min: 0 }],
  ['ac', { type: 'integer', label: 'Armor class', edit: 'correction', card: true }],
  ['abilities', {
    type: 'group', label: 'Ability scores', edit: 'correction', card: true, parts: pyDict(ABILITIES.map((a) => [a, a])),
    roll: { procedure: 'ability_check', member: 'member', part: 'ability' },
  }],
  ['saves', {
    type: 'group', label: 'Saving throw targets', edit: 'derived',
    parts: pyDict(SAVES.map((s) => [s, `${s[0]!.toUpperCase()}${s.slice(1)}`])),
    roll: { procedure: 'saving_throw', member: 'member', part: 'save' },
  }],
  ['hit_die', { type: 'string', label: 'Hit die', edit: 'derived' }],
  ['description', { type: 'text', label: 'Description', edit: 'free' }],
  ['items', {
    type: 'list', label: 'Items', edit: 'correction', row_key: 'name',
    fields: pyDict<FieldSpecData>([['name', { type: 'string', label: 'Item' }], ['quantity', { type: 'integer', label: 'Quantity', default: 1 }]]),
  }],
])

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

/** The kept scores of a roll that missed the class minimums. */
interface KeptRoll {
  abilities: PyDict<number>
  qualifies_for: string[]
}

/**
 * Roll a character with `rollCharacter` and add it to the party.
 *
 * The command inputs are `class`, `character_name` and an optional `description`. Scores that miss the class
 * minimums are kept in `state.kept_roll` and reused by the next command, so a failed roll cannot be rerolled. A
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

  const kept = (Object.hasOwn(state, 'kept_roll') ? state.kept_roll : null) as KeptRoll | null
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
    state.kept_roll = { abilities: scores, qualifies_for: qualifies }
    return [{
      type: 'mechanics',
      text: `Rolled ${listed}. Cannot be a ${pyStr(characterClass)}: needs ${unmet.join(', ')}. ` +
        `These scores are kept; choose one of: ${qualifies.join(', ')}.`,
      procedure: 'create_character',
      dice: '3d6 x6',
      rolls: ABILITIES.map((a) => scores[a]!),
      outcome: 'kept',
      detail: '3d6 for each ability, in order',
    }]
  }
  const rolled = rollCharacter(ctx.dice, characterClass, scores)
  state.kept_roll = null

  const abilities = rolled.abilities
  const created = pyDict<PyValue>([
    ['name', name],
    ['class', characterClass],
    ['level', 1],
    ['description', pyStrip(pyStr(pyOr(inputs.description, '')))],
    ['abilities', abilities],
    ['saves', pyCopy(CLASS_SAVES[characterClass as string]!)],
    ['ac', UNARMORED_AC],
    ['hit_die', rolled.hit_die],
    ['hp', pyDict([['value', rolled.hit_points], ['max', rolled.hit_points]])],
  ])
  const added = addMember(state, created)
  for (const source of (Object.hasOwn(state, LIGHT) ? state.light : []) as LightSource[]) {
    source.bearer = source.bearer || added.id
  }
  const listed = Object.entries(abilities).map(([a, v]) => `${a} ${v}`).join(', ')
  return [
    {
      type: 'mechanics',
      text: `Rolled ${name} the ${pyStr(characterClass)}: ${listed}; ${rolled.hit_die} hit die gave ${rolled.hit_points} HP.`,
      procedure: 'create_character',
      dice: '3d6 x6',
      rolls: Object.values(abilities),
      total: rolled.hit_points,
      outcome: 'created',
      detail: `3d6 for each ability, in order; hit die ${rolled.hit_die}`,
    },
    { type: 'character_created', member: added.id, text: `${name} the ${pyStr(characterClass)} joins the party.` },
  ]
}
