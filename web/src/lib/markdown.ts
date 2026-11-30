/** Renders markdown to HTML that is safe to put in the page: raw HTML and script URLs do not survive. */
import DOMPurify from 'dompurify'
import { marked } from 'marked'

export function renderMarkdown(text: string): string {
  return DOMPurify.sanitize(marked.parse(text, { async: false, gfm: true }))
}
