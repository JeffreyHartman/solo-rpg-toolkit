/**
 * What each supported OSE booklet looks like, and the check that a PDF is one of them, ported from
 * `ose_import/spec.py`.
 *
 * A `BookSpec` holds the facts that differ between booklets: page count, cover title, marker text, the file it
 * writes, the pages to skip and the fonts that mean headings. Recognition reads only the page count and the text of
 * the first pages, never the file name.
 */
import { pyCasefold, pyRepr, pySplit } from '../python.ts'
import { fontKey, type Font, type Page } from './layout.ts'

export const FRONT_PAGES = 4

/** Raised when a PDF is not one of the supported booklets. */
export class UnrecognisedBookError extends Error {
  override name = 'UnrecognisedBookError'
}

/** Raised when a PDF is an OSE book that the importer will not convert: an unsupported tome, or another printing. */
export class RefusedBookError extends UnrecognisedBookError {
  override name = 'RefusedBookError'
}

/** Raised for an OSE book that no release supports yet. The Books screen lists it as skipped, not as an error. */
export class UnsupportedBookError extends RefusedBookError {
  override name = 'UnsupportedBookError'
}

export interface BookSpec {
  readonly name: string
  readonly file: string
  readonly pageCount: number
  readonly title: string
  readonly markers: readonly string[]
  readonly skipPages: ReadonlySet<number>
  /** The heading level of each font, keyed by `fontKey`. */
  readonly headingFonts: ReadonlyMap<string, number>
  /** The fonts whose text is dropped, as `fontKey`s. */
  readonly ignoreFonts: ReadonlySet<string>
  readonly columnSplit: number
  readonly pageNumberZone: number
  readonly pageOffset: number
}

/** A `BookSpec` with the defaults of the Python dataclass. The fonts are given as `Font` tuples. */
export function bookSpec(fields: {
  name: string
  file: string
  pageCount: number
  title: string
  markers: readonly string[]
  skipPages: Iterable<number>
  headingFonts: Iterable<readonly [Font, number]>
  ignoreFonts?: Iterable<Font>
  columnSplit?: number
  pageNumberZone?: number
  pageOffset?: number
}): BookSpec {
  return {
    name: fields.name,
    file: fields.file,
    pageCount: fields.pageCount,
    title: fields.title,
    markers: fields.markers,
    skipPages: new Set(fields.skipPages),
    headingFonts: new Map([...fields.headingFonts].map(([font, level]) => [fontKey(font), level])),
    ignoreFonts: new Set([...(fields.ignoreFonts ?? [])].map(fontKey)),
    columnSplit: fields.columnSplit ?? 0.5,
    pageNumberZone: fields.pageNumberZone ?? 0.95,
    pageOffset: fields.pageOffset ?? 2,
  }
}

const HEADINGS: [Font, number][] = [[['CouncilOT', 51], 1], [['FuturaCon-Bol', 21], 2], [['FuturaCon-Bol', 18], 3]]
const BANNER: Font[] = [['CouncilOT', 90]]
const CLASSIC = 'classic game set'
const ADVANCED = 'advanced expansion set'

function range(start: number, stop: number): number[] {
  return Array.from({ length: Math.max(0, stop - start) }, (_, i) => start + i)
}

/** The cover, a blank page, the credits, the contents and a one-page Introduction. The Introduction is Product Identity. */
const FRONT_MATTER = range(1, 6)

function booklet(
  setName: string, title: string, file: string, pageCount: number, marker: string, backMatter: number[],
  frontMatter: number[] = FRONT_MATTER,
): BookSpec {
  return bookSpec({
    name: `Old-School Essentials ${setName}: ${title}`,
    file,
    pageCount,
    title: pyCasefold(title),
    markers: ['table of contents', marker],
    skipPages: [...frontMatter, ...backMatter],
    headingFonts: HEADINGS,
    ignoreFonts: BANNER,
  })
}

export const ADVENTURES = booklet('Classic Fantasy', 'Adventures', 'adventures.md', 57, CLASSIC, range(48, 54))
export const CLASSIC_CHARACTERS = booklet(
  'Classic Fantasy', 'Characters', 'characters.md', 73, CLASSIC, range(64, 70), range(1, 10))
export const CLASSIC_MAGIC = booklet('Classic Fantasy', 'Magic', 'magic.md', 57, CLASSIC, range(48, 54))
export const CLASSIC_MONSTERS = booklet('Classic Fantasy', 'Monsters', 'monsters.md', 97, CLASSIC, range(88, 94))
export const CLASSIC_TREASURES = booklet('Classic Fantasy', 'Treasures', 'treasures.md', 65, CLASSIC, range(56, 62))
export const ADVANCED_CHARACTERS = booklet(
  'Advanced Fantasy', 'Characters', 'advanced-characters.md', 65, ADVANCED, range(56, 62), range(1, 8))
