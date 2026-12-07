/**
 * Reads `pdftohtml -xml` output into pages of positioned text fragments, ported from `ose_import/layout.py`.
 *
 * Each `<text>` element becomes a `Frag` with its font, position and styled segments. Nothing here knows about a
 * particular book. `@xmldom/xmldom` parses the XML in place of `xml.etree.ElementTree`. A malformed document is a
 * `LayoutError` in both; its message names the expat error of Python for the common cases only.
 */
import { DOMParser, type Element as DomElement, type Node as DomNode } from '@xmldom/xmldom'
import { ValueError } from '../rng.ts'
import { pyIntOf } from '../python.ts'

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

/** An element as ElementTree holds it: the text before its first child, and the text after it in `tail`. */
interface Element {
  tag: string
  attrs: Map<string, string>
  text: string
  tail: string
  children: Element[]
}

/** The pages of the pdftohtml XML `xml`. Throws `LayoutError` for text that is not pdftohtml XML. */
export function parsePdftohtml(xml: string): Page[] {
  let root: Element
  try {
    root = parseXml(xml)
  } catch (error) {
    if (!(error instanceof XmlError)) throw error
    throw new LayoutError(`not pdftohtml XML: ${error.message}`, { cause: error })
  }
  if (root.tag !== 'pdf2xml') throw new LayoutError('not pdftohtml XML: root element is not pdf2xml')
  try {
    return pages(root)
  } catch (error) {
    if (!(error instanceof ValueError)) throw error
    throw new LayoutError(`not pdftohtml XML: ${error.message}`, { cause: error })
  }
}

function pages(root: Element): Page[] {
  const fonts = new Map<string | null, [string, number]>()
  for (const spec of iter(root, 'fontspec')) {
    fonts.set(spec.attrs.get('id') ?? null, [(spec.attrs.get('family') ?? '').replace(SUBSET_PREFIX, ''), int(spec, 'size')])
  }
  const result: Page[] = []
  for (const node of iter(root, 'page')) {
    const page = new Page(int(node, 'number'), int(node, 'width'), int(node, 'height'))
    for (const text of iter(node, 'text')) {
      const [family, size] = fonts.get(text.attrs.get('font') ?? null) ?? ['', 0]
      const top = int(text, 'top')
      const left = int(text, 'left')
      const width = int(text, 'width')
      const height = int(text, 'height')
      page.frags.push(new Frag(top, left, width, height, size, family, [...segments(text, false, false)]))
    }
    result.push(page)
  }
  return result
}

/** `int(node.get(name, "0"))`. */
function int(node: Element, name: string): number {
  return pyIntOf(node.attrs.get(name) ?? '0')
}

/** `Element.iter(tag)`: the element and its descendants with that tag, in document order. */
function* iter(node: Element, tag: string): Generator<Element> {
  if (node.tag === tag) yield node
  for (const child of node.children) yield* iter(child, tag)
}

function* segments(node: Element, bold: boolean, italic: boolean): Generator<Segment> {
  if (node.text) yield segment(node.text, bold, italic)
  for (const child of node.children) {
    yield* segments(child, bold || child.tag === 'b', italic || child.tag === 'i')
    if (child.tail) yield segment(child.tail, bold, italic)
  }
}

class XmlError extends Error {}

const ELEMENT_NODE = 1
const TEXT_NODE = 3
const CDATA_SECTION_NODE = 4

// XML 1.0 Char: the characters that expat accepts, which xmldom does not check.
const NOT_XML_CHAR = /[^\t\n\r -퟿-�\u{10000}-\u{10ffff}]/u
const CHAR_REF = /&#(?:x([0-9a-fA-F]+)|([0-9]+));/g

