/**
 * OSE narrative combat, ported from `plugins/ose/combat.py`: side initiative, attack throws and damage, with no grid.
 *
 * The fight uses the engine's combat frame (`combat.ts`). Each row adds the columns of `COMBAT_FIELDS`: `hp`, a track,
 * and `status`, "alive", "dead" or "fled". A row is `out` once it is dead or fled. The data only OSE reads is in
 * `combat.plugins.ose`: `{phase, next, acted, waiting, stats, withdrawal?}`. `phase` is the side that acts, "party" or
 * "monsters", and `next` the side that acts after it in the round, or null. `stats` maps a row id to
 * `{ac, thac0, attacks, generic, xp}`.
 *
 * A fight starts against a monster token: the token of a hostile encounter (`encounters.ts`), or the tokens that the
 * player or the Referee names in `ose.start_fight`. During a fight, the group of the token joins it. When one side is
 * surprised, the other side has round 1 alone. Every other round starts with initiative.
 *
 * The party's phase ends when each standing member has acted, or when the player ends it (`ose.hold`). In its phase the
 * party can also leave the fight through an open way out (`ose.withdraw`, `ose.run`). The fight then ends as
 * `fled`, and the party takes the step. The monsters that are left keep their token, its count, their encounter record
 * and their hit points (`kept-hp.ts`), so a later fight rolls hit points only for a monster that is new in the group.
 *
 * The bestiary (`bestiary.ts`) gives the stat block and the count of a group. Of a monster with no stat block it gives that
 * of a shorter name in its name, or else the generic one, and a hidden event tells the Referee.
 *
 * This module fires `monster_turn` for each living monster, which waits in `combat.plugins.ose.waiting` until its
 * `monster_decision` comes, and it answers `monster_decision`. A plugin that answers `monster_turn` (the FlexTale
 * Simple AI) decides. When none does, the engine wakes the Referee, which picks each one's action with the
 * `ose.monster_action` command (ADR 0004).
 */
import type { Action, Track } from '@solo-rpg/shared/protocol'
import * as frame from '../../../packages/server/src/combat.ts'
import type { Combat, Row } from '../../../packages/server/src/combat.ts'
import { editCard } from '../../../packages/server/src/commands/edits.ts'
import { step, takeLink } from '../../../packages/server/src/commands/moves.ts'
import { MEMBER_DIED } from '../../../packages/server/src/death.ts'
import { destinationName, linkTimeNote, openWays, wayKey, type Way, type WayKey } from '../../../packages/server/src/doors.ts'
import { IllegalActionError } from '../../../packages/server/src/errors.ts'
import type { FieldSpecData } from '../../../packages/server/src/fields.ts'
import { inDarkness } from '../../../packages/server/src/light.ts'
import { findToken, knownExits, partyArea, tokensIn } from '../../../packages/server/src/mapstate.ts'
import { hitPoints, isDead, livingMember, member as partyMember, monsterLabel, setHitPoints, standing } from '../../../packages/server/src/party.ts'
import { pyDict, pyEquals, pyList, pyOr, pyRepr, pySigned, pyStr, pyStrip, truthy, type PyDict, type PyValue } from '../../../packages/server/src/python.ts'
import { BROADCAST, type EngineEvent } from '../../../packages/server/src/events.ts'
import {
  ACTORS, AUTO, CONFIRM, PLAYER, REFEREE, type CommandContext, type CommandHandler, type CommandTool, type Registry, type DerivedField, type Responder, type Target,
  type TargetSource, type Trigger,
} from '../../../packages/server/src/registry.ts'
import type { DiceSource } from '../../../packages/server/src/rng.ts'
import { noRoll, wake, type Event, type Member, type State, type Token } from '../../../packages/server/src/state.ts'
import { timeOf } from '../../../packages/server/src/time.ts'
import { plural } from '../../../packages/server/src/words.ts'
import { armourClass, ascending } from './armour-class.ts'
import { rollAmount, type Attack, type Bestiary, type MonsterGroup } from './bestiary.ts'
import { ASCENDING_AC, ASCENDING_SUM, encounterOf } from './data.ts'
import { TIME_UNITS } from './dungeon-turn.ts'
import { equippedWeapon } from './items.ts'
import { keepHitPoints, takeHitPoints } from './kept-hp.ts'
import { thac0Of, type ClassLevels } from './levels.ts'
import { memberModifier } from './member.ts'
import { earnMonster } from './xp.ts'

type Side = 'party' | 'monsters'

/** What OSE keeps in `combat.plugins.ose`. */
interface OseData {
  phase: string
  next: string | null
  acted: string[]
  waiting: string[]
  stats: PyDict<{ ac: number; thac0: number; attacks: Attack[]; generic: boolean; xp: number | null }>
  /** The way that a party that withdraws takes, at the end of round `round`. */
  withdrawal?: { way: WayKey; round: number }
}

export const VARIABLE_WEAPON_DAMAGE = 'variable_weapon_damage'
/** The optional rules a campaign can choose. Each is a campaign setting in section `ose`, "on" or "off". */
export const OPTIONAL_RULES = [ASCENDING_AC, VARIABLE_WEAPON_DAMAGE] as const
export const RULE_LABELS: Readonly<Record<string, string>> = {
  [ASCENDING_AC]: 'Ascending Armour Class', [VARIABLE_WEAPON_DAMAGE]: 'Variable Weapon Damage',
}
export const DEFAULT_DAMAGE = '1d6'
const GENERIC_MONSTER = 'ose.generic_monster'
const BORROWED_STATS = 'ose.borrowed_stats'
const MONSTERS_DONE = 'ose.monsters_done'
const PHASE_CHANGED = 'ose.phase_changed'
const WITHDRAWAL_BLOCKED = 'ose.withdrawal_blocked'
const FIGHT_IN_DARKNESS = 'ose.fight_in_darkness'
const ROUND_SECONDS = TIME_UNITS.round!.seconds
/** The outcomes of an attack throw, from the attacker's side. A monster's card turns the tone round for the party. */
const ATTACK_OUTCOMES = [{ id: 'hit', label: 'Hit', tone: 'good' }, { id: 'miss', label: 'Miss', tone: 'bad' }]
/** An attack of a monster with no damage dice, such as a gaze, has no throw. */
const MONSTER_ATTACK_OUTCOMES = [...ATTACK_OUTCOMES, { id: 'referee', label: 'The Referee rules', tone: 'mixed' }]
const INITIATIVE_OUTCOMES = [
  { id: 'party', label: 'Party first', tone: 'good' },
  { id: 'monsters', label: 'Monsters first', tone: 'bad' },
  { id: 'tie', label: 'Tie', tone: 'mixed' },
]
/** Damage has one outcome. The card's tone says which side took it. */
const DAMAGE_OUTCOMES = [{ id: 'damage', label: 'Damage', tone: 'mixed' }]
const DEATH_OUTCOMES = [{ id: 'dead', label: 'Dead', tone: 'bad' }]
const PLUGIN = 'ose'
const STATUSES = ['alive', 'dead', 'fled']
/** The columns OSE adds to each combat row. */
export const COMBAT_FIELDS: PyDict<FieldSpecData> = pyDict<FieldSpecData>([
  ['hp', { type: 'track', label: 'HP', min: 0 }],
  ['status', { type: 'choice', label: 'Status', choices: STATUSES }],
])
const WITHDRAW_OUTCOMES = [{ id: 'withdraw', label: 'Withdraw', tone: 'mixed' }]
const RUN_OUTCOMES = [{ id: 'run', label: 'Run', tone: 'mixed' }]
/** What a monster adds to its attack throw against a party that runs. */
const RUN_BONUS = 2
/** What a member adds to its attack throw in the dark. A house rule: the OSE books give no number. */
export const DARKNESS_PENALTY = -4
const PHASE_LABELS: Readonly<Record<string, string>> = { party: 'party acts', monsters: 'monsters act' }

