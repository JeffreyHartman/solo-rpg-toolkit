/**
 * The index of the vault records that the markdown panel may show, ported from `records.record_paths`. The record
 * page and the title search come with the rules library ticket.
 *
 * A record is a markdown file in the vault. The panel never reads the raw logs in `Sessions/Raw/`, a hidden folder
 * such as `.obsidian/`, the Referee folder, or a file that resolves outside the vault, for example through a symlink.
 */
import { readdirSync, realpathSync, statSync } from 'node:fs'
import { extname, join, relative, resolve, sep } from 'node:path'
import { byCodePoint } from './python.ts'

/**
 * The vault path of every record the player may read, without `.md`, sorted. As `os.walk` does, it reads a missing
 * vault as empty and does not walk into a symlink to a folder.
 */
export function recordPaths(vault: string, referee: string): string[] {
  const root = resolved(vault)
  const refereeRoot = resolved(referee)
  const found = new Set<string>()
  const walk = (folder: string) => {
    let entries
    try {
      entries = readdirSync(folder, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const path = join(folder, entry.name)
      if (isFolder(path, entry.isDirectory(), entry.isSymbolicLink())) {
        if (!entry.name.startsWith('.') && !entry.isSymbolicLink()) walk(path)
      } else if (entry.name.endsWith('.md')) {
        const target = resolved(path)
        if (readable(root, refereeRoot, target)) {
          const inVault = relative(root, target).split(sep).join('/')
          found.add(inVault.slice(0, inVault.length - extname(inVault).length))
        }
      }
    }
  }
  walk(root)
  return [...found].sort(byCodePoint)
}

function isFolder(path: string, directory: boolean, symlink: boolean): boolean {
  if (!symlink) return directory
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** True for a resolved `target` that is a record file under the resolved vault `root`. */
function readable(root: string, referee: string, target: string): boolean {
  if (!within(root, target) || within(referee, target) || !isFile(target)) return false
  const parts = relative(root, target).split(sep)
  return !(parts[0] === 'Sessions' && parts[1] === 'Raw') && !parts.some((p) => p.startsWith('.'))
}

function within(folder: string, path: string): boolean {
  return path === folder || path.startsWith(folder + sep)
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/** The path with every symlink resolved, as Python's `Path.resolve()`: a part that does not exist stays as it is. */
function resolved(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}
