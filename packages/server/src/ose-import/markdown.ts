/**
 * Turns the pages of one booklet into markdown, following a `BookSpec`, ported from `ose_import/markdown.py`.
 *
 * Per page: drop the ignored fonts and the page number, take out the tables, split the rest into two columns, group
 * each column into lines, then read left column before right. A table as wide as the page splits the page into bands,
 * read top to bottom. Heading fonts become `#` levels, and a bold label that opens a line starts a new paragraph.
 */
import { PY_SPACE_CLASS, pyIsDigit, pyStrip } from '../python.ts'
import type { Frag, Page, Segment } from './layout.ts'
import { applyOverrides, Overrides, type BookletOverrides } from './overrides.ts'
import type { BookSpec } from './spec.ts'
import { findTables, LINE_TOLERANCE, squash, Table } from './tables.ts'

export const BULLET = '▶'
// Python's `$` also matches before a newline at the end.
const BROKEN = /(?<!-)-(\*{0,3})(?=\n?$)/
const WIDE_TABLE = 0.6
/** A line of digits below this part of the page height is the page number. */
const PAGE_NUMBER_ZONE = 0.95
/** The PDF pages before page 1 of the booklet: the cover and the blank page behind it. */
const PAGE_OFFSET = 2
const LEADING_SPACES = new RegExp(`^${PY_SPACE_CLASS}+`, 'u')
const TRAILING_SPACES = new RegExp(`${PY_SPACE_CLASS}+$`, 'u')
const LOWERCASE = /^\p{Lowercase}$/u

export class Line {
  readonly frags: Frag[]
  readonly column: number
  readonly page: number
  readonly band: number

  constructor(frags: Frag[], column: number, page: number, band = 0) {
    this.frags = frags
    this.column = column
    this.page = page
    this.band = band
  }

  get top(): number {
    return this.frags[0]!.top
  }

  get height(): number {
    return Math.max(...this.frags.map((f) => f.height))
  }

  get plain(): string {
    return squash(join(this.frags, true))
  }

  get markdown(): string {
    return squash(join(this.frags, false))
  }

  headingLevel(spec: BookSpec): number | null {
    const levels = new Set(this.frags.map((f) => spec.headingFonts.get(f.font) ?? null))
    return levels.size === 1 ? [...levels][0]! : null
  }

  get opensWithLabel(): boolean {
    const first = this.frags[0]!
    return first.segments.filter((s) => pyStrip(s.text)).every((s) => s.bold && !s.italic) && Boolean(pyStrip(first.text))
  }
}

/** The lines and tables of one page in reading order: by band, then the left column top to bottom, then the right. */
export function pageLines(page: Page, spec: BookSpec): (Line | Table)[] {
  const seen = new Set<string>()
  const candidates: Frag[] = []
  for (const frag of page.frags) {
    const key = JSON.stringify([frag.top, frag.left, frag.text])
    if (!pyStrip(frag.text) || spec.ignoreFonts.has(frag.font) || seen.has(key)) continue
    seen.add(key)
    if (!isPageNumber(frag, page)) candidates.push(frag)
  }
  const middle = page.width / 2
  const levels = [...spec.headingFonts.values()]
  const deepest = levels.length ? Math.max(...levels) : 0
  const headerFonts = new Set([...spec.headingFonts].filter(([, level]) => level === deepest).map(([font]) => font))
  const stopFonts = new Set([...spec.headingFonts.keys()].filter((font) => !headerFonts.has(font)))
  const [tables, kept] = findTables(candidates, headerFonts, stopFonts, middle)
  const wide = tables.filter((t) => t.left < middle && middle < t.right && t.right - t.left > page.width * WIDE_TABLE)
  const bands = wide.map((t) => t.top).sort((a, b) => a - b)
  const columns: Frag[][] = [[], []]
  for (const frag of kept) columns[frag.left < middle ? 0 : 1]!.push(frag)
  const lines: Line[] = []
  for (const [index, frags] of columns.entries()) {
    let current: Line | null = null
    for (const frag of [...frags].sort((a, b) => a.top - b.top || a.left - b.left)) {
      if (current !== null && frag.top - current.top <= LINE_TOLERANCE) {
        current.frags.push(frag)
      } else {
        current = new Line([frag], index, page.number, band(frag.top, bands))
        lines.push(current)
      }
    }
  }
  for (const line of lines) line.frags.sort((a, b) => a.left - b.left)

  const order = (item: Line | Table): [number, number, number] => {
    if (item instanceof Line) return [item.band, item.column, item.top]
    if (wide.includes(item)) return [band(item.top, bands) + 1, -1, item.top]
    return [band(item.top, bands), item.left < middle ? 0 : 1, item.top]
  }
  const keyed = [...lines, ...tables].map((item) => [order(item), item] as const)
  keyed.sort(([a], [b]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2])
  return keyed.map(([, item]) => item)
}

function band(top: number, bands: readonly number[]): number {
  return bands.filter((b) => b < top).length
}

