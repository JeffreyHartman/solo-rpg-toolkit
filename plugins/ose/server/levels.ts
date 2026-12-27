/** The levels of the OSE classes (ADR 0023): the XP and the THAC0 of each level, in `<dataDir>/classes.json`. */
import { loads, pyPath, pyReadTextStrict } from '../../../packages/server/src/python.ts'
import type { Member } from '../../../packages/server/src/state.ts'

export interface ClassLevel {
  /** The XP that the level needs. */
  xp: number
  thac0: number
  /** The hit points that a high level adds in place of a roll of the hit die, with no CON modifier. */
  hit_points?: number
}

/** The levels of the class of `member`, from level 1, or null with no class. */
function classLevels(dataDir: string, member: Member): ClassLevel[] | null {
  if (member.class === undefined) return null
  const classes = loads(pyReadTextStrict(pyPath(dataDir, 'classes.json'))) as unknown as Record<string, ClassLevel[]>
  return classes[member.class as string]!
}

function levelOf(member: Member): number {
  return (member.level ?? 1) as number
}

/** The THAC0 of the class and the level of `member`, or null with no class. A level past the table keeps its last row. */
export function thac0(dataDir: string, member: Member): number | null {
  const levels = classLevels(dataDir, member)
  return levels && levels[Math.min(Math.max(levelOf(member), 1), levels.length) - 1]!.thac0
}
