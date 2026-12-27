/**
 * Renders markdown to HTML that is safe to put in the page: scripts, script URLs, style sheets, inline styles and
 * media sources that load from another host do not survive.
 */
import DOMPurify from 'dompurify'
import { Marked, marked } from 'marked'
import type { Citation } from '@solo-rpg/shared/protocol'
import { wikiLink } from './ruleLinks'

const MEDIA_ATTRS = ['src', 'srcset', 'poster', 'background', 'xlink:href']
const REMOTE = /^\s*([a-z][a-z0-9+.-]*:|\/\/)/i

// A record is text the Referee wrote, so a remote image in it would tell another host when the player reads it.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  for (const name of MEDIA_ATTRS) {
    const value = node.getAttribute(name)
    if (value !== null && REMOTE.test(value) && !value.trim().startsWith('data:image/')) node.removeAttribute(name)
  }
  // The table has one page, so a web link must not replace it.
  if (REMOTE.test(node.getAttribute('href') ?? '')) node.setAttribute('target', '_blank')
})

const sanitize = (html: string) => DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, FORBID_TAGS: ['style'], FORBID_ATTR: ['style'] })

export function renderMarkdown(text: string): string {
  return sanitize(marked.parse(text, { async: false, gfm: true }))
}

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/**
 * Renders a record like `renderMarkdown`, with its wiki links as links that carry `data-record` (the link target)
 * or `data-rule` (the rule key). A link that nothing matches is plain text, and with `links` false each link is.
 * Links in code stay as written.
 */
export function renderRecord(text: string, rules: Record<string, Citation>, records: string[], links = true): string {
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
        if (!links) return escape('rule' in link ? link.rule.section : 'record' in link ? link.label : link.text)
        if ('rule' in link) return `<a href="#" data-rule="${escape(link.rule.rule)}" title="${escape(`${link.rule.book}, ${link.rule.section}`)}">${escape(link.rule.section)}</a>`
        if ('record' in link) return `<a href="#" data-record="${escape(link.record)}">${escape(link.label)}</a>`
        return escape(link.text)
      },
    }],
  })
  return sanitize(parser.parse(text, { async: false }))
}
