/** Splits narration around the rule links `[[rule:<key>]]` of ADR 0008. */
import type { Citation } from './protocol'

export type Segment =
  | { text: string }
  | { rule: Citation }
  /** A link to a key that no rule index holds; it shows as the plain key. */
  | { text: string; unknown: string }

const LINK = /\[\[rule:([^\]\s]+)\]\]/g

export function ruleSegments(text: string, rules: Record<string, Citation>): Segment[] {
  const out: Segment[] = []
  let last = 0
  for (const match of text.matchAll(LINK)) {
    if (match.index > last) out.push({ text: text.slice(last, match.index) })
    const key = match[1]
    out.push(Object.hasOwn(rules, key) ? { rule: rules[key] } : { text: key, unknown: key })
    last = match.index + match[0].length
  }
  if (last < text.length) out.push({ text: text.slice(last) })
  return out
}

export function unknownKeys(segments: Segment[]): string[] {
  return [...new Set(segments.flatMap((s) => ('unknown' in s ? [s.unknown] : [])))]
}

/** The pages of a citation as a card shows them: "p. 3", "pp. 12-13", or "no page". */
export function pagesLabel(pages: string | null): string {
  return pages === null ? 'no page' : `${/[-–]/.test(pages) ? 'pp.' : 'p.'} ${pages}`
}