export function register(registry: Registry, bestiary: Bestiary, classes: ClassLevels): void {
  for (const rule of OPTIONAL_RULES) registry.addSetting('ose', rule, RULE_LABELS[rule]!, ['off', 'on'], 'off')
  registry.addProcedure('ose.initiative', initiative, AUTO, {
    label: 'Roll initiative', starters: [REFEREE], outcomes: INITIATIVE_OUTCOMES, rule: 'ose.initiative',
  })
  registry.addProcedure('ose.attack', attack(classes), CONFIRM, {
    label: 'Attack',
    target: true,
    inputs: pyDict([['member', { type: 'member', label: 'Attacker' }], ['monster', { type: 'string', label: 'Monster id' }]]),
    outcomes: ATTACK_OUTCOMES,
    rule: 'ose.attack_rolls',
    targetSource: attackTargetSource(classes),
  })
  registry.addOutcomes('ose.monster_attack', MONSTER_ATTACK_OUTCOMES, 'ose.attack_rolls')
  registry.addOutcomes('ose.damage', DAMAGE_OUTCOMES, 'ose.damage')
  registry.addOutcomes('ose.death', DEATH_OUTCOMES, 'ose.damage')
  registry.addOutcomes('ose.withdraw', WITHDRAW_OUTCOMES, 'ose.evasion')
  registry.addOutcomes('ose.run', RUN_OUTCOMES, 'ose.evasion')
  registry.addProcedure('ose.special_action', specialAction, CONFIRM, {
    label: 'Special action',
    inputs: pyDict([['member', { type: 'member', label: 'Character' }], ['description', { type: 'string', label: 'What the character does' }]]),
  })
  registry.addEvent(PHASE_CHANGED, BROADCAST, 'The side that acts in the round changed.')
  registry.addEvent(MONSTERS_DONE, BROADCAST, 'Every monster in the fight has acted this round.')
  registry.addEvent(GENERIC_MONSTER, BROADCAST, 'A monster with no stat block came into the fight with the generic one.')
  registry.addEvent(BORROWED_STATS, BROADCAST, 'A monster with no stat block came into the fight with that of a shorter name.')
  registry.addEvent('ose.monster_acted', BROADCAST, 'A monster did something with no mechanical effect.')
  registry.addEvent('ose.damage', BROADCAST, 'An attack dealt damage to a member or a monster.')
  registry.addEvent(WITHDRAWAL_BLOCKED, BROADCAST, 'The way of a withdrawal is no longer open, so the fight goes on.')
  registry.addEvent(FIGHT_IN_DARKNESS, BROADCAST, 'The members attack at a penalty from now on, because no light source burns.')
  registry.addEvent('ose.special_action', BROADCAST, 'A member tried an action that the Referee rules on.')
  registry.addEvent('ose.held', BROADCAST, "The party's turn ended before a member had acted.")
  registry.addTrigger(PHASE_CHANGED, phaseTrigger)
  registry.addCommand('ose.monster_action', monsterAction, [REFEREE], MONSTER_ACTION_TOOL)
  registry.addCommand('ose.start_fight', startFight(bestiary), ACTORS, START_FIGHT_TOOL)
  registry.addCommand('ose.hold', hold, [PLAYER])
  registry.addCommand('ose.withdraw', withdraw, [PLAYER])
  registry.addCommand('ose.run', run, [PLAYER])
  registry.addTrigger('combat_started', darkFight)
  registry.addTrigger('light_out', lastLightTrigger)
  registry.addTrigger('combat_ended', fledTrigger)
  registry.addTrigger('hp_changed', hpTrigger)
  registry.addTrigger(MONSTERS_DONE, monstersDoneTrigger)
  registry.addTrigger('round_ended', roundTrigger)
  registry.addResponder('monster_decision', decisionResponder)
  registry.addActionProvider(combatActions)
  registry.addActionProvider(leaveActions)
  registry.addActionProvider(startFightActions)
}

const MONSTER_ACTION_TOOL: CommandTool = {
  description:
    'Take the turn of a monster that waits for you, where the ruleset guide says, when no plugin runs the monsters. ' +
    '`kind` is attack (the id of the party member in `target`, from the state tool), flee, or other (pass target ""). ' +
    "`action` says what it does, and `reason` why. An attack makes every attack of the " +
    "stat block on the target, and the engine rolls them and the damage with the campaign's rules.",
  inputs: {
    type: 'object',
    properties: {
      monster: { type: 'string' }, kind: { type: 'string' }, action: { type: 'string' }, target: { type: 'string' }, reason: { type: 'string' },
    },
    required: ['monster', 'kind', 'action', 'target', 'reason'],
  },
  label: 'Acting for a monster',
}

const START_FIGHT_TOOL: CommandTool = {
  description:
    "Start a fight against monster tokens in the party's area, where the ruleset guide says: the monsters join the " +
    'combat frame, and the engine rolls initiative and the hit points of a group that has none kept. During a fight, the tokens join it. Place each ' +
    'token first with the token tool.',
  inputs: {
    type: 'object',
    properties: {
      tokens: {
        type: 'array', items: { type: 'string' },
        description: "Ids of monster tokens in the party's area, from the token tool or the state.",
      },
      attacker: { type: 'string', enum: ['party', 'monsters'], description: 'The side that attacks first in the story, which the log names.' },
      reason: { type: 'string', description: 'Why the fight starts.' },
    },
    required: ['tokens', 'attacker', 'reason'],
  },
  label: 'Starting a fight',
}

