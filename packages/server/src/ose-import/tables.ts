/**
 * Finds the tables on a page of positioned fragments and writes them as markdown pipe tables, ported from
 * `ose_import/tables.py`.
 *
 * The booklets have no table markup. A table starts at a row of two or more fragments in the table header font, and
 * its body rows are the fragments below it at a steady pitch. pdftohtml merges neighbouring cells into one fragment
 * when they sit close, so a fragment can hold several cells.
 */
import { PY_SPACE_CLASS, pyLen, pyMin, pyStrip, StopIteration } from '../python.ts'
import { segment, type Frag } from './layout.ts'

export const LINE_TOLERANCE = 4
const FIRST_ROW_GAP = 30
const PITCH_SLACK = 2
const UPPER_GAP = 26
const TITLE_RANGE = 50
const SIDE_PAD = 20
const CENTER_SLACK = 6
const COLUMN_GAP = 8

const CODE = /^[^a-z]+$/u
const SPACES = new RegExp(`${PY_SPACE_CLASS}+`, 'gu')
const LEADING_SPACES = new RegExp(`^${PY_SPACE_CLASS}+`, 'u')

export class Table {
  top: number
  left: number
  right: number
  header: string[]
  rows: string[][]
  caption: string[]
  heading = ''

  constructor(top: number, left: number, right: number, header: string[], rows: string[][], caption: string[] = []) {
    this.top = top
    this.left = left
    this.right = right
    this.header = header
    this.rows = rows
    this.caption = caption
  }

  markdown(): string {
    const lines = [row(this.header), row(this.header.map(() => '---')), ...this.rows.map(row)]
    const table = lines.join('\n')
    return this.caption.length ? `${this.caption.join('; ')}\n\n${table}` : table
  }
}

function row(cells: readonly string[]): string {
  return `| ${cells.map((c) => c.replaceAll('|', '\\|')).join(' | ')} |`
}

class Column {
  label: string
  left: number
  right: number
  estimated: boolean

  constructor(label: string, left: number, right: number, estimated = false) {
    this.label = label
    this.left = left
    this.right = right
    this.estimated = estimated
  }

  get center(): number {
    return (this.left + this.right) / 2
  }
}

/** The tables among `frags`, and the fragments that are not part of any table. */
export function findTables(
  frags: readonly Frag[], headerFonts: ReadonlySet<string>, stopFonts: ReadonlySet<string>, middle: number,
): [Table[], Frag[]] {
  const used = new Set<Frag>()
  const tables: Table[] = []
  const groups = byTop(frags.filter((f) => headerFonts.has(f.font)))
  for (const group of groups) {
    const titles = groups.filter((g) => 0 < group[0]!.top - g[0]!.top && group[0]!.top - g[0]!.top <= TITLE_RANGE)
    for (const header of split(group, middle, titleSplit(titles, middle))) {
      if (header.length < 2 || header.some((f) => used.has(f))) continue
      const table = build(header, frags, headerFonts, stopFonts, used)
      if (table !== null) tables.push(table)
    }
  }
  return [tables, frags.filter((f) => !used.has(f))]
}

function byTop(frags: readonly Frag[]): Frag[][] {
  const groups: Frag[][] = []
  for (const frag of [...frags].sort((a, b) => a.top - b.top || a.left - b.left)) {
    const last = groups.at(-1)
    if (last && frag.top - last[0]!.top <= LINE_TOLERANCE) last.push(frag)
    else groups.push([frag])
  }
  for (const group of groups) group.sort((a, b) => a.left - b.left)
  return groups
}

function titleSplit(titles: Frag[][], middle: number): number | null {
  for (const titleRow of titles) {
    if (titleRow.some((f) => f.right <= middle) && titleRow.some((f) => f.left >= middle)) {
      return Math.min(...titleRow.filter((f) => f.left >= middle).map((f) => f.left))
    }
  }
  return null
}

function split(group: Frag[], middle: number, title: number | null): Frag[][] {
  if (!group.some((f) => f.left < middle && middle < f.right)) {
    const left = group.filter((f) => f.right <= middle)
    const right = group.filter((f) => f.left >= middle)
    if (!left.length || !right.length) return [group]
    const gaps = group.slice(1).map((b, i) => b.left - group[i]!.right)
    const [across] = gaps.splice(left.length - 1, 1)
    if (gaps.every((gap) => gap < across!)) return [left, right]
    return [group]
  }
  if (title !== null) {
    const left = group.filter((f) => f.left < title)
    const right = group.filter((f) => f.left >= title)
    if (left.length >= 2 && right.length >= 2) return [left, right]
  }
  return [group]
}

