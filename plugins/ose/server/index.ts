/**
 * The OSE ruleset plugin, ported from `plugins/ose/__init__.py`: the dungeon turn, the turn cost of a step, ability
 * checks, saving throws, thief skills, stuck doors, character creation, levels, encounters, combat and the services of a
 * settlement.
 */
import { BROADCAST } from '../../../packages/server/src/events.ts'
import { LIGHT_REQUESTED } from '../../../packages/server/src/light.ts'
import { pyDict, pySigned, type PyValue } from '../../../packages/server/src/python.ts'
import { PLAYER, type Plugin, type Registry } from '../../../packages/server/src/registry.ts'
import { shownArmourClass } from './armour-class.ts'
import { Bestiary } from './bestiary.ts'
import {
  CREATE_CHARACTER_INPUTS, CREATE_CHARACTER_OUTCOMES, createCharacter, creationFormState, memberFields, ROLL_SCORES,
  ROLL_SCORES_OUTCOMES, rollScoresCommand,
} from './character.ts'
import * as checks from './checks.ts'
import { initialData, type OseData } from './data.ts'
import { DEFAULT_ITEM_KIND, ITEM_KINDS } from './items.ts'
import * as combat from './combat.ts'
import * as doors from './doors.ts'
import * as dungeonTurn from './dungeon-turn.ts'
import * as encounters from './encounters.ts'
import { findEquipment, type EquipmentRow } from './equipment.ts'
import * as keptHp from './kept-hp.ts'
import * as levels from './levels.ts'
import * as light from './light.ts'
import { RULES } from './rule-index.ts'
import * as services from './services.ts'
import { readTable } from './tables.ts'
import * as thief from './thief-skills.ts'
import * as xp from './xp.ts'

export const COINS = pyDict([['cp', 'Copper'], ['sp', 'Silver'], ['ep', 'Electrum'], ['gp', 'Gold'], ['pp', 'Platinum']])

/** The OSE item kinds as the Referee guide lists them, each with its fields: "`weapon` (`damage`, `equipped`)". */
const ITEM_KIND_LIST = Object.entries(ITEM_KINDS)
  .map(([kind, { fields }]) => `\`${kind}\`${fields ? ` (${Object.keys(fields).map((field) => `\`${field}\``).join(', ')})` : ''}`)
  .join(', ')

