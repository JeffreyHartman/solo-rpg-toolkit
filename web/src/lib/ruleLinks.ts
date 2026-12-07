/** Splits narration around its wiki links: the rule links `[[rule:<key>]]` of ADR 0008, and the record links `[[Record]]`. */
import type { Citation } from '@solo-rpg/shared/protocol'

export type Segment =
  | { text: string }
  | { rule: Citation }
  /** A link to a key that no rule index holds; it shows as the plain key. */
  | { text: string; unknown: string }
  /** A link to a record that one or more records match; `record` is the link target. */
  | { record: string; label: string }

const LINK = /\[\[([^\]\n]+)\]\]/g
const RULE = /^rule:(\S+)$/

/** What one wiki link `[[inner]]` shows as. A record link that no record matches is plain text. */
export function wikiLink(inner: string, rules: Record<string, Citation>, records: string[]): Segment {
  const rule = RULE.exec(inner)
  if (rule) {
    const key = rule[1]
    return Object.hasOwn(rules, key) ? { rule: rules[key] } : { text: key, unknown: key }
  }
  const [target, alias] = inner.split('|', 2).map((part) => part.trim())
  const label = alias || recordName(target)
  return recordMatches(target, records).length ? { record: target, label } : { text: label }
}

export function linkSegments(text: string, rules: Record<string, Citation>, records: string[]): Segment[] {
  const out: Segment[] = []
  let last = 0
  for (const match of text.matchAll(LINK)) {
    if (match.index > last) out.push({ text: text.slice(last, match.index) })
    out.push(wikiLink(match[1], rules, records))
    last = match.index + match[0].length
  }
  if (last < text.length) out.push({ text: text.slice(last) })
  return out
}

/**
 * The records that the link `target` names, as `recordPage` of the server's `records.ts` finds them: a target with a
 * folder names that path, and a bare name matches each record with that name, in any case. A `#heading` does not count.
 */
export function recordMatches(target: string, records: string[]): string[] {
  const name = target.split('#', 1)[0].trim().replace(/\.md$/, '')
  if (name.includes('/')) return records.filter((path) => path === name.replace(/^\.\//, ''))
  const wanted = name.toLowerCase()
  return name ? records.filter((path) => recordName(path).toLowerCase() === wanted) : []
}

/** The name of a record: the last part of its path, with no `#heading`. */
export function recordName(target: string): string {
  return target.split('#', 1)[0].trim().split('/').pop() ?? ''
}

/** The link target that opens the record at vault path `path`, even at the vault root where a bare name could match several. */
export function pathTarget(path: string): string {
  return path.includes('/') ? path : `./${path}`
}

export function unknownKeys(segments: Segment[]): string[] {
  return [...new Set(segments.flatMap((s) => ('unknown' in s ? [s.unknown] : [])))]
}

/** The pages of a citation as a card shows them: "p. 3", "pp. 12-13", or "no page". */
export function pagesLabel(pages: string | null): string {
  return pages === null ? 'no page' : `${/[-–]/.test(pages) ? 'pp.' : 'p.'} ${pages}`
}
