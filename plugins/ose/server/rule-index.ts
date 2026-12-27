/**
 * The OSE rule index (ADR 0008), ported from `plugins/ose/rule_index.py`: the book, section and pages of each rule
 * that an OSE card cites.
 *
 * It holds names and page numbers only. The text lives in the player's rules library, under `ose/`. Each rule names
 * its booklet page, and the two tomes that also hold it, which the panel reads when the booklet is not imported (#117).
 */
import { pyDict, type PyDict, type PyValue } from '../../../packages/server/src/python.ts'
import { TOOLKIT_BOOK, type RuleSpecData } from '../../../packages/server/src/rules.ts'

const ADVENTURES = 'Old-School Essentials Classic Fantasy: Adventures'
const CHARACTERS = 'Old-School Essentials Classic Fantasy: Characters'
export const RULES_TOME = 'Old-School Essentials Classic Fantasy: Rules Tome'
export const PLAYERS_TOME = "Old-School Essentials Advanced Fantasy: Player's Tome"

/**
 * A rule of `file` under `section`, which is also in the tomes. `parent` names the section that holds a heading the
 * books repeat, and `playersHeading` the heading of the Player's Tome where it differs, or null for a rule that it lacks.
 */
function book(
  name: string, file: string, section: string, pages: string, parent: string | null = null, playersHeading: string | null = section,
): RuleSpecData {
  const tomes = [pyDict([['book', RULES_TOME], ['file', 'rules-tome.md']])]
  if (playersHeading !== null) tomes.push(pyDict([['book', PLAYERS_TOME], ['file', 'players-tome.md'], ['heading', playersHeading]]))
  const spec = pyDict<PyValue>([['book', name], ['section', section], ['pages', pages], ['file', file], ['heading', section]])
  if (parent !== null) spec.parent = parent
  spec.also_in = tomes
  return spec
}

function adventures(section: string, pages: string, parent: string | null = null): RuleSpecData {
  return book(ADVENTURES, 'adventures.md', section, pages, parent)
}

export const RULES: PyDict<RuleSpecData> = pyDict([
  ['ose.creating_a_character', book(
    CHARACTERS, 'characters.md', 'Creating a Character', '10-11', null, 'Creating a Character: Basic Method')],
  ['ose.thief_skills', book(CHARACTERS, 'characters.md', 'Thief Skills', '30')],
  ['ose.buying_equipment', book(CHARACTERS, 'characters.md', '10. Buy Equipment', '11')],
  ['ose.gaining_levels', book(CHARACTERS, 'characters.md', 'Levelling Up', '32')],
  ['ose.ability_checks', adventures('Ability Checks', '8')],
  ['ose.damage', adventures('Damage, Healing, and Death', '8')],
  ['ose.natural_healing', adventures('Healing', '8', 'Damage, Healing, and Death')],
  ['ose.saving_throws', adventures('Saving Throws', '9')],
  ['ose.doors', adventures('Doors', '12')],
  ['ose.searching', adventures('Searching', '13')],
  ['ose.wandering_monsters', adventures('Wandering Monsters', '13', 'Dungeon Adventuring')],
  ['ose.encounters', adventures('Encounters', '20-21')],
  ['ose.surprise', adventures('Surprise', '20', 'Encounters')],
  ['ose.encounter_distance', adventures('Encounter Distance', '20')],
  ['ose.monster_reactions', adventures('Monster Reaction Roll', '21')],
  ['ose.evasion', adventures('Evasion and Pursuit', '22-23')],
  ['ose.initiative', adventures('Initiative', '26', 'Combat')],
  ['ose.attack_rolls', adventures('Attack Rolls', '27')],
  ['ose.ascending_ac', adventures('Ascending Armour Class (Optional Rule)', '27')],
  ['ose.awarding_xp', book(ADVENTURES, 'adventures.md', 'Awarding XP', '44', null, null)],
  ['ose.wandering_check', pyDict<PyValue>([
    ['book', TOOLKIT_BOOK], ['section', 'Wandering check'], ['pages', null],
    ['about', 'Every few dungeon turns the toolkit rolls a die against the chance of the map. ' +
      "On a hit it rolls the monster from the campaign's table."],
    ['uses', ['ose.wandering_monsters']],
  ])],
])