// Starting a fight

/**
 * `ose.start_fight`: the monster tokens of `tokens`, all in the party's area, start a fight or join it. The player gives
 * no `reason`, and the party attacks. The Referee's tool requires a `reason` and the side that attacks, `attacker`.
 */
function startFight(bestiary: Bestiary): CommandHandler {
  return (state, command, ctx) => {
    const reason = command.reason === undefined ? null : pyStrip(pyStr(command.reason))
    if (reason === '') throw new IllegalActionError('start_fight needs a reason')
    const attacker = reason === null ? 'party' : command.attacker
    if (attacker !== 'party' && attacker !== 'monsters') throw new IllegalActionError('the attacker must be party or monsters')
    const tokens = pyList(pyOr(command.tokens, [])).map((tokenId) => fightToken(state, tokenId))
    if (!tokens.length) throw new IllegalActionError('start_fight needs at least one monster token id in tokens')
    const events = tokens.flatMap((token) => joinFight(state, token, attacker, bestiary, ctx))
    if (reason === null) return events
    const first = events[0]!
    first.reason = reason
    first.text = `${pyStr(first.text)} Reason: ${reason}`
    return events
  }
}

function fightToken(state: State, tokenId: unknown) {
  const found = findToken(state, pyStr(pyOr(tokenId, '')))
  if (found === null || found[1].kind !== 'monster') throw new IllegalActionError(`no token ${pyRepr(tokenId)} is a monster token`)
  const token = found[1]
  if (token.area !== partyArea(state)) throw new IllegalActionError(`token ${pyRepr(token.id)} is not in the party's area`)
  if (fights(state, token)) throw new IllegalActionError(`token ${pyRepr(token.id)} is already in the fight`)
  return token
}

function fights(state: State, token: Token): boolean {
  const combat = frame.combatOf(state)
  return combat !== null && frame.groupRows(combat, token.id).length > 0
}

/** The attack on each monster token in the party's area that is not in a fight. */
function startFightActions(state: State): Action[] {
  return tokensIn(state, partyArea(state)).filter((token) => token.kind === 'monster' && !fights(state, token)).map((token) => ({
    id: `start_fight:${token.id}`,
    label: `Attack the ${token.label}`,
    command: { type: 'ose.start_fight', tokens: [token.id] },
  }))
}

/**
 * The group of the monster token `token` starts a fight or joins it. The text of its encounter, or else the token's `ref`,
 * picks the stat block when it names a monster of the bestiary, and the token's label gives the count. A count that is rolled here goes into the label, so that the
 * group keeps it for a later fight.
 */
export function joinFight(state: State, token: Token, attacker: Side, bestiary: Bestiary, ctx: CommandContext): Event[] {
  const group = bestiary.group(token.label!, ctx.dice, encounterOf(state, token.id)?.monsters ?? token.ref)
  let combat = frame.combatOf(state)
  const started = combat === null
  if (combat === null) {
    combat = frame.start(state, PHASE_LABELS.party)
    const data = ose(combat)
    data.phase = 'party'
    data.next = null
    data.acted = []
    data.waiting = []
    data.stats = pyDict()
  }
  const rows = monsters(combat, group, token.id, takeHitPoints(state, token.id), ctx)
  const names = rows.map((m) => `${m.name} (${hitPoints(m)} HP)`).join(', ')
  const attack = attacker === 'party' ? 'The party attacks.' : 'The monsters attack.'
  const told: Event[] = []
  if (group.rolled) told.push(frame.tokenLabel(token.id, groupLabel(group.name, group.count), `Number appearing: ${group.count}.`))
  if (group.generic) told.push({ type: GENERIC_MONSTER, name: group.name, hidden: true, text: `No stat block for "${group.name}": it fights with generic numbers.` })
  if (group.longerName !== null) told.push({ type: BORROWED_STATS, name: group.longerName, hidden: true, text: `No stat block for "${group.longerName}": it fights with that of "${group.name}".` })
  if (!started) return [{ type: 'combat_joined', rows, text: `${attack} The fight now includes ${names}.` }, ...told]
  return [{ type: 'combat_started', rows, text: `${attack} Combat begins against ${names}.` }, ...told, ...firstRound(state, token, ctx)]
}

/** The `ref` and the label of the token of the monster group that `text` names. */
export function groupToken(text: string, bestiary: Bestiary, dice: DiceSource): { ref: string; label: string } {
  const { name, count } = bestiary.group(text, dice)
  return { ref: name, label: groupLabel(name, count) }
}

/** The label of a group token, for example "goblin" or "3 goblins". */
function groupLabel(name: string, count: number): string {
  return count === 1 ? name : `${count} ${groupName(name)}`
}

/** The plural of `name`. The name of a monster with no stat block is as the text gave it, and can be in the plural. */
function groupName(name: string): string {
  return name.endsWith('s') ? name : plural(name)
}

function ose(combat: Combat): OseData {
  return frame.pluginData(combat, PLUGIN) as unknown as OseData
}

/** Take the stat blocks out of the player's copy of the fight. */
export function hideStatBlocks(shown: State): void {
  const combat = frame.combatOf(shown)
  if (combat !== null) delete frame.pluginData(combat, PLUGIN).stats
}

/**
 * Add a row and a stat block for each monster of the group, all in the group of `token`. The first ones have the hit
 * points of `kept`, and the engine rolls those of the rest.
 */
function monsters(
  combat: Combat, { name, stats, generic, count }: MonsterGroup, token: string, kept: Track[], ctx: CommandContext,
): Row[] {
  const { hitPoints: amount, ac, thac0, attacks, xp } = stats
  return Array.from({ length: count }, (_, i) => {
    const hp = kept[i] ?? monsterHitPoints(amount, ctx.dice)
    const row = frame.addRow(combat, name, token, { hp, status: 'alive' })
    ose(combat).stats[row.id] = { ac, thac0, attacks, generic, xp }
    return row
  })
}

function monsterHitPoints(amount: string, dice: DiceSource): Track {
  const hp = Math.max(1, rollAmount(amount, dice).total)
  return { value: hp, max: hp }
}

/** The line that names the darkness penalty, when the party is in a fight in the dark. */
const darkFight = (state: State): Event[] =>
  frame.combatOf(state) !== null && inDarkness(state)
    ? [{ type: FIGHT_IN_DARKNESS, text: `The party fights in darkness: ${pySigned(DARKNESS_PENALTY)} to hit (house rule).` }]
    : []

const lastLightTrigger: Trigger<EngineEvent<'light_out'>> = (state, { left }) => (left === 0 ? darkFight(state) : [])

// Initiative and phases