/** `ElementTree.fromstring` of `xml`. Throws `XmlError` where ElementTree raises `ParseError`. */
function parseXml(source: string): Element {
  // Expat reads a leading U+FEFF as the byte order mark of the UTF-8 that Python encodes.
  const xml = source.startsWith('\ufeff') ? source.slice(1) : source
  checkChars(xml)
  let doc
  try {
    doc = new DOMParser({ onError: (_level, message) => { throw new XmlError(message) } }).parseFromString(xml, 'text/xml')
  } catch (error) {
    if (error instanceof XmlError) throw new XmlError(expatMessage(xml, error.message), { cause: error })
    throw new XmlError(expatMessage(xml, error instanceof Error ? error.message : String(error)), { cause: error })
  }
  if (doc.documentElement === null) throw new XmlError(expatMessage(xml, 'missing root element'))
  return element(doc.documentElement)
}

function checkChars(xml: string): void {
  const bad = NOT_XML_CHAR.exec(xml)
  if (bad) throw new XmlError(`not well-formed (invalid token): ${position(xml, bad.index)}`)
  for (const ref of xml.matchAll(CHAR_REF)) {
    const code = ref[1] === undefined ? Number(ref[2]) : Number.parseInt(ref[1], 16)
    if (code > 0x10ffff || NOT_XML_CHAR.test(String.fromCodePoint(code))) {
      throw new XmlError(`reference to invalid character number: ${position(xml, ref.index)}`)
    }
  }
}

/** Expat's `line L, column C` of the UTF-16 index `at`: lines from 1, columns from 0 in characters. */
function position(xml: string, at: number): string {
  const before = xml.slice(0, at)
  const line = before.split(/\r\n?|\n/).length
  const start = Math.max(before.lastIndexOf('\n'), before.lastIndexOf('\r')) + 1
  return `line ${line}, column ${[...before.slice(start)].length}`
}

/**
 * The expat message of the error that xmldom reports as `message`. A document with no element, empty or text only,
 * gets the line and column that expat gives; the other errors get expat's words alone.
 */
function expatMessage(xml: string, message: string): string {
  const start = /^[\t\n\r ]*/.exec(xml)![0].length
  if (message.includes('missing root element')) {
    if (start === xml.length) return `no element found: ${position(xml, start)}`
    if (xml[start] !== '<') return `syntax error: ${position(xml, start)}`
  }
  const words: [RegExp, string][] = [
    [/missing root element|unexpected end of input|unclosed xml tag/, 'no element found'],
    [/tag mismatch|end tag name/i, 'mismatched tag'],
    [/entity not found/, 'undefined entity'],
    [/Extra content|Only one element/, 'junk after document element'],
    [/redefined/, 'duplicate attribute'],
    [/prefix is non-null/, 'unbound prefix'],
  ]
  return words.find(([pattern]) => pattern.test(message))?.[1] ?? 'not well-formed (invalid token)'
}

/** The ElementTree element of a DOM element: comments and processing instructions drop out of its text. */
function element(node: DomElement): Element {
  const tag = node.namespaceURI ? `{${node.namespaceURI}}${node.localName}` : node.tagName
  const attrs = new Map<string, string>()
  for (let i = 0; i < node.attributes.length; i++) {
    const attr = node.attributes.item(i)!
    if (attr.name === 'xmlns' || attr.prefix === 'xmlns') continue
    attrs.set(attr.namespaceURI ? `{${attr.namespaceURI}}${attr.localName}` : attr.name, attr.value)
  }
  const result: Element = { tag, attrs, text: '', tail: '', children: [] }
  let last: Element | null = null
  for (let child: DomNode | null = node.firstChild; child !== null; child = child.nextSibling) {
    if (child.nodeType === ELEMENT_NODE) {
      last = element(child as DomElement)
      result.children.push(last)
    } else if (child.nodeType === TEXT_NODE || child.nodeType === CDATA_SECTION_NODE) {
      if (last === null) result.text += child.nodeValue ?? ''
      else last.tail += child.nodeValue ?? ''
    }
  }
  return result
}