export const REFEREE_GUIDE = `## Ruleset: Old-School Essentials (OSE)

Play in the spirit of OSE: a dangerous dungeon, scarce light, and choices with consequences.

### Maps and settlements

- The wandering check runs only on a map whose stocker is \`ose\`. Its settings and the dungeon level are the \`ose.*\` map facts.
- On a settlement, a move, a search and a listen pass no time, and no wandering check, rest warning or darkness comes. The engine refuses the one-turn rest there.
- A settlement offers a service through a feature of the kind \`inn\`, \`shop\` or \`temple\`, wherever the party stands on that map.
- Inn: the player rests for a day, or until healed, with the rest buttons, and the engine passes the days and heals the party. You cannot start this rest, so ask the player to. Take coins for the stay with \`edit\`.
- Shop: the player buys from the equipment list at list prices in the shop panel, and the engine moves the gold and the item. Haggling, a rare item and the sale of loot are your rulings, with \`edit\`.
- Temple: the player's button "Visit the temple" wakes you. Play the priests. The engine has no rule for what they do, so heal and take coins with \`edit\`.

### Exploring

- A step through a closed door rolls to force it, so propose no roll for a stuck door. A door that the party knows is locked needs your ruling.
- A successful search finds the secret doors and the door traps of the party's area. A step through a door with a hidden trap springs it, and you narrate the result.
- The player lights a torch or a lantern with the light line. When the player asks for it in the chat, light it with the change \`light\` of \`edit\`. Both use a torch or an oil flask, and in a fight the character's turn. With \`correction: true\` the change uses neither, for a light that was wrong or burned already. A new campaign starts with one unlit torch in the party gear. Mention the light source only when it goes out next turn or goes out, not every turn.
- For a long rest outside a settlement, such as a night in a camp, call \`pass_time\` with \`rest: true\`, then heal each character with \`edit\`, as \`ose.natural_healing\` says. Light burns through the rest, and the wandering checks run.
- The player rolls the thief skills from the character sheet of a thief. Propose \`ose.thief_skill\` when the story calls for one. The engine rolls against the chance of the thief's level, with no change for the situation. Rule on that yourself, for example when the victim of a pickpocket has a high level. A thief cannot judge an attempt to move silently, hide in shadows or hear noise, so only you get that roll, in a hidden line. Narrate what the thief notices, and never state the roll or its outcome. When an attempt to move silently or hide in shadows fails, the thief is noticed: decide what the others do.

### Encounters and fights

- For each encounter the engine rolls the distance, surprise and the reaction, and shows them on a card. Only a hostile group attacks by itself. Any other group, an unfriendly one too, stands in the area, and you play it from its reaction: it can talk, wait, bargain or leave. Let the player act before such a group attacks. Read \`ose.encounters\` and \`ose.monster_reactions\` before you rule on an evasion or a parley. Surprise lasts one round, so when the party talks or waits before a fight, pass one round with \`pass_time\` first.
- The \`ref\` of a monster token picks its stat block from the player's own books: give the name of the monster in the singular, for example "goblin". The engine rolls the number of a group that has no count. A hidden line at the start of a fight names each monster that fights with generic numbers, or with the stat block of a shorter name, such as a young dragon with that of the dragon. Rule on what makes it different, and change its hit points with \`edit\` when they differ.
- When talk fails, or when monsters that you placed attack, call \`ose-start_fight\` before you propose an attack. The player can start the fight too.
- When the monsters leave, remove their token. When the party walks away or flees, read \`ose.evasion\` and decide whether they follow. If they do, move their token after the party, also through a link, and call \`ose-start_fight\` when they catch it.
- In a fight, propose \`ose.attack\` and \`ose.special_action\` for the character that the player describes. The player ends the party's turn, withdraws or runs with buttons. The foes are the rows of \`combat.rows\` in the state.
- A plugin such as the FlexTale Simple AI runs the monsters. With none, the monsters in \`combat.plugins.ose.waiting\` wait for you: pick each action with \`ose-monster_action\`.
- In its turn a monster makes every attack of its stat block, and the engine rolls each one that has damage. An attack with no damage gets a card with no roll. You rule on it, and on every special ability, such as poison, a gaze or a breath weapon.
- With no light burning outside a settlement, each character attacks at ${pySigned(combat.DARKNESS_PENALTY)}, a house rule. Monsters attack as in the light.
- A group keeps its wounds after a fight, and the engine never heals a monster. \`ose.kept_hp\` in the state has the engine time when the fight ended. When time has passed since, decide from the circumstances whether the group recovered, for example a troll in an hour, or goblins with a shaman overnight. Say so with \`ose-monster_hp\` before the party meets the group again.

### Characters

- When the party is empty, help the player pick a class, a name and a short description, then call \`create_character\`. The player can roll the ability scores in the creation form, as often as they like: \`creation.roll.kept\` in the state holds the last roll, and \`creation.allowed\` the classes that it allows. \`create_character\` uses the kept scores, or rolls 3d6 in order when there are none. When that roll misses the minimums of the class, no character is made: the card lists the classes that the scores allow, and the next call uses those scores.
- The engine rolls the starting gold of a new character. The character starts with no gear, and the player buys it in a shop.
- Only the player types in a character that exists on paper, in the creation form. Correct its sheet with \`edit\`.
- A character's AC comes from the worn armour, the worn shield and Dexterity. Change it with a worn item, or with the change \`ac_modifier\` of \`edit\`.
- The item kinds are ${ITEM_KIND_LIST}. The \`ac\` of an armour is descending AC, also when the campaign uses ascending AC.
- The engine awards XP for each monster that dies in a fight and for the coins that a treasure roll finds. It shares the sum among the living characters when the party comes to a settlement from another map, and at the end of a session. Rule on the XP of anything else, and give each character its share with the change \`xp\` of \`edit\`: a monster that was outwitted, a monster that the award card names as one with no XP value, a gem that was sold, or treasure that you gave with \`edit\`.
- The player confirms each new level with the button "Level up", outside a fight. The engine rolls the hit points and sets the saving throws and THAC0, so leave the level and its hit points to that button.
- OSE has no dying rule in play: a character at 0 HP is dead. When no living character is left, the player sees an offer: a new character, or the end of the session. Neither is forced. Narrate the death, and play on if the player wants to, for example as the character's ghost, with narration and \`edit\`.
- When a new character joins, or when the player leaves the body behind, the dead one leaves the party, and the body and its gear stay as a body token where the character died. Work out with the player where and how the new character enters the story. If that is not where the party stands, put the party there with \`place_party\`.
`

export class OsePlugin implements Plugin {
  readonly name = 'ose'
  readonly kind = 'ruleset' as const
  /** The settings a new campaign starts with: both optional combat rules on. */
  readonly campaignSettings = { ose: pyDict(combat.OPTIONAL_RULES.map((rule) => [rule, 'on'] as const)) }
  private readonly dataDir: string
  private readonly rulesDir: string
  private readonly wandering: Record<string, PyValue> | null

  /**
   * `dataDir` holds `tables/ose/`, the committed monsters, the equipment list and the class levels, and `rulesDir` is the rules library.
   * `wandering` gives the defaults of the wandering map facts, or null for no checks.
   */
  constructor(dataDir: string, rulesDir: string, wandering: Record<string, PyValue> | null = dungeonTurn.DEFAULT_WANDERING) {
    this.dataDir = dataDir
    this.rulesDir = rulesDir
    this.wandering = wandering
  }

