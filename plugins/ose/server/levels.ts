/**
 * The levels of the OSE classes (ADR 0023): the XP, the THAC0 and the hit points of each level, in
 * `<dataDir>/classes.json`, and the player command `ose.level_up`, which gives a member the next level.
 */
import { CLASS_HIT_DICE, rollHitPoints, type Scores } from '../../../packages/server/src/character.ts'
import { combatOf } from '../../../packages/server/src/combat.ts'
import { living } from '../../../packages/server/src/death.ts'
import { IllegalActionError } from '../../../packages/server/src/errors.ts'
import { livingMember } from '../../../packages/server/src/party.ts'
import { loads, pyPath, pyReadTextStrict, pySigned } from '../../../packages/server/src/python.ts'
import { PLAYER, type ActionProvider, type CommandHandler, type Registry } from '../../../packages/server/src/registry.ts'
import type { DiceSource } from '../../../packages/server/src/rng.ts'
import { noRoll, type Member } from '../../../packages/server/src/state.ts'
import { deriveMember } from './character.ts'

const LEVEL_UP = 'ose.level_up'

export interface ClassLevel {
  /** The XP that the level needs. */
  xp: number
  thac0: number
  /** The hit points that a high level adds, in place of a roll of the hit die with the CON modifier. */
  hit_points?: number
}

export function register(registry: Registry, dataDir: string): void {
  registry.addCommand(LEVEL_UP, levelUp(dataDir), [PLAYER])
  registry.addOutcomes(LEVEL_UP, [{ id: 'gained', label: 'Level gained', tone: 'good' }], 'ose.gaining_levels')
  registry.addActionProvider(levelActions(dataDir))
}

/** The levels of the class of `member`, from level 1, or none with no class. */
function classLevels(dataDir: string, member: Member): ClassLevel[] {
  if (member.class === undefined) return []
  const classes = loads(pyReadTextStrict(pyPath(dataDir, 'classes.json'))) as unknown as Record<string, ClassLevel[]>
  return classes[member.class as string]!
}

const levelOf = (member: Member) => (member.level ?? 1) as number
const xpOf = (member: Member) => (member.xp ?? 0) as number

/** The level after the one of `member`, or undefined at the highest level of its class. */
function nextLevel(dataDir: string, member: Member): ClassLevel | undefined {
  return classLevels(dataDir, member)[levelOf(member)]
}

/** The THAC0 of the class and the level of `member`, or null with no class. A level past the table keeps its last row. */
export function thac0(dataDir: string, member: Member): number | null {
  const levels = classLevels(dataDir, member)
  return (levels[Math.max(levelOf(member), 1) - 1] ?? levels.at(-1))?.thac0 ?? null
}

/** The XP of the next level of `member`, as the character sheet shows it. */
export function nextLevelAt(dataDir: string, member: Member): string {
  return String(nextLevel(dataDir, member)?.xp ?? 'highest level')
}

/** `ose.level_up` `{member}`: a living member with the XP takes the next level, outside a fight. */
function levelUp(dataDir: string): CommandHandler {
  return (state, command, ctx) => {
    if (combatOf(state)) throw new IllegalActionError('nobody takes a level during a fight')
    const member = livingMember(state, command.member)
    const next = nextLevel(dataDir, member)
    if (next === undefined) throw new IllegalActionError(`${member.name} is at the highest level of the class`)
    const level = levelOf(member) + 1
    const missing = next.xp - xpOf(member)
    if (missing > 0) throw new IllegalActionError(`${member.name} needs ${missing} more XP for level ${level}`)
    const { gained, shown, ...roll } = gainedHitPoints(member, next, ctx.dice)
    const hp = member.hp!
    const before = `${hp.value}/${hp.max}`
    hp.max += gained
    hp.value += gained
    member.level = level
    deriveMember(member)
    return [{
      type: 'mechanics', procedure: LEVEL_UP, outcome: 'gained', ...roll,
      text: `${member.name} is now level ${level}. Hit points: ${shown}. ${before} becomes ${hp.value}/${hp.max}.`,
    }]
  }
}

/** The hit points that the level `next` gives `member`, how the card shows them, and the roll of the card. */
function gainedHitPoints(member: Member, next: ClassLevel, dice: DiceSource) {
  if (next.hit_points !== undefined) return { gained: next.hit_points, shown: `+${next.hit_points}`, ...noRoll() }
  const characterClass = member.class as string
  const { roll, modifier, total } = rollHitPoints(dice, characterClass, (member.abilities as Scores).CON!)
  const hitDie = CLASS_HIT_DICE[characterClass]!
  const added = modifier ? ` ${modifier < 0 ? '-' : '+'} ${Math.abs(modifier)}` : ''
  return {
    gained: total, shown: `1${hitDie}${added} = ${total}`, dice: hitDie, rolls: [roll], total,
    detail: `Hit points: ${hitDie} ${roll}, CON ${pySigned(modifier)}`,
  }
}

/** A "Level up" button for each living member with the XP of the next level, outside a fight. */
function levelActions(dataDir: string): ActionProvider {
  return (state) => combatOf(state) ? [] : living(state).flatMap((member) => {
    const next = nextLevel(dataDir, member)
    if (next === undefined || xpOf(member) < next.xp) return []
    return [{
      id: `${LEVEL_UP}:${member.id}`, label: `Level up ${member.name} to level ${levelOf(member) + 1}`, command: { type: LEVEL_UP, member: member.id },
    }]
  })
}