/** Roll a d6 for each side. The higher side acts first. A tie is rolled again. */
export const initiative: CommandHandler = (state, _command, ctx) => {
  requireCombat(state)
  return rollInitiative(state, ctx)
}

/** Round 1: the side that is not surprised acts alone. With no such side, initiative decides. */
function firstRound(state: State, token: Token, ctx: CommandContext): Event[] {
  const surprised = surprisedSide(state, token.id)
  if (surprised === null) return rollInitiative(state, ctx)
  const combat = state.combat as Combat
  const [alone, text] = surprised === 'party'
    ? ['monsters', 'The party is surprised. The monsters act first, alone.']
    : ['party', 'The monsters are surprised. The party acts first, alone.']
  return [frame.beginRound(combat), { ...startPhase(combat, alone, null), text }]
}

/**
 * The one side that is surprised in a fight that starts now against the token `tokenId`, or null. Surprise ends once
 * engine time passes.
 */
function surprisedSide(state: State, tokenId: string): Side | null {
  const record = encounterOf(state, tokenId)
  if (record === null || record.time !== timeOf(state) || record.surprise.party === record.surprise.monsters) return null
  return record.surprise.party ? 'party' : 'monsters'
}

function rollInitiative(state: State, ctx: CommandContext): Event[] {
  const combat = state.combat as Combat
  const events = [frame.beginRound(combat)]
  let card: Event
  do {
    card = initiativeCard(combat.round, ctx)
    events.push(card)
  } while (card.outcome === 'tie')
  return [...events, card.outcome === 'party' ? startPhase(combat, 'party', 'monsters') : startPhase(combat, 'monsters', 'party')]
}

function initiativeCard(round: number, ctx: CommandContext): Event {
  const party = ctx.dice.roll(1, 6)
  const monsters = ctx.dice.roll(1, 6)
  let [outcome, result] = ['tie', 'Tie.']
  if (party > monsters) [outcome, result] = ['party', 'The party act first.']
  if (monsters > party) [outcome, result] = ['monsters', 'The monsters act first.']
  return {
    type: 'mechanics', procedure: 'ose.initiative', dice: 'd6', rolls: [party, monsters], total: party, outcome,
    detail: `d6 for each side: party ${party}, monsters ${monsters}`,
    text: `Round ${round} initiative: party ${party}, monsters ${monsters}. ${result}`,
  }
}

/** The monsters' side: each living monster waits for its `monster_decision`. */
const phaseTrigger: Trigger = (state, event) => {
  const combat = frame.combatOf(state)
  if (combat === null || event.phase !== 'monsters') return []
  const living = frame.inFight(combat)
  ose(combat).waiting = living.map((m) => m.id)
  return living.map((m) => ({ type: 'monster_turn', monster: m.id, text: `${monsterLabel(m)} acts.` }))
}

/**
 * The Referee's choice for a waiting monster: `kind` attack (at `target`), flee, or other.
 *
 * The `monster_decision` responder resolves it, so an attack rolls with the engine's dice and the campaign's attack
 * rules.
 */
export const monsterAction: CommandHandler = (state, command) => {
  const combat = requireCombat(state)
  const monsterId = pyStr(pyOr(command.monster, ''))
  if (!waitingOf(ose(combat)).includes(monsterId)) {
    throw new IllegalActionError(`monster '${monsterId}' is not waiting for the Referee to act`)
  }
  const monster = liveMonster(combat, monsterId)
  const reason = pyStrip(pyStr(pyOr(command.reason, '')))
  if (!reason) throw new IllegalActionError('a monster action needs a reason')
  const kind = command.kind
  if (kind !== 'attack' && kind !== 'flee' && kind !== 'other') {
    throw new IllegalActionError(`kind must be attack, flee or other, got ${pyRepr(kind)}`)
  }
  const action = pyStrip(pyStr(pyOr(command.action, ''))) || kind
  const target = kind === 'attack' ? pyStr(pyOr(command.target, '')) : null
  const who = monsterLabel(monster)
  let did: string
  if (target !== null) {
    const member = livingMember(state, target)
    if (hitPoints(member, 1) <= 0) throw new IllegalActionError(`${member.name} is down`)
    did = `${who} attacks ${member.name}: ${action}`
  } else {
    did = `${who} ${kind === 'flee' ? 'flees' : 'acts'}: ${action}`
  }
  const decision: Event = { type: 'monster_decision', monster: monsterId, kind, action, target, text: `${who} chooses: ${action}.` }
  return [editCard(did, reason), decision]
}

/** `ose.monsters_done` once no living monster waits for its decision. */
function waitingDone(combat: Combat): Event[] {
  const data = ose(combat)
  const alive = new Set(frame.inFight(combat).map((m) => m.id))
  data.waiting = waitingOf(data).filter((m) => alive.has(m))
  if (data.phase !== 'monsters' || data.waiting.length) return []
  return [monstersDone()]
}

/** Python's `data.get("waiting", [])`: a frame that another plugin or a test wrote can lack the key. */
function waitingOf(data: OseData): string[] {
  return Object.hasOwn(data, 'waiting') ? data.waiting : []
}

function monstersDone(): Event {
  return { type: MONSTERS_DONE, text: 'The monsters have acted.' }
}

/** An edit that takes a member or a monster to 0 HP drops it, as damage does. */
const hpTrigger: Trigger = (state, event, ctx) => {
  if ((event.hp as number) > 0) return []
  if (event.side === 'member') {
    const member = partyMember(state, event.who)
    if (isDead(member)) return []
    const died = deathEvents(member, 'a Referee edit')
    const combat = frame.combatOf(state)
    return combat === null ? died : [...died, ...afterDrop(state, combat, ctx)]
  }
  const combat = frame.combatOf(state)
  if (combat === null) return []
  return [...slay(state, liveMonster(combat, event.who as string)), ...afterDrop(state, combat, ctx)]
}

/** The end of the fight, or the end of the monsters' side once no monster waits, after a member or monster drops. */
function afterDrop(state: State, combat: Combat, ctx: CommandContext): Event[] {
  const waited = waitingOf(ose(combat)).length > 0
  const ended = endIfOver(state, ctx)
  if (ended.length || !waited) return ended
  return waitingDone(combat)
}

const monstersDoneTrigger: Trigger = (state) => {
  const combat = frame.combatOf(state)
  return combat === null ? [] : [sideDone(combat)]
}

/**
 * The end of a round passes one round of engine time, then rolls the next initiative, or it ends the fight for a party
 * that withdraws at the end of this round. The closing round of any other fight has no frame left, and `endIfOver` passes
 * its time after the fight ends.
 */