function build(
  header: Frag[], frags: readonly Frag[], headerFonts: ReadonlySet<string>, stopFonts: ReadonlySet<string>, used: Set<Frag>,
): Table | null {
  let columns = header.flatMap(headerColumns)
  const top = header[0]!.top
  const left = header[0]!.left
  const right = Math.max(...header.map((f) => f.right))
  const below = frags.filter((f) => f.top > top + LINE_TOLERANCE && !used.has(f) && f.left <= right + SIDE_PAD && f.right >= left - SIDE_PAD)
  const lines: Frag[][] = []
  let previous = top
  let pitch: number | null = null
  for (const line of byTop(below)) {
    const gap = line[0]!.top - previous
    if (gap > (pitch === null ? FIRST_ROW_GAP : pitch + PITCH_SLACK)) break
    if (line.some((f) => headerFonts.has(f.font) || stopFonts.has(f.font))) break
    const start = line[0]!.text.replace(LEADING_SPACES, '')
    if (start.startsWith('*') || start.startsWith('†')) break
    if (lines.length && pitch === null) pitch = gap
    lines.push(line)
    previous = line[0]!.top
  }
  if (!lines.length) return null
  const upper = frags.filter((f) => headerFonts.has(f.font) && !used.has(f) && 0 < top - f.top && top - f.top <= UPPER_GAP &&
    f.left > left + LINE_TOLERANCE && f.right > left && f.left < right)
  const members = [...header, ...upper, ...lines.flat()]
  for (const frag of members) used.add(frag)
  const rows = lines.map(chunks)
  columns = refine(columns, header, rows)
  const caption = joinUpper(upper, columns)
  const body: string[][] = []
  for (const line of rows) {
    const found = cells(line, columns)
    const filled = found.filter((c) => c).length
    if (body.length && filled && (!found[0] || (found.length >= 3 && filled * 2 < found.length))) {
      body[body.length - 1] = body.at(-1)!.map((a, i) => pyStrip(`${a} ${found[i]!}`))
    } else {
      body.push(found)
    }
  }
  return new Table(
    Math.min(...[...header, ...upper].map((f) => f.top)), Math.min(...members.map((f) => f.left)),
    Math.max(...members.map((f) => f.right)), columns.map((c) => c.label), body, caption,
  )
}

/** The fragments of one row, with neighbours closer than a column gap joined into one cell. */
function chunks(line: Frag[]): Frag[] {
  const result: Frag[] = []
  for (const frag of line) {
    const last = result.at(-1)
    if (last !== undefined && frag.left - last.right < COLUMN_GAP) {
      const gap = frag.left - last.right > 1 ? ' ' : ''
      result[result.length - 1] = last.with(Math.max(last.right, frag.right) - last.left, [...last.segments, segment(gap), ...frag.segments])
    } else {
      result.push(frag)
    }
  }
  return result
}

function headerColumns(frag: Frag): Column[] {
  const text = squash(frag.text)
  const tokens = text.split(' ')
  if (tokens.length > 1 && tokens.every((t) => CODE.test(t))) {
    return evenSpans(frag, tokens).map(([a, b], i) => new Column(tokens[i]!, a, b, true))
  }
  return [new Column(text, frag.left, frag.right)]
}

/**
 * Splits a header column wherever one row has separate cells under it.
 *
 * A column whose position is estimated from a merged header fragment is never split.
 */
function refine(columns: Column[], header: Frag[], rows: Frag[][]): Column[] {
  const edges = edgesOf(columns)
  const refined: Column[] = []
  for (const [i, column] of columns.entries()) {
    let under: Frag[] | null = null
    for (const cellsRow of rows) {
      const inside = cellsRow.filter((f) => edges[i]! <= (f.left + f.right) / 2 && (f.left + f.right) / 2 < edges[i + 1]!)
      if (under === null || inside.length > under.length) under = inside
    }
    if (under!.length < 2 || column.estimated) {
      refined.push(column)
      continue
    }
    const source = header.find((f) => f.left <= column.center && column.center <= f.right)
    if (source === undefined) throw new StopIteration('')
    const tokens = squash(source.text).split(' ')
    const parts = under!.map((f) => new Column('', f.left, f.right))
    groups(source, tokens, parts).forEach((label, k) => {
      parts[k]!.label = label
    })
    refined.push(...parts)
  }
  return refined
}

function edgesOf(columns: Column[]): number[] {
  const inner = columns.slice(1).map((b, i) => (columns[i]!.right + b.left) / 2)
  return [-Infinity, ...inner, Infinity]
}