export const ADVANCED_MAGIC = booklet('Advanced Fantasy', 'Magic', 'advanced-magic.md', 57, ADVANCED, range(48, 54))
export const ADVANCED_MONSTERS = booklet('Advanced Fantasy', 'Monsters', 'advanced-monsters.md', 65, ADVANCED, range(56, 62))
export const ADVANCED_TREASURES = booklet(
  'Advanced Fantasy', 'Treasures', 'advanced-treasures.md', 65, ADVANCED, range(54, 62))

/**
 * A one-volume tome. Its front matter is the cover, a blank page, the credits, two pages of contents and the six pages
 * of the Introduction, and the part divider of Player Characters starts on page 14. The back matter is the indexes,
 * the licence and, in the Rules Tome, a reference sheet.
 */
function tome(setName: string, title: string, file: string, pageCount: number, marker: string, backMatter: number[]): BookSpec {
  return bookSpec({
    name: `Old-School Essentials ${setName}: ${title.replace('’', "'")}`,
    file,
    pageCount,
    title: pyCasefold(title),
    markers: ['table of contents', marker],
    skipPages: [...range(1, 14), ...backMatter],
    headingFonts: HEADINGS,
    ignoreFonts: [...BANNER, ['CouncilOT', 36]],
  })
}

export const PLAYERS_TOME = tome('Advanced Fantasy', 'Player’s Tome', 'players-tome.md', 257, 'advanced fantasy gaming', range(244, 258))
export const CLASSIC_RULES_TOME = tome(
  'Classic Fantasy', 'Rules Tome', 'rules-tome.md', 297, 'classic fantasy gaming', range(280, 298))

export const BOOKLETS: readonly BookSpec[] = [
  ADVENTURES, CLASSIC_CHARACTERS, CLASSIC_MAGIC, CLASSIC_MONSTERS, CLASSIC_TREASURES,
  ADVANCED_CHARACTERS, ADVANCED_MAGIC, ADVANCED_MONSTERS, ADVANCED_TREASURES,
]
export const TOMES: readonly BookSpec[] = [CLASSIC_RULES_TOME, PLAYERS_TOME]
export const SPECS: readonly BookSpec[] = [...BOOKLETS, ...TOMES]

/** Cover text of the tomes that no release supports, and their names. Each needs a real copy to calibrate. */
const UNSUPPORTED_COVERS: readonly [string, string][] = [
  ['referee’s tome', "Advanced Referee's Tome"],
]

/** What the front pages say before the page count is known: an unsupported tome, a book whose count is to check, or neither. */
type Candidate = { tome: string } | { spec: BookSpec } | { reasons: string[] }

function candidate(frontPages: readonly Page[], specs: readonly BookSpec[]): Candidate {
  const cover = frontPages.length ? pyCasefold(pySplit(frontPages[0]!.text).join(' ')).replaceAll("'", '’') : ''
  for (const [marker, name] of UNSUPPORTED_COVERS) if (cover.startsWith(marker)) return { tome: name }
  const front = pyCasefold(frontPages.slice(0, FRONT_PAGES).map((page) => page.text).join(' '))
  const reasons: string[] = []
  for (const spec of specs) {
    if (!cover.startsWith(spec.title)) continue
    const missing = spec.markers.filter((m) => !front.includes(m))
    if (!missing.length) return { spec }
    reasons.push(`${spec.name}: the first pages lack ${missing.map(pyRepr).join(', ')}`)
  }
  return { reasons }
}

function decide(found: Candidate, count: () => number): BookSpec {
  if ('tome' in found) throw new UnsupportedBookError(`${found.tome}: not supported yet: no test copy`)
  if ('spec' in found) {
    const pages = count()
    if (pages !== found.spec.pageCount) {
      throw new RefusedBookError(`${found.spec.name}: ${pages} pages, expected ${found.spec.pageCount}: another printing?`)
    }
    return found.spec
  }
  const reasons = found.reasons.length ? ` (${found.reasons.join('; ')})` : ''
  throw new UnrecognisedBookError(`not a supported OSE booklet${reasons}`)
}

/** The booklet of `specs` that `pages` is. Throws `RefusedBookError` or `UnrecognisedBookError`. */
export function recognise(pages: readonly Page[], specs: readonly BookSpec[] = SPECS): BookSpec {
  return decide(candidate(pages.slice(0, FRONT_PAGES), specs), () => pages.length)
}

/** `recognise` from the first `FRONT_PAGES` pages alone. `pageCount` is called only for a cover that matches. */
export async function recogniseFront(
  frontPages: readonly Page[], pageCount: () => number | Promise<number>, specs: readonly BookSpec[] = SPECS,
): Promise<BookSpec> {
  const found = candidate(frontPages, specs)
  const count = 'reasons' in found ? 0 : await pageCount()
  return decide(found, () => count)
}
