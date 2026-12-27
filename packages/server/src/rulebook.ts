/**
 * The rules library (ADR 0008), ported from `rulebook.py`: the player's local markdown copy of the books, read one
 * section at a time.
 *
 * The library holds one folder for each plugin, `<root>/<plugin>/`, and a rule's `file` is relative to that folder. A
 * rule with bundled rule text (ADR 0020) reads `file` from the plugin's own `textDir` instead. A rule page never reads a
 * file outside the folder it reads from.
 */
import type { RulePage } from '@solo-rpg/shared/protocol'
import { statSync } from 'node:fs'
import { isAbsolute, sep } from 'node:path'
import { PageNotFoundError } from './errors.ts'
import {
  PY_SPACE_CLASS, pyCasefold, pyDict, pyGet, pyInt, pyPath, pyReadTextStrict, pyResolve, pySplit, pySplitlines, pyStrip,
  SymlinkLoopError, UnicodeDecodeError, type PyDict, type PyValue,
} from './python.ts'
import type { Rule } from './rules.ts'

export const NO_LOCAL_TEXT = 'No local text. See the book.'

const S = PY_SPACE_CLASS
const HEADING = new RegExp(`^(#{1,6})${S}+(.*?)(?:${S}+#+)?${S}*$`, 'u')
const FENCE = new RegExp(`^${S}*(\`\`\`|~~~)`, 'u')
const PAGE_MARKER = /^<!-- page (\p{Nd}+) -->$/u

/** `$XDG_DATA_HOME/solo-rpg-toolkit/rules`, which is `~/.local/share/solo-rpg-toolkit/rules` by default. */
export function defaultRulesDir(env: Readonly<Record<string, string | undefined>>, home: string): string {
  const base = env.XDG_DATA_HOME ? env.XDG_DATA_HOME : pyPath(home, '.local', 'share')
  return pyPath(base, 'solo-rpg-toolkit', 'rules')
}

/**
 * The file `relative` names under `base`, or null when it resolves to a path outside `base`, is no file, or is a symlink loop. Both paths
 * are resolved first, so neither `..` nor a symlink leaves `base`.
 */
export function inside(base: string, relative: string): string | null {
  const root = pyResolve(base)
  let target: string
  try {
    target = pyResolve(isAbsolute(relative) ? relative : `${root}${sep}${relative}`)
  } catch (error) {
    if (error instanceof SymlinkLoopError) return null
    throw error
  }
  return isRelativeTo(target, root) && isFile(target) ? target : null
}

/** Python's `path.is_relative_to(folder)` for two resolved paths. */
export function isRelativeTo(path: string, folder: string): boolean {
  return path === folder || path.startsWith(folder.endsWith(sep) ? folder : folder + sep)
}

/** Python's `path.is_file()`: false for a path that is missing or cannot be read. */
export function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

interface Heading {
  line: number
  depth: number
  name: string
  /** The `name` of the nearest heading above it of a higher level, or null. */
  parent: string | null
  page: number | null
}

/** A section of a rules file, and the book pages its text is on: "16", "16-17", or null for a file with no page markers. */
export interface Located {
  text: string
  pages: string | null
}

/**
 * The markdown section under an ATX heading whose text is `heading`, up to the next heading of the same or a higher
 * level, or null. Headings inside code fences do not count.
 *
 * A book repeats some headings. With `parent`, only a heading inside the section of that heading counts. When
 * `pages` (for example "13" or "12-13") is given and the text holds `<!-- page N -->` markers, the first matching
 * heading on one of those pages wins; otherwise the first match does. Marker lines are left out of the result.
 */
export function section(text: string, heading: string, pages: string | null = null, parent: string | null = null): string | null {
  return locate(text, heading, pages, parent)?.text ?? null
}

