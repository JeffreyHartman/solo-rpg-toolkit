/** Renders markdown to HTML that is safe to put in the page: raw HTML and script URLs do not survive. */
import DOMPurify from 'dompurify'
import { Marked, marked } from 'marked'
import type { Citation } from './protocol'
import { wikiLink } from './ruleLinks'

export function renderMarkdown(text: string): string {
  return DOMPurify.sanitize(marked.parse(text, { async: false, gfm: true }))
}

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/**
 * Renders a record like `renderMarkdown`, with its wiki links as links that carry `data-record` (the link target)
 * or `data-rule` (the rule key). A link that nothing matches is plain text. Links in code stay as written.
 */
export function renderRecord(text: string, rules: Record<string, Citation>, records: string[]): string {
  const parser = new Marked({ gfm: true }).use({
    extensions: [{
      name: 'wikilink',
      level: 'inline',
      start: (src: string) => src.indexOf('[['),
      tokenizer(src: string) {
        const match = /^\[\[([^\]\n]+)\]\]/.exec(src)
        return match ? { type: 'wikilink', raw: match[0], inner: match[1] } : undefined
      },
      renderer(token) {
        const link = wikiLink(token.inner as string, rules, records)
        if ('rule' in link) return `<a href="#" data-rule="${escape(link.rule.rule)}">${escape(link.rule.section)}</a>`
        if ('record' in link) return `<a href="#" data-record="${escape(link.record)}">${escape(link.label)}</a>`
        return escape(link.text)
      },
    }],
  })
  return DOMPurify.sanitize(parser.parse(text, { async: false }))
}
