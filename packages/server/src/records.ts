/**
 * The records of the vault as the markdown panel shows them (ADR 0008), ported from `records.py`: one record by link or
 * name, a title search, and the index of every record the player may read.
 *
 * A record is a markdown file in the vault. The panel never reads the raw logs in `Sessions/Raw/`, a hidden folder
 * such as `.obsidian/`, the Referee folder, or a file that resolves outside the vault, for example through a symlink.
 */
import type { RecordList, RecordMatch, RecordPage } from '@solo-rpg/shared/protocol'
import { extname, relative, sep } from 'node:path'
import { PageNotFoundError } from './errors.ts'
import { byCodePoint, filesUnder, pyCasefold, pyReadTextStrict, pyResolve, pySplit, pyStrip, UnicodeDecodeError } from './python.ts'
import { inside, isFile, isRelativeTo } from './rulebook.ts'

export const SEARCH_LIMIT = 50

const FRONT_MATTER = /^---\n[\s\S]*?\n---\n/
const COMMENT = /%%[\s\S]*?%%\n?/g

/**
 * The vault path of every record the player may read, without `.md`, sorted. As `os.walk` does, it reads a missing
 * vault as empty and does not walk into a symlink to a folder.
 */
export function recordPaths(vault: string, referee: string): string[] {
  const root = pyResolve(vault)
  const found = new Set<string>()
  for (const path of filesUnder(root, (name) => !name.startsWith('.'))) {
    if (!path.endsWith('.md')) continue
    const target = pyResolve(path)
    if (readable(root, referee, target)) found.add(vaultPath(root, target))
  }
  return [...found].sort(byCodePoint)
}

/**
 * What the panel shows for the wiki link `target`, `Folder/Name` or a bare `Name`, with any `#heading` cut off.
 *
 * A path names one note: `{source: "record", key, name, path, text}`. A bare name with one match opens that note; with
 * several, the page is `{source: "matches", key, matches}`, each match `{name, path}`. `text` loses its front matter
 * and its `%% %%` comments.
 *
 * @throws PageNotFoundError for no match or a record the panel may not show, with one message for both.
 */
export function recordPage(vault: string, referee: string, target: string): RecordPage | RecordList {
  const name = removeSuffix(pyStrip(target.split('#')[0]!), '.md')
  if (name.includes('/')) {
    const path = notePath(vault, referee, name)
    if (path === null) throw new PageNotFoundError(`no record '${target}'`)
    return page(vault, target, path)
  }
  const folded = pyCasefold(name)
  const matches = name ? recordPaths(vault, referee).filter((p) => pyCasefold(baseName(p)) === folded) : []
  if (!matches.length) throw new PageNotFoundError(`no record '${target}'`)
  if (matches.length > 1) return { source: 'matches', key: target, matches: matches.map(match) }
  return page(vault, target, matches[0]!)
}

/** `{source: "search", key, matches}`: the records whose title holds `query`, at most `SEARCH_LIMIT`. */
export function recordSearch(vault: string, referee: string, query: string): RecordList {
  const wanted = pyCasefold(pySplit(query).join(' '))
  const matches = recordPaths(vault, referee).filter((p) => wanted && pyCasefold(baseName(p)).includes(wanted))
  return { source: 'search', key: query, matches: matches.slice(0, SEARCH_LIMIT).map(match) }
}

function notePath(vault: string, referee: string, name: string): string | null {
  if (name.includes('\0')) return null
  const root = pyResolve(vault)
  const target = inside(root, `${name}.md`)
  if (target === null || !readable(root, referee, target)) return null
  return vaultPath(root, target)
}

/** True for a resolved `target` that is a record file under the resolved vault `root`. */
function readable(root: string, referee: string, target: string): boolean {
  if (!isRelativeTo(target, root) || isRelativeTo(target, pyResolve(referee)) || !isFile(target)) return false
  const parts = relative(root, target).split(sep)
  return !(parts[0] === 'Sessions' && parts[1] === 'Raw') && !parts.some((p) => p.startsWith('.'))
}

/** The path of `target` under `root` with `/` between its parts and without its suffix, as `with_suffix("")` gives it. */
function vaultPath(root: string, target: string): string {
  const inVault = relative(root, target).split(sep).join('/')
  // Python gives a name with a final dot, such as `Dot.`, no suffix, where `extname` gives `.`.
  const suffix = extname(inVault) === '.' ? '' : extname(inVault)
  return inVault.slice(0, inVault.length - suffix.length)
}

function page(vault: string, target: string, path: string): RecordPage {
  let text
  try {
    text = pyReadTextStrict(`${pyResolve(vault)}${sep}${path}.md`)
  } catch (error) {
    if (error instanceof UnicodeDecodeError || (error as NodeJS.ErrnoException).code !== undefined) {
      throw new PageNotFoundError(`no record '${target}'`, { cause: error })
    }
    throw error
  }
  text = text.replace(FRONT_MATTER, '').replace(COMMENT, '')
  return { source: 'record', key: target, name: baseName(path), path, text }
}

function match(path: string): RecordMatch {
  return { name: baseName(path), path }
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

function removeSuffix(text: string, suffix: string): string {
  return suffix && text.endsWith(suffix) ? text.slice(0, -suffix.length) : text
}