export function convert(pages: Iterable<Page>, spec: BookSpec): string {
  return render(pages, spec)[0]
}

type Block = [kind: string, text: string]

/** The markdown of the booklet with `overrides` applied to its tables, and the overrides that matched no table. */
export function render(pages: Iterable<Page>, spec: BookSpec, overrides: BookletOverrides = new Overrides().for('')): [string, string[]] {
  const blocks: Block[] = []
  const tables: Table[] = []
  const marks = new Map<number, number>()
  let previous: Line | null = null
  for (const page of pages) {
    if (spec.skipPages.has(page.number)) continue
    marks.set(blocks.length, page.number - PAGE_OFFSET)
    for (const line of pageLines(page, spec)) {
      if (line instanceof Table) {
        const heading = blocks.findLast(([kind]) => kind.startsWith('h'))
        line.heading = heading === undefined ? '' : pyStrip(heading[1].replace(/^#+/, ''))
        blocks.push(['table', String(tables.length)])
        tables.push(line)
        previous = null
        continue
      }
      const level = line.headingLevel(spec)
      if (level !== null) addHeading(blocks, previous, line, level)
      else addBody(blocks, previous, line)
      previous = line
    }
  }
  const unmatched = applyOverrides(tables, overrides)
  const parts: string[] = []
  for (const [index, [kind, text]] of blocks.entries()) {
    if (marks.has(index)) parts.push(`<!-- page ${marks.get(index)!} -->`)
    parts.push(kind === 'table' ? tables[Number(text)]!.markdown() : mergeStyles(text))
  }
  return [`${parts.join('\n\n')}\n`, unmatched]
}

function mergeStyles(text: string): string {
  return text.replace(/(?<!\*)(\*{1,3}) \1(?!\*)/g, ' ')
}

function addHeading(blocks: Block[], previous: Line | null, line: Line, level: number): void {
  const kind = `h${level}`
  const last = blocks.at(-1)
  if (last && last[0] === kind && continues(previous, line) && line.top - previous!.top <= line.height) {
    blocks[blocks.length - 1] = [kind, `${last[1]} ${line.plain}`]
  } else {
    blocks.push([kind, `${'#'.repeat(level)} ${line.plain}`])
  }
}

function addBody(blocks: Block[], previous: Line | null, line: Line): void {
  let text = line.markdown
  if (text.startsWith(BULLET)) {
    text = `- ${text.slice(BULLET.length).replace(LEADING_SPACES, '')}`
    blocks.push(['p', text])
    return
  }
  const last = blocks.at(-1)
  const inParagraph = last !== undefined && last[0] === 'p' && previous !== null
  const gap = previous !== null ? line.top - previous.top : 0
  const sameColumn = previous !== null && previous.column === line.column && previous.page === line.page
  const fresh = !inParagraph || line.opensWithLabel || (sameColumn && gap > line.height) || (!sameColumn && !BROKEN.test(last[1]))
  if (fresh) blocks.push(['p', text])
  else blocks[blocks.length - 1] = ['p', glue(last[1], text)]
}

/** Joins a paragraph line to the next. A word split at a line end joins with no space, inside one style too. */
function glue(head: string, tail: string): string {
  const broken = BROKEN.exec(head)
  const marker = broken ? broken[1]! : ''
  if (broken === null || /^\**/.exec(tail)![0] !== marker) return `${head} ${tail}`
  const word = tail.slice(marker.length)
  const first = word.split(' ')[0]!
  const initial = [...first][0] ?? ''
  if (LOWERCASE.test(initial) && !first.includes('-')) return head.slice(0, broken.index) + word
  return head.slice(0, broken.index + 1) + word
}

function continues(previous: Line | null, line: Line): boolean {
  return previous !== null && previous.column === line.column && previous.page === line.page
}

function isPageNumber(frag: Frag, page: Page): boolean {
  return pyIsDigit(pyStrip(frag.text)) && frag.top > page.height * PAGE_NUMBER_ZONE
}

function join(frags: readonly Frag[], plain: boolean): string {
  let out = ''
  let previous: Frag | null = null
  let last = ''
  for (const frag of frags) {
    const text = plain ? frag.segments.map((s) => s.text).join('') : mark(frag.segments)
    if (previous !== null && frag.left - previous.right > 1 && !last.endsWith(' ') && !text.startsWith(' ')) out += ' '
    out += text
    previous = frag
    last = text
  }
  return out
}

function mark(segments: readonly Segment[]): string {
  let out = ''
  for (const seg of segments) {
    const core = pyStrip(seg.text)
    if (!core || !(seg.bold || seg.italic)) {
      out += seg.text
      continue
    }
    const marker = seg.bold && seg.italic ? '***' : seg.bold ? '**' : '*'
    const lead = seg.text.slice(0, seg.text.length - seg.text.replace(LEADING_SPACES, '').length)
    const trail = seg.text.slice(seg.text.replace(TRAILING_SPACES, '').length)
    out += `${lead}${marker}${core}${marker}${trail}`
  }
  return out
}