const roundTrigger: Trigger = (state, _event, ctx) => {
  const combat = frame.combatOf(state)
  if (combat === null) return []
  const { withdrawal } = ose(combat)
  if (withdrawal?.round !== combat.round) return [ctx.passTime(state, ROUND_SECONDS), ...rollInitiative(state, ctx)]
  const way = openWayOut(state, withdrawal.way)
  if (way) return endFight(state, 'fled', way)
  delete ose(combat).withdrawal
  const blocked = { type: WITHDRAWAL_BLOCKED, text: 'The way out is no longer open. The fight goes on.' }
  return [blocked, ctx.passTime(state, ROUND_SECONDS), ...rollInitiative(state, ctx)]
}

/** Start the phase of side `phase` with nobody acted and nobody waiting. `next` acts after it, or the round ends. */
function startPhase(combat: Combat, phase: string, next: string | null): Event {
  const data = ose(combat)
  data.phase = phase
  data.next = next
  data.acted = []
  data.waiting = []
  combat.phase_label = PHASE_LABELS[phase]!
  return { type: PHASE_CHANGED, phase, round: combat.round, text: `Round ${combat.round}: ${phase} act.` }
}

/** The event after the acting side finishes: the next side's phase, or the end of the round. */
function sideDone(combat: Combat): Event {
  const { next } = ose(combat)
  return next ? startPhase(combat, next, null) : roundEnded(combat)
}

function roundEnded(combat: Combat): Event {
  return { type: 'round_ended', round: combat.round, text: `Round ${combat.round} ends.` }
}

// The party's actions

/**
 * A melee attack throw: d20 plus the `throwModifiers` at or over THAC0 minus the target's AC. A natural 20 hits and a 1
 * misses.
 */
const attack = (classes: ClassLevels): CommandHandler => (state, command, ctx) => {
  const combat = requirePartyTurn(state)
  const inputs = command.inputs as Record<string, string>
  const target = command.target as Target
  const member = readyMember(state, combat, inputs.member!)
  const monster = liveMonster(combat, inputs.monster!)
  const modifiers = throwModifiers(state, member)
  const thac0 = thac0Of(classes, member)
  const rules = optionalRules(ctx)
  const throw_ = attackThrow(rules, thac0, stats(combat, monster).ac, modifiers.total, ctx)
  const { natural, total } = throw_
  const result = throw_.hit ? 'Hit' : 'Miss'
  const bonus = attackBonus(rules, thac0)
  const parts = [String(natural)]
  if (bonus) parts.push(`attack bonus ${pySigned(bonus)}`)
  parts.push(...modifiers.named)
  const shown = parts.length > 1 ? ` (${parts.join(', ')})` : ''
  const card = mechanicsCard(
    'ose.attack', 'd20', [natural], total, throw_.hit ? 'hit' : 'miss', attackRule(rules),
    `d20 ${parts.join(', ')} = ${total} vs ${target.value}`,
    `${member.name} attacks ${monsterLabel(monster)}: rolled ${total}${shown}, needs ${target.value}. ${result}.`,
  )
  card.target = { compare: '>=' }
  card.ranges = throwRanges(target.value)
  card.attacker = member.name
  card.defender = monsterLabel(monster)
  if (natural === 1 || natural === 20) card.flags = [`natural ${natural}`]
  const events: Event[] = [card]
  if (throw_.hit) {
    const [notation, usedDefaultDie] = weaponDamage(rules, state, member)
    events.push(...damage(state, monster, notation, ctx, 'monster', usedDefaultDie, attackAbility(member)))
  }
  events.push(...finishPartyAction(state, combat, member, ctx))
  return events
}

/** A non-attack action that takes the member's turn. Any effect runs through other procedures. */
export const specialAction: CommandHandler = (state, command, ctx) => {
  const combat = requirePartyTurn(state)
  const inputs = command.inputs as Record<string, string>
  const member = readyMember(state, combat, inputs.member!)
  const what = inputs.description
  const event: Event = { type: 'ose.special_action', member: member.id, description: what, text: `${member.name}: ${what}` }
  const ruling = wake(`${member.name} tries an action the Referee rules on: ${what}`)
  return [event, ruling, ...finishPartyAction(state, combat, member, ctx)]
}

/** The events of `act`, which takes the turn of the member `id` when a fight runs. */
export function takeMemberTurn(state: State, id: string, ctx: CommandContext, act: () => Event[]): Event[] {
  if (frame.combatOf(state) === null) return act()
  const combat = requirePartyTurn(state)
  const member = readyMember(state, combat, id)
  return [...act(), ...finishPartyAction(state, combat, member, ctx)]
}

/** `ose.hold`: the party's phase ends, and each member who has not acted does nothing in this round. */
const hold: CommandHandler = (state) => {
  const combat = requirePartyTurn(state)
  const events = readyMembers(state, combat).map((m): Event => ({ type: 'ose.held', member: m.id, text: `${m.name} holds.` }))
  return [...events, sideDone(combat)]
}

function finishPartyAction(state: State, combat: Combat, member: Member, ctx: CommandContext): Event[] {
  ose(combat).acted.push(member.id)
  const ended = endIfOver(state, ctx)
  if (ended.length) return ended
  return readyMembers(state, combat).length ? [] : [sideDone(combat)]
}

/** The standing members who have not acted in the party's phase. */
function readyMembers(state: State, combat: Combat): Member[] {
  return standing(state).filter((m) => !ose(combat).acted.includes(m.id))
}

const attackTargetSource = (classes: ClassLevels): TargetSource => (state, inputs, ctx) => {
  const combat = requireCombat(state)
  const ac = stats(combat, liveMonster(combat, inputs.monster as string)).ac
  const member = partyMember(state, inputs.member)
  return attackTarget(optionalRules(ctx), thac0Of(classes, member), ac, `AC ${ac}`, throwModifiers(state, member).named)
}

/** The optional rules the campaign settings turn on. A campaign with no setting uses none. */
export function optionalRules(ctx: CommandContext): Set<string> {
  return new Set(OPTIONAL_RULES.filter((rule) => ctx.settings.get('ose', rule, 'off') === 'on'))
}

/** The ability that modifies a member's attack and its modifier. Only melee exists, so always STR. */
export function attackAbility(member: Member): [string, number] {
  return ['STR', memberModifier(member, 'STR')]
}

/** What `member` adds to its attack throw: the sum, and the card text of each modifier that is not 0. */
function throwModifiers(state: State, member: Member): { total: number; named: string[] } {
  const ability = attackAbility(member)
  const named = [modifierText(ability)].filter(Boolean)
  if (!inDarkness(state)) return { total: ability[1], named }
  return { total: ability[1] + DARKNESS_PENALTY, named: [...named, `${pySigned(DARKNESS_PENALTY)}, darkness (house rule)`] }
}

