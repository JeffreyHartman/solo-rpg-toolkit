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
  UnicodeDecodeError, type PyDict, type PyValue,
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
 * The file `relative` names under `base`, or null when it resolves to a path outside `base` or is no file. Both paths
 * are resolved first, so neither `..` nor a symlink leaves `base`.
 */
export function inside(base: string, relative: string): string | null {
  const root = pyResolve(base)
  const target = pyResolve(isAbsolute(relative) ? relative : `${root}${sep}${relative}`)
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
  wanted: boolean
  page: number | null
}

/**
 * The markdown section under an ATX heading whose text is `heading`, up to the next heading of the same or a higher
 * level, or null. Headings inside code fences do not count.
 *
 * A booklet repeats some headings. When `pages` (for example "13" or "12-13") is given and the text holds
 * `<!-- page N -->` markers, the first matching heading on one of those pages wins; otherwise the first match does.
 * Marker lines are left out of the result.
 */
export function section(text: string, heading: string, pages: string | null = null): string | null {
  const wanted = normal(heading)
  const lines = pySplitlines(text)
  const headings: Heading[] = []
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
    if (found) headings.push({ line: i, depth: found[1]!.length, wanted: normal(found[2]!) === wanted, page })
  }
  const matches = headings.filter((h) => h.wanted)
  if (!matches.length) return null
  const [low, high] = pageRange(pages)
  const start = matches.find((h) => h.page !== null && h.page >= low && h.page < high) ?? matches[0]!
  const end = headings.find((h) => h.line > start.line && h.depth <= start.depth)?.line ?? lines.length
  const body = lines.slice(start.line, end).filter((line) => !PAGE_MARKER.test(line))
  return pyStrip(body.join('\n').replace(/\n{3,}/g, '\n\n'))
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
  const text = rule.pages === null ? rule.about : bookText(rule, root)
  const page = pyDict<PyValue>([['source', 'rule']])
  for (const [name, value] of Object.entries(rule.cite())) if (name !== 'rule') page[name] = value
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

function bookText(rule: Rule, root: string | null): string | null {
  if (rule.file === null || rule.heading === null) return null
  const folder = rule.textDir ?? (root !== null && rule.plugin !== null ? pyPath(root, rule.plugin) : null)
  if (folder === null) return null
  const path = inside(folder, rule.file)
  if (path === null) return null
  let text
  try {
    text = pyReadTextStrict(path)
  } catch (error) {
    if (error instanceof UnicodeDecodeError || (error as NodeJS.ErrnoException).code !== undefined) return null
    throw error
  }
  return section(text, rule.heading, rule.pages)
}

function normal(text: string): string {
  return pyCasefold(pySplit(text).join(' '))
}
