/**
 * The OSE ruleset plugin, ported from `plugins/ose/__init__.py`: the dungeon turn, the turn cost of a step, ability
 * checks, saving throws, thief skills, stuck doors, character creation, levels, encounters, combat and the services of a
 * settlement.
 */
import { BROADCAST } from '../../../packages/server/src/events.ts'
import { LIGHT_REQUESTED } from '../../../packages/server/src/light.ts'
import { pyDict, type PyValue } from '../../../packages/server/src/python.ts'
import { PLAYER, type Plugin, type Registry } from '../../../packages/server/src/registry.ts'
import { shownArmorClass } from './armour-class.ts'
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

export const REFEREE_GUIDE = `## Ruleset: Old-School Essentials (OSE)

- Play in the spirit of OSE: a dangerous dungeon, scarce light, and choices with consequences.
- Move the party between areas only with the \`move\` engine tool, by area id, or through a link, such as a staircase, by link id.
- The dungeon level and the wandering check settings are map facts of each map: \`ose.dungeon_level\`, \`ose.wandering_table\`, \`ose.wandering_interval\`, \`ose.wandering_die\`, and \`ose.wandering_chance\`. The wandering check runs only on a map whose stocker is \`ose\`.
- Mark a town or another safe place as a settlement, with \`settlement\` of \`make_map\` or \`set_map\`. No dungeon turn and no wandering check runs there.
- In a settlement with a feature of the kind \`inn\`, the player rests for days with the rest buttons, and the engine passes the time and heals the party. You can take coins for the stay with \`edit\`. Outside a settlement, pass the time of a long rest with \`pass_time\` and heal with \`edit\`.
- In a settlement with a feature of the kind \`shop\`, the player buys the gear of the equipment list at list prices in the shop panel, and the engine moves the gold and the item. Anything else, such as haggling, a rare item or selling loot, is your ruling with \`edit\`.
- In a settlement with a feature of the kind \`temple\`, the player can visit the temple with a button, which wakes you. Play its priests. The engine has no rule for what they do: heal with \`edit\` and take coins for it with \`edit\`, by your own ruling.
- A step through a closed door rolls to force it on its own, so do not propose a roll for a stuck door. A door the party knows is locked needs your ruling.
- A successful Search finds the hidden secret doors and door traps of the party area on its own. A step through a door with a hidden trap springs it on its own, and you narrate the result.
- For each encounter the engine rolls the distance, surprise and the reaction, and shows them on a card. A hostile group attacks by itself. Any other group stands in the area, and you play it from its reaction: it can talk, wait, bargain or leave. Read the encounter rules with \`read_rule\` (\`ose.encounters\`, \`ose.monster_reactions\`) before you rule on an evasion or a parley. Surprise lasts one round, so when the party talks or waits before a fight, pass one round with \`pass_time\` first.
- The engine takes the stat block of a monster, and the number of a group with no count, from the player's own books. The \`ref\` of a monster token picks the stat block: give it the name of the monster in the singular, for example "goblin". A hidden line at the start of a fight names each monster that has no stat block and fights with generic numbers. Rule on what makes it different.
- In its turn a monster makes every attack of its stat block, and the engine rolls each one that has damage. An attack with no damage gets a card with no roll, and you rule on it.
- The engine rolls no special ability of a monster, such as poison, a gaze or a breath weapon. Those are yours to rule.
- When talk fails, or when monsters that you placed with the token tool attack, call \`ose-start_fight\` with their token ids and the side that attacks before you propose any attack. The player can start the fight too. When the monsters leave, remove their token, which ends the encounter. When the party walks away from them, decide whether they follow, and move or remove the token. When they follow through a link, move the same token with \`map\`, and never place a new one: removing the token ends the encounter. With no fight, the engine refuses \`ose.attack\` and \`ose.special_action\`.
- In its phase of a fight the player can end the party's turn with a button: each member who has not acted holds. The player can also withdraw or run through an open way out, with a button. The engine rolls the attacks, ends the fight and moves the party. After the party flees, decide whether the monsters follow: move their token after the party and call \`ose-start_fight\`, or leave them where they are. Read \`ose.evasion\` before you rule on a pursuit.
- A group keeps its wounds after a fight. \`ose.kept_hp\` in the state has the hit points of each monster by token id, and the engine time when the fight ended. The engine never heals a monster. When time has passed since the fight, decide from the circumstances whether the group recovered, for example a troll in an hour, or goblins with a shaman overnight. Say so with \`ose-monster_hp\` before the party meets the group again. The player does not see it.
- In combat, propose the owner's \`ose.attack\` and \`ose.special_action\` for the character the player describes. The engine rolls initiative and attacks and applies all damage. With no light burning outside a settlement, the engine takes 4 from each character's attack roll, a house rule that monsters do not share. A plugin such as the FlexTale Simple AI runs the monsters; with none, the monsters in \`combat.plugins.ose.waiting\` wait for you to pick each action with \`ose-monster_action\`. Read \`combat\` in the state (each foe is a row of \`combat.rows\`) and narrate its events; never invent damage or hit points.
- The engine awards XP. It adds up the XP of each monster that dies in a fight and the value of the coins that a treasure roll finds, and shares the sum among the living characters when the party comes to a settlement from another map and at the end of a session. Never award these yourself. For anything else, such as a monster that was outwitted, a gem that was sold, or treasure that you gave with \`edit\`, rule on the XP and give each character its share with \`edit\` and change \`xp\`.
- The player rolls the thief skills from the character sheet of a thief. Propose \`ose.thief_skill\` when the story calls for one. The engine rolls against the chance of the thief's level, with no change for the situation: rule on that yourself, such as a victim above 5th level whose pocket is picked. A thief cannot judge an attempt to move silently, hide in shadows or hear noise, so only you get that roll, in a line that is hidden from the player. Narrate what the thief notices, and never state the roll or its outcome. When an attempt to move silently or hide in shadows fails, the thief is noticed: decide what the others do.
- The player confirms each new level with the button "Level up", outside a fight. The engine rolls the hit points and sets the saving throws and THAC0, so never raise a level or its hit points yourself.
- A character's AC comes from the worn armour, the worn shield and Dexterity. Change it with a worn item or with the AC modifier of the character sheet.
- The item kinds are \`item\`, \`weapon\` (\`damage\`, \`equipped\`), \`armour\` (\`ac\`, \`worn\`) and \`shield\` (\`bonus\`, \`worn\`).
- A new campaign starts with no light and one unlit torch in the party gear. The player lights a torch or a lantern with the light line, which uses a torch or an oil flask of the character or the party gear, and the character's turn in a fight. Use \`edit\` with change \`light\` only to correct the light: it uses no item and no turn. A torch burns 6 turns, a lantern 24. Mention the light source only when it goes out next turn or goes out, not every turn.
- When the party is empty, help the player pick a class, a name and a short description. The player can roll the ability scores in the creation form, as often as they like: \`creation.roll.kept\` in the state holds the last roll, and \`creation.allowed\` the classes that it allows. Then call \`create_character\` with the inputs \`class\`, \`character_name\` and \`description\`. It uses the kept scores, or rolls 3d6 in order when there are none. When that roll misses the class minimums, no character is made: the card lists the classes that the scores allow, and the next call uses those scores. Only the player types in a character that exists on paper, in the creation form: correct its sheet with \`edit\`. The engine also rolls the starting gold into the coins of the new character, so never add it yourself. The character starts with no gear.
- OSE has no dying rule in play: a character at 0 HP is dead, and the engine shows a death card and refuses procedures for the dead. When no living character is left, the player sees an offer: a new character, or the end of the session. Neither is forced. Narrate the death, and play on if the player wants to, for example as the character's ghost, with narration and \`edit\`. When a new character joins, or when the player leaves the body behind, the dead one leaves the party, and the body and its gear stay as a body token where the character died. Where and how the new character enters the story is open: work it out with the player, and if it is somewhere other than where the party stands, put the party there with \`place_party\`.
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
      ac: (state, member, ctx) => shownArmorClass(combat.optionalRules(ctx), state, member),
      thac0: (_state, member) => levels.thac0(classes, member),
      saves: (_state, member) => levels.saves(member),
      hit_die: (_state, member) => levels.hitDie(member),
      next_level: (_state, member) => levels.nextLevelAt(classes, member),
      thief_skills: (_state, member) => thief.shownChances(thiefSkills, member),
    })
    registry.setCoins(this, COINS)
    registry.setItemKinds(this, ITEM_KINDS, DEFAULT_ITEM_KIND, (name) => findEquipment(equipment, name))
    registry.setStartingGear(this, ['Torch'])
    registry.addCombatFields(this, combat.COMBAT_FIELDS)
    registry.setTimeUnits(this, pyDict(Object.entries(dungeonTurn.TIME_UNITS)))
    registry.setClock(this, dungeonTurn.clock)
    registry.setLightSources(this, [...light.lightSources(equipment).keys()], 'turn')
    for (const [key, fallback, description] of dungeonTurn.mapFacts(this.wandering)) {
      registry.addMapFact(this, key, fallback, description)
    }
    registry.addStateDefault('ose', initialData)
    const showShop = services.shopView(equipment)
    registry.addPlayerView('ose', (data, state) => {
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
    combat.register(registry, bestiary)
    keptHp.register(registry)
    encounters.register(registry, this.dataDir, bestiary)
    xp.register(registry)
    levels.register(registry, classes)
    registry.addActionProvider(dungeonTurn.dungeonActions)
    services.register(registry, equipment)
  }
}