/** `ability` as card text, for example "STR +1", or "" when there is no modifier. */
function modifierText(ability: [string, number] | null): string {
  return ability && ability[1] ? `${ability[0]} ${pySigned(ability[1])}` : ''
}

/** The attack bonus of an attacker with this THAC0: `ASCENDING_SUM` minus THAC0 under ascending AC, 0 otherwise. */
export function attackBonus(rules: Set<string>, thac0: number): number {
  return rules.has(ASCENDING_AC) ? ASCENDING_SUM - thac0 : 0
}

/** What the character sheet shows of the attack throw of a member: its attack bonus under ascending AC, and its THAC0 otherwise. */
export function attackFields(classes: ClassLevels): Record<'thac0' | 'attack_bonus', DerivedField> {
  return {
    thac0: (_state, member, ctx) => (optionalRules(ctx).has(ASCENDING_AC) ? null : thac0Of(classes, member)),
    attack_bonus: (_state, member, ctx) => {
      const rules = optionalRules(ctx)
      return rules.has(ASCENDING_AC) ? pySigned(attackBonus(rules, thac0Of(classes, member))) : null
    },
  }
}

/** The rule key an attack card cites: the ascending AC rule when the campaign uses it. */
export function attackRule(rules: Set<string>): string {
  return rules.has(ASCENDING_AC) ? 'ose.ascending_ac' : 'ose.attack_rolls'
}

/**
 * The number an attack throw must reach. Descending AC: THAC0 minus AC. Ascending AC: the ascending AC.
 *
 * `ac` is the defender's descending AC, as a stat block and `armourClass` give it. Any attacker can use
 * it, so a Referee-driven monster attack shares the rule. `defender` names the defender in the descending source text.
 * The ascending source names the bonus and the AC. `modifiers` is the card text of each modifier added to the roll,
 * which the source names. The target value never includes them.
 */
export function attackTarget(rules: Set<string>, thac0: number, ac: number, defender: string | null = null, modifiers: string[] = []): Target {
  const named = modifiers.map((text) => `, ${text}`).join('')
  if (rules.has(ASCENDING_AC)) {
    const bonus = attackBonus(rules, thac0)
    return { value: ascending(ac), source: `OSE attack throw, ascending AC: attack bonus ${pySigned(bonus)}${named} vs ascending AC ${ascending(ac)}` }
  }
  return { value: thac0 - ac, source: `OSE attack throw: THAC0 ${thac0}${named} vs ${defender || `AC ${ac}`}` }
}

export interface AttackThrow {
  natural: number
  total: number
  need: number
  hit: boolean
}

/**
 * Roll a d20 attack throw. `modifier` is the sum of the modifiers. A natural 20 hits and a natural 1 misses. `total`
 * includes the attack bonus under ascending AC.
 */
export function attackThrow(rules: Set<string>, thac0: number, ac: number, modifier: number, ctx: CommandContext): AttackThrow {
  const natural = ctx.dice.roll(1, 20)
  const total = natural + modifier + attackBonus(rules, thac0)
  const need = attackTarget(rules, thac0, ac).value
  return { natural, total, need, hit: natural === 20 || (natural !== 1 && total >= need) }
}

/**
 * The damage die of a character's attack and whether it is the default.
 *
 * Under variable weapon damage the die is the `damage` of the member's equipped weapon item. With no equipped weapon,
 * an empty damage, or without the rule, the attack uses `DEFAULT_DAMAGE`. The flag is true only when the rule asked
 * for a weapon die and none was found.
 */
export function weaponDamage(rules: Set<string>, state: State, member: Member): [string, boolean] {
  if (!rules.has(VARIABLE_WEAPON_DAMAGE)) return [DEFAULT_DAMAGE, false]
  const die = equippedWeapon(state, member.id)?.data.damage
  return typeof die === 'string' && die ? [die, false] : [DEFAULT_DAMAGE, true]
}

/** The actions of the party phase: each ready member against each monster in the fight, then the end of the party's turn. */
export function combatActions(state: State): Action[] {
  const combat = frame.combatOf(state)
  if (combat === null || ose(combat).phase !== 'party') return []
  const actions: Action[] = []
  for (const member of readyMembers(state, combat)) {
    for (const monster of frame.inFight(combat)) {
      actions.push({
        id: `attack:${member.id}:${monster.id}`,
        label: `${member.name} attacks ${monsterLabel(monster)} (${hitPoints(monster)} HP)`,
        command: { type: 'procedure', name: 'ose.attack', inputs: { member: member.id, monster: monster.id } },
      })
    }
  }
  actions.push({ id: 'hold', label: "End the party's turn", command: { type: 'ose.hold' } })
  return actions
}

// Leaving a fight

/**
 * `ose.withdraw` `{way}`: the fight goes on until each monster has had one more turn, then the party leaves through `way`,
 * the `wayKey` of an open way out.
 */
const withdraw: CommandHandler = (state, command) => {
  const combat = requirePartyTurn(state)
  const data = ose(combat)
  if (data.withdrawal) throw new IllegalActionError('the party already withdraws')
  const way = requireWay(state, command.way)
  const round = data.next === 'monsters' ? combat.round : combat.round + 1
  data.withdrawal = { way: wayKey(way), round }
  return [leaveCard('withdraw', `The party withdraws to ${destinationName(state, way, partyArea(state))} at the end of round ${round}.`)]
}

/**
 * `ose.run` `{way}`: each monster in the fight makes the first attack of its routine on a random standing member, at
 * `RUN_BONUS`, then the party leaves.
 */
const run: CommandHandler = (state, command, ctx) => {
  const combat = requirePartyTurn(state)
  const way = requireWay(state, command.way)
  const events = [leaveCard('run', `The party runs to ${destinationName(state, way, partyArea(state))}.`)]
  for (const monster of frame.inFight(combat)) {
    const targets = standing(state)
    if (!targets.length) break
    const target = targets[ctx.dice.roll(1, targets.length) - 1]!
    for (const first of stats(combat, monster).attacks.slice(0, 1)) events.push(...monsterAttack(state, combat, monster, first, target, ctx, true))
  }
  const ended = endIfOver(state, ctx)
  return ended.length ? [...events, ...ended] : [...events, roundEnded(combat), ...endFight(state, 'fled', way)]
}

