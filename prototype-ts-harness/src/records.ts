/** The vault paths of the records the markdown panel may show, ported from `records.record_paths`. */
import { readdirSync, realpathSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

/**
 * Each `.md` file of the vault, without `.md`, sorted. It skips hidden folders, `Sessions/Raw/`, the referee folder,
 * and any file or symlink that resolves outside the vault. A missing vault has no records.
 */
export function recordPaths(vault: string, referee: string): string[] {
  const root = safeRealpath(vault)
  if (root === null) return []
  const refereeRoot = safeRealpath(referee)
  const found = new Set<string>()
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.')) walk(path)
      } else if (entry.name.endsWith('.md')) {
        const target = safeRealpath(path)
        if (target && readable(root, refereeRoot, target)) found.add(relative(root, target).split(sep).join('/').slice(0, -3))
      }
    }
  }
  walk(root)
  // Python sorts by code point; JavaScript's default sort compares UTF-16 units, which agrees below U+10000.
  return [...found].sort()
}

function readable(root: string, referee: string | null, target: string): boolean {
  const inside = (folder: string) => target === folder || target.startsWith(folder + sep)
  if (!inside(root) || (referee !== null && inside(referee))) return false
  const parts = relative(root, target).split(sep)
  return !(parts[0] === 'Sessions' && parts[1] === 'Raw') && !parts.some((p) => p.startsWith('.'))
}

function safeRealpath(path: string): string | null {
  try {
    return realpathSync(path)
  } catch {
    return null
  }
}
