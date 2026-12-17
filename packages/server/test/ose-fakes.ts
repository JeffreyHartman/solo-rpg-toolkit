/** Builds small synthetic pdftohtml XML for the OSE import tests, ported from `tests/ose_fakes.py`. It holds no book text. */
import type { Font } from '../src/ose-import/layout.ts'
import { bookSpec, type BookSpec } from '../src/ose-import/spec.ts'

export const H1: Font = ['CouncilOT', 51]
export const H2: Font = ['FuturaCon-Bol', 21]
export const H3: Font = ['FuturaCon-Bol', 18]
export const BODY: Font = ['MinionPro', 15]
export const BANNER: Font = ['CouncilOT', 90]
export const FOLIO: Font = ['MinionPro-Semibold', 14]

const FONTS = [H1, H2, H3, BODY, BANNER, FOLIO]

export const SPEC: BookSpec = bookSpec({
  name: 'Fake Booklet',
  file: 'fake.md',
  pageCount: 6,
  title: 'fake title',
  markers: ['fake contents'],
  skipPages: [1, 2],
  headingFonts: [[H1, 1], [H2, 2], [H3, 3]],
  ignoreFonts: [BANNER],
})

export function text(top: number, left: number, content: string, font: Font = BODY, size: { width?: number; height?: number } = {}): string {
  const { width = 100, height = 20 } = size
  return `<text top="${top}" left="${left}" width="${width}" height="${height}" font="${FONTS.indexOf(font)}">${content}</text>`
}

export function page(number: number, ...items: string[]): string {
  return `<page number="${number}" position="absolute" top="0" left="0" height="892" width="629">${items.join('')}</page>`
}

export function document(...pages: string[]): string {
  const specs = FONTS.map(([family, size], i) => `<fontspec id="${i}" size="${size}" family="ABCDEF+${family}" color="#000000"/>`).join('')
  return `<?xml version="1.0" encoding="UTF-8"?><pdf2xml producer="poppler" version="26.11.0">${specs}${pages.join('')}</pdf2xml>`
}

function range(start: number, stop: number): number[] {
  return Array.from({ length: Math.max(0, stop - start) }, (_, i) => start + i)
}

/** A document of `count` pages whose first pages carry the fake spec's markers and whose page 3 holds `body`. */
export function booklet(body: string[] = [], count = 6): string {
  const front = [page(1, text(10, 40, 'Fake Title')), page(2, text(10, 40, 'Fake Contents'))]
  return document(...front, page(3, ...body), ...range(4, count + 1).map((n) => page(n)))
}

/** Python's `str.title()` for the ASCII titles of the specs. */
function title(words: string): string {
  return words.replace(/[A-Za-z]+/g, (w) => w[0]!.toUpperCase() + w.slice(1).toLowerCase())
}

/** The first pages of a document that carries `spec`'s cover title and markers. */
export function frontPages(spec: BookSpec, cover?: string): string[] {
  const marks = spec.markers.join(' ')
  return [page(1, text(10, 40, cover ?? title(spec.title))), page(2, text(10, 40, marks))]
}

/** A document of the spec's page count (or `count`) whose page 6, the first kept page, holds `body`. */
export function bookletOf(spec: BookSpec, body: string[] = [], options: { count?: number; cover?: string } = {}): string {
  const n = options.count ?? spec.pageCount
  return document(...frontPages(spec, options.cover), ...range(3, n + 1).map((i) => page(i, ...(i === 6 ? body : []))))
}

/** A document of the spec's page count whose page 14, the first page a tome keeps, holds `body`. */
export function tomeOf(spec: BookSpec, body: string[] = []): string {
  return document(...frontPages(spec), ...range(3, spec.pageCount + 1).map((i) => page(i, ...(i === 14 ? body : []))))
}