/** The withdrawal through each open way out in the party phase, unless the party already withdraws, then the run. */
function leaveActions(state: State): Action[] {
  const combat = frame.combatOf(state)
  if (combat === null || ose(combat).phase !== 'party') return []
  const here = partyArea(state)
  const offer = (type: string, verb: string) => openWays(state, here).map((way) => {
    const key = wayKey(way)
    const exit = `${destinationName(state, way, here)}${linkTimeNote(way)}`
    return {
      id: `${type}:${Object.entries(key).flat().join(':')}`,
      label: `${verb} to ${exit}`,
      command: { type, way: key },
      group: { label: verb, entry: exit },
    }
  })
  return [...(ose(combat).withdrawal ? [] : offer('ose.withdraw', 'Withdraw')), ...offer('ose.run', 'Run')]
}

function requireWay(state: State, key: unknown): Way {
  const way = openWayOut(state, key)
  if (way === undefined) throw new IllegalActionError(`no open way ${pyRepr(key)} out of the party's area`)
  return way
}

/** The open way out of the party's area whose `wayKey` is `key`. */
function openWayOut(state: State, key: unknown): Way | undefined {
  return openWays(state, partyArea(state)).find((way) => pyEquals(wayKey(way), key as PyValue))
}

function leaveCard(outcome: 'withdraw' | 'run', text: string): Event {
  return { ...mechanicsCard(`ose.${outcome}`, '', [], 0, outcome, 'ose.evasion', '', text), total: null }
}

/**
 * The step of a party that fled. It waits for `combat_ended`, so that the deaths of the fight are in the area of the
 * fight. The closing round passes first, as after every fight.
 */
const fledTrigger: Trigger<EngineEvent<'combat_ended'>> = (state, { way }, ctx) => {
  if (way === undefined) return []
  const passed = ctx.passTime(state, ROUND_SECONDS)
  const stepped = 'link' in way ? takeLink(state, way.link, ctx.timeUnits) : stepAlong(state, way.connection)
  return [passed, ...stepped.map((event) => (event.type === 'moved' ? { ...event, fled: true } : event))]
}

function stepAlong(state: State, connection: string): Event[] {
  const [, far] = knownExits(state, partyArea(state)).find(([c]) => c.id === connection)!
  return step(state, far, [], undefined, connection)
}

// The monsters' actions

/** Resolve a monster's decision. The monsters' side ends when no monster is left waiting. */
const decisionResponder: Responder<EngineEvent<'monster_decision'>> = (state, event, ctx) => {
  const combat = frame.combatOf(state)
  if (combat === null) return []
  const monster = liveMonster(combat, event.monster)
  const data = ose(combat)
  data.waiting = waitingOf(data).filter((id) => id !== monster.id)
  const events = resolve(state, combat, monster, event, ctx)
  return frame.combatOf(state) === null ? events : [...events, ...waitingDone(combat)]
}

function resolve(state: State, combat: Combat, monster: Row, event: EngineEvent<'monster_decision'>, ctx: CommandContext): Event[] {
  if (event.kind === 'flee') {
    return [
      { type: 'monster_fled', monster: monster.id, text: `${monsterLabel(monster)} flees.` },
      ...drop(state, monster, 'fled'), ...endIfOver(state, ctx),
    ]
  }
  if (event.kind !== 'attack') {
    return [{ type: 'ose.monster_acted', monster: monster.id, action: event.action, text: `${monsterLabel(monster)}: ${event.action}.` }]
  }
  return [...monsterTurn(state, combat, monster, partyMember(state, event.target), ctx), ...endIfOver(state, ctx)]
}

/** Each attack of the routine of `monster` on `member`, until the member drops. */
function monsterTurn(state: State, combat: Combat, monster: Row, member: Member, ctx: CommandContext): Event[] {
  const { attacks } = stats(combat, monster)
  if (!attacks.length) return refereeAttack(monster, null, member)
  const events: Event[] = []
  for (const attack of attacks) {
    if (attack.damage === null) {
      if (standing(state).includes(member)) events.push(...refereeAttack(monster, attack.count === 1 ? attack.name : `${attack.count} × ${attack.name}`, member))
      continue
    }
    for (let made = 0; made < attack.count && standing(state).includes(member); made++) {
      events.push(...monsterAttack(state, combat, monster, attack, member, ctx))
    }
  }
  return events
}

/** One `attack` of `monster` on `member`, at `RUN_BONUS` when the party is `running`. With no damage dice, the Referee rules on it. */
function monsterAttack(state: State, combat: Combat, monster: Row, attack: Attack, member: Member, ctx: CommandContext, running = false): Event[] {
  if (attack.damage === null) return refereeAttack(monster, attack.name, member)
  const attacker = attackerName(monster, attack.name)
  const ac = armourClass(state, member)
  const rules = optionalRules(ctx)
  const block = stats(combat, monster)
  const throw_ = attackThrow(rules, block.thac0, ac, running ? RUN_BONUS : 0, ctx)
  const { natural, need, hit } = throw_
  const rolled = running ? `${natural}, ${pySigned(RUN_BONUS)}, running away` : String(natural)
  const result = hit ? 'Hit' : 'Miss'
  const card = mechanicsCard(
    'ose.monster_attack', 'd20', [natural], throw_.total, hit ? 'hit' : 'miss', attackRule(rules),
    `d20 ${rolled} = ${throw_.total} vs ${need}`,
    `${attacker} attacks ${member.name}: rolled ${throw_.total}${running ? ` (${rolled})` : ''}, needs ${need}. ${result}.`,
  )
  card.tone = hit ? 'bad' : 'good'
  card.ranges = throwRanges(need)
  card.attacker = attacker
  card.defender = member.name
  const target = attackTarget(rules, block.thac0, ac, `${member.name}'s AC ${ac}`)
  card.target = { value: target.value, source: target.source, compare: '>=' }
  if (natural === 1 || natural === 20) card.flags = [`natural ${natural}`]
  const events: Event[] = [card]
  if (hit) events.push(...damage(state, member, attack.damage, ctx, 'member'))
  return events
}

function attackerName(monster: Row, attack: string | null): string {
  return attack === null ? monsterLabel(monster) : `${monsterLabel(monster)}, ${attack}`
}

/** The card and the wake for `attack`, which has no damage dice, or is null for a monster with no attack in its stat block. */
function refereeAttack(monster: Row, attack: string | null, member: Member): Event[] {
  const attacker = attackerName(monster, attack)
  const what = attack === null ? `${attacker} has no listed attack` : `${attacker}, against ${member.name}`
  return [
    {
      type: 'mechanics', procedure: 'ose.monster_attack', outcome: 'referee', ...noRoll(), rule: 'ose.attack_rolls',
      attacker, defender: member.name, text: `${what}: the Referee rules on it.`,
    },
    wake(`${monsterLabel(monster)} attacks ${member.name} with ${attack ?? 'no listed attack'}, which the Referee rules on`),
  ]
}

// Damage and the end of the fight