  register(registry: Registry): void {
    const classes = readTable<levels.ClassLevels>(this.dataDir, 'classes.json')
    const equipment = readTable<EquipmentRow[]>(this.dataDir, 'equipment.json')
    const thiefSkills = readTable<thief.ThiefSkill[]>(this.dataDir, 'thief-skills.json')
    const bestiary = new Bestiary(this.dataDir, this.rulesDir)
    registry.addRefereeGuide(REFEREE_GUIDE)
    registry.addRules(RULES)
    registry.addJudgmentCategory('ose.rules', 'Rules the OSE book leaves open')
    registry.addMemberFields(this, memberFields(thief.thiefSkillsField(thiefSkills)), {
      ac: (state, member, ctx) => shownArmourClass(combat.optionalRules(ctx), state, member),
      ...combat.attackFields(classes),
      saves: (_state, member) => levels.saves(member),
      hit_die: (_state, member) => levels.hitDie(member),
      next_level: (_state, member) => levels.nextLevelAt(classes, member),
      thief_skills: (_state, member) => thief.shownChances(thiefSkills, member),
    })
    registry.setCoins(this, COINS)
    registry.setItemKinds(this, ITEM_KINDS, DEFAULT_ITEM_KIND, (name) => findEquipment(equipment, name))
    registry.setStartingGear(this, ['Torch'])
    registry.setHighestLevel(this, levels.HIGHEST_LEVEL)
    registry.addCombatFields(this, combat.COMBAT_FIELDS)
    registry.setTimeUnits(this, pyDict(Object.entries(dungeonTurn.TIME_UNITS)))
    registry.setClock(this, dungeonTurn.clock)
    registry.setLightSources(this, [...light.lightSources(equipment).keys()], 'turn')
    for (const [key, fallback, description, min] of dungeonTurn.mapFacts(this.wandering)) {
      registry.addMapFact(this, key, fallback, description, min)
    }
    registry.addStateDefault('ose', initialData)
    const showShop = services.shopView(equipment)
    registry.addPlayerView('ose', (data, state) => {
      combat.hideStatBlocks(state)
      keptHp.hideHitPoints(data as OseData)
      encounters.hideOutcomeIndex(data as OseData)
      showShop(data, state)
    })
    registry.addProcedure('ose.create_character', createCharacter(classes), undefined, {
      label: 'Create a character', inputs: CREATE_CHARACTER_INPUTS, outcomes: CREATE_CHARACTER_OUTCOMES, rule: 'ose.creating_a_character',
    })
    registry.setCreationProcedure(this, 'ose.create_character', creationFormState)
    registry.addCommand(ROLL_SCORES, rollScoresCommand, [PLAYER])
    registry.addOutcomes(ROLL_SCORES, ROLL_SCORES_OUTCOMES, 'ose.creating_a_character')
    for (const name of ['ose.search', 'ose.listen']) {
      registry.addProcedure(name, dungeonTurn.ROLLS[name]!(this.dataDir), undefined, {
        label: dungeonTurn.PROCEDURE_LABELS[name], outcomes: dungeonTurn.OUTCOMES[name], rule: dungeonTurn.RULES[name],
      })
    }
    registry.addOutcomes('ose.wandering_check', dungeonTurn.OUTCOMES['ose.wandering_check']!, 'ose.wandering_check')
    registry.addProcedure('ose.rest', dungeonTurn.rest, undefined, { label: dungeonTurn.PROCEDURE_LABELS['ose.rest'] })
    registry.addEvent(dungeonTurn.DARKNESS, BROADCAST, 'No light source burns after a turn outside a settlement, so the party is in darkness.')
    registry.addEvent(dungeonTurn.REST_DUE, BROADCAST, 'The party went six dungeon turns without a rest, so it must rest.')
    registry.addTrigger('time_passed', dungeonTurn.restCounterTrigger)
    registry.addTrigger('time_passed', dungeonTurn.darknessTrigger)
    registry.addTrigger('moved', dungeonTurn.moveTrigger)
    registry.addStocker(this, { time_passed: dungeonTurn.wanderingTrigger(this.dataDir) })
    registry.addResponder(LIGHT_REQUESTED, light.lightResponder(equipment))
    checks.register(registry)
    thief.register(registry, thiefSkills)
    doors.register(registry, this)
    combat.register(registry, bestiary, classes)
    keptHp.register(registry)
    encounters.register(registry, this.dataDir, bestiary)
    xp.register(registry)
    levels.register(registry, classes)
    registry.addActionProvider(dungeonTurn.dungeonActions)
    services.register(registry, equipment)
  }
}