function joinUpper(upper: Frag[], columns: Column[]): string[] {
  const edges = edgesOf(columns)
  const caption: string[] = []
  for (const frag of [...upper].sort((a, b) => a.left - b.left)) {
    const inside = columns.filter((_, i) => frag.left < edges[i + 1]! && frag.right > edges[i]!)
    const text = squash(frag.text)
    if (inside.length === 1) inside[0]!.label = `${text} ${inside[0]!.label}`
    else caption.push(text)
  }
  return caption
}

function cells(line: Frag[], columns: Column[]): string[] {
  const pieces = line.map(tokensOf)
  const counts = line.map((f, i) => Math.max(1, Math.min(pieces[i]!.length,
    columns.filter((c) => f.left - CENTER_SLACK <= c.center && c.center <= f.right + CENTER_SLACK).length)))
  const total = () => counts.reduce((a, b) => a + b, 0)
  for (const [i, tokens] of pieces.entries()) {
    if (total() >= columns.length) break
    counts[i] = tokens.length
  }
  const result: string[] = columns.map(() => '')
  if (total() === columns.length) {
    let index = 0
    for (const [k, frag] of line.entries()) {
      for (const group of groups(frag, pieces[k]!, columns.slice(index, index + counts[k]!))) {
        result[index] = group
        index += 1
      }
    }
    return result
  }
  for (const [k, frag] of line.entries()) {
    const tokens = pieces[k]!
    const targets: [string, number][] = counts[k] === 1
      ? [[squash(frag.text), (frag.left + frag.right) / 2]]
      : tokenSpans(frag, tokens).map(([a, b], j) => [tokens[j]!, (a + b) / 2])
    for (const [text, center] of targets) {
      const index = pyMin([...columns.keys()], (i) => Math.abs(columns[i]!.center - center))
      result[index] = pyStrip(`${result[index]!} ${text}`)
    }
  }
  return result
}

function tokensOf(frag: Frag): string[] {
  const tokens: string[] = []
  for (const word of squash(frag.text).split(' ')) {
    if (tokens.length && word.startsWith('[')) tokens[tokens.length - 1] = `${tokens.at(-1)!} ${word}`
    else tokens.push(word)
  }
  return tokens
}

/** Splits the words of `frag` among `columns` at the spaces nearest the gaps between the columns. */
function groups(frag: Frag, tokens: string[], columns: Column[]): string[] {
  if (columns.length === 1) return [tokens.join(' ')]
  if (tokens.length === columns.length) return tokens
  const spans = tokenSpans(frag, tokens)
  const spaces = spans.slice(1).map((b, i) => (spans[i]![1] + b[0]) / 2)
  const breaks: number[] = []
  for (const [j, edge] of edgesOf(columns).slice(1, -1).entries()) {
    const first = breaks.length ? breaks.at(-1)! + 1 : 0
    const last = spaces.length - (columns.length - 2 - j)
    if (first >= last) break
    breaks.push(pyMin(range(first, last), (k) => Math.abs(spaces[k]! - edge)))
  }
  const bounds = [0, ...breaks.map((b) => b + 1), tokens.length]
  const found = bounds.slice(1).map((b, i) => tokens.slice(bounds[i], b).join(' '))
  return [...found, ...Array<string>(Math.max(0, columns.length - found.length)).fill('')]
}

function range(start: number, stop: number): number[] {
  return Array.from({ length: Math.max(0, stop - start) }, (_, i) => start + i)
}

/** Token spans spaced at one pitch from the first token's centre to the last's, as table columns are. */
function evenSpans(frag: Frag, tokens: string[]): [number, number][] {
  const spans = tokenSpans(frag, tokens)
  const first = (spans[0]![0] + spans[0]![1]) / 2
  const last = (spans.at(-1)![0] + spans.at(-1)![1]) / 2
  const pitch = (last - first) / (tokens.length - 1)
  return tokens.map((_, i) => [first + i * pitch - pitch / 2, first + i * pitch + pitch / 2])
}

function tokenSpans(frag: Frag, tokens: string[]): [number, number][] {
  const total = tokens.reduce((sum, t) => sum + pyLen(t), 0) + tokens.length - 1
  const spans: [number, number][] = []
  let offset = 0
  for (const token of tokens) {
    spans.push([frag.left + (frag.width * offset) / total, frag.left + (frag.width * (offset + pyLen(token))) / total])
    offset += pyLen(token) + 1
  }
  return spans
}

/** `re.sub(r"\s+", " ", text).strip()`. */
export function squash(text: string): string {
  return pyStrip(text.replace(SPACES, ' '))
}
