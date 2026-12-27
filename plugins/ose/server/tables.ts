/** The committed OSE tables (ADR 0023). The plugin reads each one once, when it registers. */
import { memberLevel } from '../../../packages/server/src/party.ts'
import { loads, pyPath, pyReadTextStrict } from '../../../packages/server/src/python.ts'
import type { Member } from '../../../packages/server/src/state.ts'

export function readTable<T>(dataDir: string, file: string): T {
  return loads(pyReadTextStrict(pyPath(dataDir, file))) as unknown as T
}

/** The entry for the level of `member` in `levels`, which starts at level 1. A level past the table keeps its last entry. */
export function atLevel<T>(levels: readonly T[], member: Member): T {
  return levels[Math.min(Math.max(memberLevel(member), 1), levels.length) - 1]!
}
