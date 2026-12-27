/**
 * Reads `pdftohtml -xml` output into pages of positioned text fragments.
 *
 * Each `<text>` element becomes a `Frag` with its font, position and styled segments. Nothing here knows about a
 * particular book.
 */
import { DOMParser, onWarningStopParsing, type Document, type Element, type Node } from '@xmldom/xmldom'

const SUBSET_PREFIX = /^[A-Z]{6}\+/

/** A font as pdftohtml names it: the family with no subset prefix, and the size. */
export type Font = readonly [family: string, size: number]

/** The key of `font` in a map or set, since two equal tuples are two arrays in JavaScript. */
export function fontKey(font: Font): string {
  return `${font[0]}\u0000${font[1]}`
}

/** Raised when the extractor output is not pdftohtml XML. */
export class LayoutError extends Error {
  override name = 'LayoutError'
}

export interface Segment {
  readonly text: string
  readonly bold: boolean
  readonly italic: boolean
}

export function segment(text: string, bold = false, italic = false): Segment {
  return { text, bold, italic }
}

/** One `<text>` element: where it sits on the page, its font, and its text in styled segments. */
export class Frag {
  readonly top: number
  readonly left: number
  readonly width: number
  readonly height: number
  readonly size: number
  readonly family: string
  readonly segments: readonly Segment[]

  constructor(top: number, left: number, width: number, height: number, size: number, family: string, segments: readonly Segment[]) {
    this.top = top
    this.left = left
    this.width = width
    this.height = height
    this.size = size
    this.family = family
    this.segments = segments
  }

  get text(): string {
    return this.segments.map((s) => s.text).join('')
  }

  /** The `fontKey` of the family and size. */
  get font(): string {
    return fontKey([this.family, this.size])
  }

  get right(): number {
    return this.left + this.width
  }

  /** A copy with `width` and `segments` changed, as `dataclasses.replace` makes it. */
  with(width: number, segments: readonly Segment[]): Frag {
    return new Frag(this.top, this.left, width, this.height, this.size, this.family, segments)
  }
}

export class Page {
  readonly number: number
  readonly width: number
  readonly height: number
  readonly frags: Frag[] = []

  constructor(number: number, width: number, height: number) {
    this.number = number
    this.width = width
    this.height = height
  }

  get text(): string {
    return this.frags.map((f) => f.text).join(' ')
  }
}

/** The pages of the pdftohtml XML `xml`. Throws `LayoutError` for text that is not pdftohtml XML. */
export function parsePdftohtml(xml: string): Page[] {
  const root = parseXml(xml).documentElement
  if (root?.tagName !== 'pdf2xml') throw new LayoutError('not pdftohtml XML: the root element is not pdf2xml')
  const fonts = new Map<string | null, [family: string, size: number]>()
  for (const spec of root.getElementsByTagName('fontspec')) {
    fonts.set(spec.getAttribute('id'), [(spec.getAttribute('family') ?? '').replace(SUBSET_PREFIX, ''), int(spec, 'size')])
  }
  return Array.from(root.getElementsByTagName('page'), (node) => {
    const page = new Page(int(node, 'number'), int(node, 'width'), int(node, 'height'))
    for (const text of node.getElementsByTagName('text')) {
      const [family, size] = fonts.get(text.getAttribute('font')) ?? ['', 0]
      page.frags.push(new Frag(
        int(text, 'top'), int(text, 'left'), int(text, 'width'), int(text, 'height'), size, family, [...segments(text, false, false)],
      ))
    }
    return page
  })
}

function parseXml(xml: string): Document {
  const problems: string[] = []
  const parser = new DOMParser({
    onError: (_level, message) => {
      problems.push(message)
      onWarningStopParsing()
    },
  })
  try {
    return parser.parseFromString(xml.replace(/^\ufeff/, ''), 'text/xml')
  } catch (error) {
    throw new LayoutError(`not pdftohtml XML: ${problems[0] ?? (error as Error).message}`, { cause: error })
  }
}

/** The whole number of the attribute `name` of `node`, or 0 when `node` has no such attribute. */
function int(node: Element, name: string): number {
  const value = node.getAttribute(name) ?? '0'
  if (!/^-?\d+$/.test(value)) throw new LayoutError(`not pdftohtml XML: the ${name} of a ${node.tagName} is '${value}', not a whole number`)
  return Number(value)
}

function* segments(node: Node, bold: boolean, italic: boolean): Generator<Segment> {
  for (const child of node.childNodes) {
    if (child.nodeType === child.TEXT_NODE) yield segment(child.nodeValue ?? '', bold, italic)
    else yield* segments(child, bold || child.nodeName === 'b', italic || child.nodeName === 'i')
  }
}