/** Roll the amount `notation` plus the modifier of `ability`, at least 1 damage, and drop the victim at 0 HP. */
function damage(
  state: State, victim: Record<string, unknown>, notation: string, ctx: CommandContext, side: 'monster' | 'member',
  usedDefaultDie = false, ability: [string, number] | null = null,
): Event[] {
  const bonus = ability ? ability[1] : 0
  const rolled = rollAmount(notation, ctx.dice)
  const amount = Math.max(1, rolled.total + bonus)
  const hp = setHitPoints(victim, hitPoints(victim) - amount)
  const name = Object.hasOwn(victim, 'name') ? victim.name : null
  const id = victim.id
  const fallback = usedDefaultDie ? ', default die, no equipped weapon' : ''
  const label = side === 'monster' ? monsterLabel(victim) : pyStr(name)
  const named = modifierText(ability)
  const shown = rolled.dice ? ` (${notation}${ability && bonus ? `${pySigned(bonus)} ${ability[0]}` : ''}${fallback})` : ''
  const card = mechanicsCard(
    'ose.damage', rolled.dice, rolled.rolls, amount, 'damage', 'ose.damage',
    [notation, named, 'at least 1'].filter(Boolean).join(', '),
    `${label} takes ${amount} damage${shown}.`,
  )
  card.tone = side === 'monster' ? 'good' : 'bad'
  card.joins = true
  const events: Event[] = [
    card,
    { type: 'ose.damage', target: id, amount, hp, text: `${label} has ${hp} HP left.` },
  ]
  if (hp === 0) {
    if (side === 'monster') {
      events.push(...slay(state, victim as Row))
    } else if (!isDead(victim as Member)) {
      events.push(...deathEvents(victim as Member, `${pyStr(name)} took ${amount} damage`))
    }
  }
  return events
}

/**
 * OSE has no dying rule in play, so a character at 0 HP is dead: the death card, then the engine's `member_died`.
 * `cause` says what took the character to 0 HP.
 */
function deathEvents(member: Member, cause: string): Event[] {
  return [
    {
      ...mechanicsCard('ose.death', '', [], 0, 'dead', 'ose.damage', `${cause}; 0 HP is death`, `${member.name} drops to 0 HP and dies.`),
      total: null, member: member.id, flags: ['0 HP'],
    },
    { type: MEMBER_DIED, member: member.id, text: `${member.name} is dead.` },
  ]
}

/** The death of a monster, which earns the party its XP. */
function slay(state: State, monster: Row): Event[] {
  earnMonster(state, monster.name, stats(state.combat as Combat, monster).xp)
  return [{ type: 'monster_down', monster: monster.id, text: `${monsterLabel(monster)} is dead.` }, ...drop(state, monster, 'dead')]
}

/**
 * Take a monster out of the fight as `status`. The engine removes the token of a group that is all out. A group with
 * monsters left gets a new token label.
 */
function drop(state: State, monster: Row, status: string): Event[] {
  const combat = state.combat as Combat
  monster.status = status
  const events = frame.setOut(state, monster.id, `no ${monster.name} of the group is left in the fight`)
  const group = frame.groupRows(combat, monster.token)
  const record = encounterOf(state, monster.token!)
  if (record !== null && status === 'fled') record.fled = group.every((r) => r.status === 'fled') ? 'all' : 'some'
  const left = group.filter((r) => !truthy(r.out as PyValue))
  if (left.length && truthy(monster.token)) {
    const label = groupLabel(monster.name, left.length)
    events.push(frame.tokenLabel(monster.token!, label, `The group of ${groupName(monster.name)} is now ${label}.`))
  }
  return events
}

/**
 * Close the fight when no monster is in it (victory, or the flight of each monster) or no member is standing (defeat):
 * its round ends, the fight ends, then one round of engine time passes. A wandering encounter in that time starts a new
 * fight.
 */
function endIfOver(state: State, ctx: CommandContext): Event[] {
  const combat = state.combat as Combat
  let result: FightResult
  if (!standing(state).length) result = 'defeat'
  else if (!frame.inFight(combat).length) result = combat.rows.every((r) => r.status === 'fled') ? 'monsters_fled' : 'victory'
  else return []
  return [roundEnded(combat), ...endFight(state, result), wake(`the fight ends: ${resultText(result)}`), ctx.passTime(state, ROUND_SECONDS)]
}

type FightResult = EngineEvent<'combat_ended'>['result']

/** End the fight. A party that fled then leaves through `way` (`fledTrigger`). */
function endFight(state: State, result: FightResult, way?: Way): Event[] {
  keepHitPoints(state, state.combat as Combat)
  const removed = frame.end(state, `the fight ends: ${resultText(result)}`)
  return [...removed, { type: 'combat_ended', result, ...(way ? { way: wayKey(way) } : {}), text: `Combat ends: ${resultText(result)}.` }]
}

function resultText(result: FightResult): string {
  return result === 'monsters_fled' ? 'the monsters fled' : result
}

// Lookups

function requireCombat(state: State): Combat {
  const combat = Object.hasOwn(state, 'combat') ? state.combat : null
  if (combat === null || combat === undefined) throw new IllegalActionError('there is no combat')
  return combat as Combat
}

function requirePartyTurn(state: State): Combat {
  const combat = requireCombat(state)
  if (ose(combat).phase !== 'party') throw new IllegalActionError("it is not the party's turn in combat")
  return combat
}

function readyMember(state: State, combat: Combat, id: string): Member {
  const member = partyMember(state, id)
  if (hitPoints(member, 1) <= 0) throw new IllegalActionError(`${member.name} is down`)
  if (ose(combat).acted.includes(id)) throw new IllegalActionError(`${member.name} has already acted this round`)
  return member
}

/** The row of a monster still in the fight. */
function liveMonster(combat: Combat, monsterId: string): Row {
  const monster = frame.findRow(combat, monsterId)
  if (monster === null) throw new IllegalActionError(`no monster '${monsterId}' in this fight`)
  if (truthy(monster.out)) throw new IllegalActionError(`monster ${monsterId} is ${pyStr(pyOr(monster.status, 'out'))}`)
  return monster
}

function stats(combat: Combat, monster: Row) {
  return ose(combat).stats[monster.id]!
}

function mechanicsCard(procedure: string, dice: string, rolls: number[], total: number, outcome: string, rule: string, detail: string, text: string): Event {
  return { type: 'mechanics', procedure, outcome, dice, rolls, total, rule, detail, text }
}

/** The totals that hit and miss. A natural 20 or 1 overrides them, which the card flags. */
function throwRanges(need: number): Record<string, number | string>[] {
  return [{ outcome: 'hit', min: need }, { outcome: 'miss', max: need - 1 }]
}
