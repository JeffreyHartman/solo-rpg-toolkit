/**
 * The OSE rule index (ADR 0008), ported from `plugins/ose/rule_index.py`: the book, section and pages of each rule
 * that an OSE card cites.
 *
 * It holds names and page numbers only. The text lives in the player's rules library, under `ose/`.
 */
import { pyDict, type PyDict, type PyValue } from '../../../packages/server/src/python.ts'
import { TOOLKIT_BOOK, type RuleSpecData } from '../../../packages/server/src/rules.ts'

const ADVENTURES = 'Old-School Essentials Classic Fantasy: Adventures'
const CHARACTERS = 'Old-School Essentials Classic Fantasy: Characters'

function book(name: string, file: string, section: string, pages: string): RuleSpecData {
  return pyDict([['book', name], ['section', section], ['pages', pages], ['file', file], ['heading', section]])
}

function adventures(section: string, pages: string): RuleSpecData {
  return book(ADVENTURES, 'adventures.md', section, pages)
}

export const RULES: PyDict<RuleSpecData> = pyDict([
  ['ose.creating_a_character', book(CHARACTERS, 'characters.md', 'Creating a Character', '10-11')],
  ['ose.ability_checks', adventures('Ability Checks', '8')],
  ['ose.damage', adventures('Damage, Healing, and Death', '8')],
  ['ose.saving_throws', adventures('Saving Throws', '9')],
  ['ose.doors', adventures('Doors', '12')],
  ['ose.searching', adventures('Searching', '13')],
  ['ose.wandering_monsters', adventures('Wandering Monsters', '13')],
  ['ose.initiative', adventures('Initiative', '26')],
  ['ose.attack_rolls', adventures('Attack Rolls', '27')],
  ['ose.ascending_ac', adventures('Ascending Armour Class (Optional Rule)', '27')],
  ['ose.wandering_check', pyDict<PyValue>([
    ['book', TOOLKIT_BOOK], ['section', 'Wandering check'], ['pages', null],
    ['about', 'Every few dungeon turns the toolkit rolls a die against the chance of the map. ' +
      "On a hit it rolls the monster, the distance, surprise and the reaction from the campaign's tables."],
    ['uses', ['ose.wandering_monsters']],
  ])],
])
