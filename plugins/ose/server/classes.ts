/** The levels of the OSE classes (ADR 0023), in `<dataDir>/classes.json`, and their lookup by class. */
import { loads, pyPath, pyReadTextStrict } from '../../../packages/server/src/python.ts'

export interface ClassLevel {
  /** The XP that the level needs. */
  xp: number
  thac0: number
  /** The hit points that a high level adds, in place of a roll of the hit die with the CON modifier. */
  hit_points?: number
}

/** Every level of `characterClass`, from level 1. */
export function classLevels(dataDir: string, characterClass: string): ClassLevel[] {
  return (loads(pyReadTextStrict(pyPath(dataDir, 'classes.json'))) as unknown as Record<string, ClassLevel[]>)[characterClass]!
}
