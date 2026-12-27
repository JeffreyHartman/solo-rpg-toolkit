/** The level of an OSE member: its THAC0, its saves, its hit die, the XP of the next level, and the player command `ose.level_up`, which gives it that level. */
import { CLASS_HIT_DICE, classSaves, rollHitPoints } from '../../../packages/server/src/character.ts'
import { combatOf } from '../../../packages/server/src/combat.ts'
import { living } from '../../../packages/server/src/death.ts'
import { IllegalActionError } from '../../../packages/server/src/errors.ts'
import { livingMember, memberLevel } from '../../../packages/server/src/party.ts'
import { pySigned, type PyDict } from '../../../packages/server/src/python.ts'
import { PLAYER, type ActionProvider, type CommandHandler, type Registry } from '../../../packages/server/src/registry.ts'
import type { DiceSource } from '../../../packages/server/src/rng.ts'
import { noRoll, type Member } from '../../../packages/server/src/state.ts'
import { oseMember } from './member.ts'
import { atLevel } from './tables.ts'

interface ClassLevel {
  /** The XP that the level needs. */
  xp: number
  thac0: number
  /** The hit points that a high level adds, in place of a roll of the hit die with the CON modifier. */
  hit_points?: number
}

/** Every level of each class, from level 1. */
export type ClassLevels = Record<string, ClassLevel[]>

/** The highest level that a class of the book reaches. */
export const HIGHEST_LEVEL = 14
const LEVEL_UP = 'ose.level_up'
/** The THAC0 of a member with no class, such as the one of the demo campaign. Every class has it at level 1. */
const CLASSLESS_THAC0 = 19

export function register(registry: Registry, classes: ClassLevels): void {
  registry.addCommand(LEVEL_UP, levelUp(classes), [PLAYER])
  registry.addOutcomes(LEVEL_UP, [{ id: 'gained', label: 'Level gained', tone: 'good' }], 'ose.gaining_levels')
  registry.addActionProvider(levelActions(classes))
}

const xpOf = (member: Member) => oseMember(member).xp ?? 0

/** The level after the one of `member`, or undefined at the highest level of its class and for a member with no class. */
function nextLevel(classes: ClassLevels, member: Member): ClassLevel | undefined {
  const { class: characterClass } = oseMember(member)
  return characterClass === undefined ? undefined : classes[characterClass]![memberLevel(member)]
}

/** The THAC0 of the class and the level of `member`. */
export function thac0Of(classes: ClassLevels, member: Member): number {
  const { class: characterClass } = oseMember(member)
  return characterClass === undefined ? CLASSLESS_THAC0 : atLevel(classes[characterClass]!, member).thac0
}

/** The saving throw targets of the class and the level of `member`, or null for a member with no class. */
export function saves(member: Member): PyDict<number> | null {
  const { class: characterClass } = oseMember(member)
  return characterClass === undefined ? null : classSaves(characterClass, memberLevel(member))
}

/** The hit die of the class of `member`, or null for a member with no class. */
export function hitDie(member: Member): string | null {
  const { class: characterClass } = oseMember(member)
  return characterClass === undefined ? null : CLASS_HIT_DICE[characterClass]!
}

/** The XP of the next level of `member`, as the character sheet shows it, or null for a member with no class. */
export function nextLevelAt(classes: ClassLevels, member: Member): string | null {
  return member.class === undefined ? null : String(nextLevel(classes, member)?.xp ?? 'highest level')
}

/** `ose.level_up` `{member}`: a living member with the XP takes the next level, outside a fight. */
function levelUp(classes: ClassLevels): CommandHandler {
  return (state, command, ctx) => {
    if (combatOf(state)) throw new IllegalActionError('nobody takes a level during a fight')
    const member = livingMember(state, command.member)
    const next = nextLevel(classes, member)
    if (next === undefined) throw new IllegalActionError(`${member.name} is at the highest level of the class`)
    const level = memberLevel(member) + 1
    const missing = next.xp - xpOf(member)
    if (missing > 0) throw new IllegalActionError(`${member.name} needs ${missing} more XP for level ${level}`)
    const { gained, shown, ...roll } = gainedHitPoints(member, next, ctx.dice)
    const hp = member.hp!
    const before = `${hp.value}/${hp.max}`
    hp.max += gained
    hp.value += gained
    member.level = level
    return [{
      type: 'mechanics', procedure: LEVEL_UP, outcome: 'gained', ...roll,
      text: `${member.name} is now level ${level}. Hit points: ${shown}. ${before} becomes ${hp.value}/${hp.max}.`,
    }]
  }
}

/** The hit points that the level `next` gives `member`, how the card shows them, and the roll of the card. */
function gainedHitPoints(member: Member, next: ClassLevel, dice: DiceSource) {
  if (next.hit_points !== undefined) return { gained: next.hit_points, shown: `+${next.hit_points}`, ...noRoll() }
  const { class: characterClass, abilities } = oseMember(member)
  const { roll, modifier, total } = rollHitPoints(dice, characterClass!, abilities!.CON!)
  const hitDie = CLASS_HIT_DICE[characterClass!]!
  const added = modifier ? ` ${modifier < 0 ? '-' : '+'} ${Math.abs(modifier)}` : ''
  return {
    gained: total, shown: `1${hitDie}${added} = ${total}`, dice: hitDie, rolls: [roll], total,
    detail: `Hit points: ${hitDie} ${roll}, CON ${pySigned(modifier)}`,
  }
}

/** A "Level up" button for each living member with the XP of the next level, outside a fight. */
function levelActions(classes: ClassLevels): ActionProvider {
  return (state) => combatOf(state) ? [] : living(state).flatMap((member) => {
    const next = nextLevel(classes, member)
    if (next === undefined || xpOf(member) < next.xp) return []
    return [{
      id: `${LEVEL_UP}:${member.id}`, label: `Level up ${member.name} to level ${memberLevel(member) + 1}`, command: { type: LEVEL_UP, member: member.id },
    }]
  })
}