/** `section`, with the pages of the book that its lines are on. */
export function locate(text: string, heading: string, pages: string | null = null, parent: string | null = null): Located | null {
  const wanted = normal(heading)
  const lines = pySplitlines(text)
  const headings: Heading[] = []
  const above: Heading[] = []
  let page: number | null = null
  let fenced = false
  for (const [i, line] of lines.entries()) {
    if (FENCE.test(line)) {
      fenced = !fenced
      continue
    }
    if (fenced) continue
    const marker = PAGE_MARKER.exec(line)
    if (marker) {
      page = pyInt(marker[1]!)
      continue
    }
    const found = HEADING.exec(line)
    if (!found) continue
    const depth = found[1]!.length
    while (above.length && above.at(-1)!.depth >= depth) above.pop()
    const next = { line: i, depth, name: normal(found[2]!), parent: above.at(-1)?.name ?? null, page }
    headings.push(next)
    above.push(next)
  }
  const inside = parent === null ? null : normal(parent)
  const matches = headings.filter((h) => h.name === wanted && (inside === null || h.parent === inside))
  if (!matches.length) return null
  const [low, high] = pageRange(pages)
  const start = matches.find((h) => h.page !== null && h.page >= low && h.page < high) ?? matches[0]!
  const end = headings.find((h) => h.line > start.line && h.depth <= start.depth)?.line ?? lines.length
  const body: string[] = []
  let first: number | null = null
  let last: number | null = null
  page = start.page
  for (const line of lines.slice(start.line, end)) {
    const marker = PAGE_MARKER.exec(line)
    if (marker) {
      page = pyInt(marker[1]!)
      continue
    }
    body.push(line)
    if (page !== null && pyStrip(line)) {
      first ??= page
      last = page
    }
  }
  const cited = first === null ? null : first === last ? String(first) : `${first}-${last}`
  return { text: pyStrip(body.join('\n').replace(/\n{3,}/g, '\n\n')), pages: cited }
}

/** The pages from the first to the last number in `pages`, as `[start, stop)`. */
function pageRange(pages: string | null): [number, number] {
  const numbers = [...(pages ?? '').matchAll(/\p{Nd}+/gu)].map((m) => pyInt(m[0])!)
  return numbers.length ? [numbers[0]!, numbers.at(-1)! + 1] : [0, 0]
}

/**
 * What the markdown panel shows for rule `key`, and what `read_rule` returns.
 *
 * `{source: "rule", book, section, pages, key, text, uses}`: `text` is the section from the plugin's bundled rule text
 * or from the rules library under `root`, or the `about` text of a toolkit procedure. With no local text, `text` is null
 * and `message` says to see the book; a book rule in the rules library also has `folder`, the plugin's folder there,
 * when the toolkit knows the library. `uses`
 * holds the citations of the rules a toolkit procedure uses.
 *
 * @throws PageNotFoundError for a key that no rule index holds.
 */
export function rulePage(rules: PyDict<Rule>, key: string, root: string | null): RulePage {
  const rule = pyGet(rules, key)
  if (rule === undefined) throw new PageNotFoundError(`no rule '${key}' in the rule index`)
  const found = rule.pages === null ? null : bookText(rule, root)
  const text = rule.pages === null ? rule.about : found?.text ?? null
  const page = pyDict<PyValue>([['source', 'rule']])
  for (const [name, value] of Object.entries(rule.cite())) if (name !== 'rule') page[name] = value
  if (found !== null) {
    page.book = found.book
    page.pages = found.pages
  }
  page.key = key
  page.text = text
  page.uses = rule.uses.filter((used) => Object.hasOwn(rules, used)).map((used) => rules[used]!.cite())
  if (text === null) {
    page.message = NO_LOCAL_TEXT
    if (rule.pages !== null && rule.textDir === null && root !== null && rule.plugin !== null) {
      page.folder = pyPath(root, rule.plugin)
    }
  }
  return page as unknown as RulePage
}

/**
 * The text of a book rule and the book and pages to cite: from the rule's own file, else from the first of its other
 * books that holds the heading, with the pages from the page markers of that file.
 */
function bookText(rule: Rule, root: string | null): { text: string; book: string; pages: string | null } | null {
  if (rule.file === null || rule.heading === null) return null
  const folder = rule.textDir ?? (root !== null && rule.plugin !== null ? pyPath(root, rule.plugin) : null)
  if (folder === null) return null
  const own = readRules(folder, rule.file)
  const found = own === null ? null : section(own, rule.heading, rule.pages, rule.parent)
  if (found !== null) return { text: found, book: rule.book, pages: rule.pages }
  for (const other of rule.alsoIn) {
    const text = readRules(folder, other.file)
    const located = text === null ? null : locate(text, other.heading, null, rule.parent)
    if (located !== null) return { text: located.text, book: other.book, pages: located.pages }
  }
  return null
}

/** The text of the rules file `file` in `folder`, or null when it is missing, outside the folder or not UTF-8. */
export function readRules(folder: string, file: string): string | null {
  const path = inside(folder, file)
  if (path === null) return null
  try {
    return pyReadTextStrict(path)
  } catch (error) {
    if (error instanceof UnicodeDecodeError || (error as NodeJS.ErrnoException).code !== undefined) return null
    throw error
  }
}

function normal(text: string): string {
  return pyCasefold(pySplit(text).join(' '))
}
