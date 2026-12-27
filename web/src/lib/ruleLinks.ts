/** Resolves the wiki links in Referee text: the rule links `[[rule:<key>]]` of ADR 0008, and the record links `[[Record]]`. */
import type { Citation } from '@solo-rpg/shared/protocol'

/** What a wiki link shows as; `record` is the link target. */
type WikiLink = { text: string } | { rule: Citation } | { record: string; label: string }

const RULE = /^rule:(\S+)$/

/** Resolves the wiki link `[[inner]]`. A link that nothing matches is plain text: the rule key, or the record's label. */
export function wikiLink(inner: string, rules: Record<string, Citation>, records: string[]): WikiLink {
  const rule = RULE.exec(inner)
  if (rule) {
    const key = rule[1]
    return Object.hasOwn(rules, key) ? { rule: rules[key] } : { text: key }
  }
  const [target, alias] = inner.split('|', 2).map((part) => part.trim())
  const label = alias || recordName(target)
  return recordMatches(target, records).length ? { record: target, label } : { text: label }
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

/** The rule keys that `text` links and no rule index holds, each once. */
export function unknownRules(text: string, rules: Record<string, Citation>): string[] {
  const keys = [...text.matchAll(/\[\[rule:([^\]\s]+)\]\]/g)].map((match) => match[1])
  return [...new Set(keys.filter((key) => !Object.hasOwn(rules, key)))]
}

/** The pages of a citation as a card shows them: "p. 3", "pp. 12-13", or "no page". */
export function pagesLabel(pages: string | null): string {
  return pages === null ? 'no page' : `${/[-–]/.test(pages) ? 'pp.' : 'p.'} ${pages}`
}
