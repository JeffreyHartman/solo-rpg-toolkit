/**
 * The OSE ruleset plugin, ported from `plugins/ose/__init__.py`: the dungeon turn, the turn cost of a step, ability
 * checks, saving throws, stuck doors, character creation and combat.
 */
import { LIGHT, LIGHT_REQUESTED } from '../../light.ts'
import { pyDict, type PyValue } from '../../python.ts'
import type { Plugin, Registry } from '../../registry.ts'
import { CREATE_CHARACTER_INPUTS, CREATE_CHARACTER_OUTCOMES, createCharacter, deriveMember, MEMBER_FIELDS } from './character.ts'
import * as checks from './checks.ts'
import * as combat from './combat.ts'
import * as doors from './doors.ts'
import * as dungeonTurn from './dungeon-turn.ts'
import { RULES } from './rule-index.ts'

export const COINS = pyDict([['cp', 'Copper'], ['sp', 'Silver'], ['ep', 'Electrum'], ['gp', 'Gold'], ['pp', 'Platinum']])

export const REFEREE_GUIDE = `## Ruleset: Old-School Essentials (OSE)

- Play in the spirit of OSE: a dangerous dungeon, scarce light, and choices with consequences.
- Move the party between areas only with the \`move\` engine tool, by area id, or through a link, such as a staircase, by link id.
- The dungeon level and the wandering check settings are map facts of each map: \`dungeon_level\`, \`wandering_table\`, \`wandering_interval\`, \`wandering_die\`, and \`wandering_chance\`.
- A step through a closed door rolls to force it on its own, so do not propose a roll for a stuck door. A door the party knows is locked needs your ruling.
- A successful Search finds the hidden secret doors and door traps of the party area on its own. A step through a door with a hidden trap springs it on its own, and you narrate the result.
- A rolled combat encounter starts a fight by itself. For monsters that you place with the token tool, call \`start_fight\` with their token ids when the fight begins, before you propose any attack. With no fight, the engine refuses \`attack\` and \`special_action\`.
- In combat, propose the owner's \`attack\` and \`special_action\` for the character the player describes. The engine rolls initiative and attacks and applies all damage. A plugin such as the FlexTale Simple AI runs the monsters; with none, the monsters in \`combat.plugins.ose.waiting\` wait for you to pick each action with \`monster_action\`. Read \`combat\` in the state (each foe is a row of \`combat.rows\`) and narrate its events; never invent damage or hit points.
- A torch or lantern the party lights goes into the light with \`edit\` and change \`light\`: a torch burns 6 turns, a lantern 24. Mention the light source only when it goes out next turn or goes out, not every turn.
- When the party is empty, help the player pick a class, a name and a short description. Then call \`create_character\` with the inputs \`class\`, \`character_name\` and \`description\`; the engine rolls the 3d6 abilities in order. Scores that miss the class minimums are kept, the card lists the classes they qualify for, and the next call uses those scores.
- OSE has no dying rule in play: a character at 0 HP is dead, and the engine shows a death card and refuses procedures for the dead. When no living character is left, the player sees an offer: a new character, or the end of the session. Neither is forced. Narrate the death, and play on if the player wants to, for example as the character's ghost, with narration and \`edit\`. When a new character joins, the dead one leaves the party, and the body and its gear stay as a body token where the character died. Where and how the new character enters the story is open: work it out with the player, and if it is somewhere other than where the party stands, put the party there with \`place_party\`.
`

export class OsePlugin implements Plugin {
  readonly name = 'ose'
  readonly kind = 'ruleset' as const
  /** The settings a new campaign starts with: both optional combat rules on. */
  readonly campaignSettings = { ose: pyDict(combat.OPTIONAL_RULES.map((rule) => [rule, 'on'] as const)) }
  private readonly dataDir: string
  private readonly wandering: Record<string, PyValue> | null

  /** `dataDir` holds `tables/ose/`. `wandering` gives the defaults of the wandering map facts, or null for no checks. */
  constructor(dataDir: string, wandering: Record<string, PyValue> | null = dungeonTurn.DEFAULT_WANDERING) {
    this.dataDir = dataDir
    this.wandering = wandering
  }

  register(registry: Registry): void {
    registry.addRefereeGuide(REFEREE_GUIDE)
    registry.addRules(RULES)
    registry.addJudgmentCategory('rules', 'Rules the OSE book leaves open')
    registry.addMemberFields(this, MEMBER_FIELDS)
    registry.setCoins(this, COINS)
    registry.addCombatFields(this, combat.COMBAT_FIELDS)
    registry.addStateDefault('dungeon', dungeonTurn.initialDungeon)
    registry.addStateDefault(LIGHT, dungeonTurn.initialLight)
    registry.setClock(this, dungeonTurn.clock)
    registry.setLightSources(this, Object.keys(dungeonTurn.LIGHT_TURNS))
    for (const [key, fallback, description] of dungeonTurn.mapFacts(this.wandering)) {
      registry.addMapFact(this, key, fallback, description)
    }
    registry.addStateDefault('kept_roll', () => null)
    registry.addProcedure('create_character', createCharacter, undefined, {
      label: 'Create a character', inputs: CREATE_CHARACTER_INPUTS, outcomes: CREATE_CHARACTER_OUTCOMES, rule: 'ose.creating_a_character',
    })
    registry.setCreationProcedure(this, 'create_character')
    registry.addTrigger('mechanics', deriveMember)
    for (const name of ['search', 'listen']) {
      registry.addProcedure(name, dungeonTurn.ROLLS[name]!(this.dataDir), undefined, {
        label: dungeonTurn.PROCEDURE_LABELS[name], outcomes: dungeonTurn.OUTCOMES[name], rule: dungeonTurn.RULES[name],
      })
    }
    registry.addOutcomes('wandering_check', dungeonTurn.OUTCOMES.wandering_check!, 'ose.wandering_check')
    registry.addProcedure('rest', dungeonTurn.rest, undefined, { label: dungeonTurn.PROCEDURE_LABELS.rest })
    registry.addTrigger('turn', dungeonTurn.darknessTrigger)
    registry.addTrigger('turn', dungeonTurn.wanderingTrigger(this.dataDir))
    registry.addTrigger('moved', dungeonTurn.moveTrigger)
    registry.addTrigger(LIGHT_REQUESTED, dungeonTurn.lightTrigger)
    checks.register(registry)
    doors.register(registry, this)
    combat.register(registry, this.dataDir)
    registry.addActionProvider(dungeonTurn.dungeonActions)
  }
}
