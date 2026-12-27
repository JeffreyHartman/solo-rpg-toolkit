/**
 * The OSE rows of the Books screen, ported from `ose_import/importer.py`: a `BookImporter` for each set of booklets,
 * Classic and Advanced Fantasy, and one for the one-volume tomes.
 */
import type { BookCheck, BookStatus, FoundBook } from '@solo-rpg/shared/protocol'
import { basename } from 'node:path'
import { statusOfFiles, type BookImporter, type ImportReport, type Progress } from '../books.ts'
import { isFile } from '../files.ts'
import { pyIntOf, pyIsDigit, pyPath, pySplit, pySplitlines, pyStrip } from '../python.ts'
import { checkOutsideGit, importBook, newlines, OseImportError, pdftohtmlExtract, PLUGIN, runTool, strayOverrides, type Extractor } from './cli.ts'
import { LayoutError, parsePdftohtml } from './layout.ts'
import {
  ADVANCED_CHARACTERS, ADVANCED_MAGIC, ADVANCED_MONSTERS, ADVANCED_TREASURES, ADVENTURES, CLASSIC_CHARACTERS, CLASSIC_MAGIC,
  CLASSIC_MONSTERS, CLASSIC_TREASURES, FRONT_PAGES, RefusedBookError, recogniseFront, SPECS, UnrecognisedBookError,
  UnsupportedBookError, type BookSpec,
} from './spec.ts'

export const CLASSIC: readonly BookSpec[] = [ADVENTURES, CLASSIC_CHARACTERS, CLASSIC_MAGIC, CLASSIC_MONSTERS, CLASSIC_TREASURES]
export const ADVANCED: readonly BookSpec[] = [ADVANCED_CHARACTERS, ADVANCED_MAGIC, ADVANCED_MONSTERS, ADVANCED_TREASURES]
export const TOMES_ROW = 'OSE Tomes'

/** Reads the pdftohtml XML of pages 1 to `last` of a PDF. */
export type FrontReader = (pdf: string, last: number) => string | Promise<string>
/** Reads the page count of a PDF. */
export type PageCounter = (pdf: string) => number | Promise<number>

/** The page count that `pdfinfo` reads from the PDF. `tool` is the program to run in place of the `pdfinfo` that the PATH names. */
export async function pdfinfoPages(pdf: string, tool = 'pdfinfo'): Promise<number> {
  const done = await runTool(tool, [pdf])
  for (const line of pySplitlines(newlines(done.stdout))) {
    const fields = pySplit(line)
    if (fields[0] === 'Pages:' && fields.length > 1 && pyIsDigit(fields[1]!)) return pyIntOf(fields[1]!)
  }
  throw new OseImportError(`pdfinfo found no page count: ${pyStrip(newlines(done.stderr))}`)
}

/**
 * Imports the booklets of one OSE set into `<rulesDir>/ose/`.
 *
 * A check reads the first pages of each PDF, and the page count only of one whose cover matches a booklet.
 */
export class OseImporter implements BookImporter {
  readonly hidden = false
  readonly title: string
  private readonly specs: readonly BookSpec[]
  private readonly rulesDir: string
  private readonly extract: Extractor
  private readonly readFront: FrontReader
  private readonly countPages: PageCounter

  constructor(
    title: string,
    specs: readonly BookSpec[],
    rulesDir: string,
    extract: Extractor = (pdf) => pdftohtmlExtract(pdf),
    readFront: FrontReader = pdftohtmlExtract,
    countPages: PageCounter = pdfinfoPages,
  ) {
    this.title = title
    this.specs = [...specs]
    this.rulesDir = rulesDir
    this.extract = extract
    this.readFront = readFront
    this.countPages = countPages
  }

  async detect(pdfs: readonly string[], progress: Progress): Promise<BookCheck> {
    const found: FoundBook[] = []
    const unrecognised: string[] = []
    const refused: string[] = []
    const skipped: string[] = []
    for (const [i, pdf] of pdfs.entries()) {
      try {
        const front = parsePdftohtml(await this.readFront(pdf, FRONT_PAGES))
        const spec = await recogniseFront(front, () => this.countPages(pdf), SPECS)
        if (this.specs.includes(spec)) found.push({ book: spec.name, pdf })
        else unrecognised.push(pdf)
      } catch (error) {
        if (error instanceof UnsupportedBookError) skipped.push(`${basename(pdf)}: ${error.message}`)
        else if (error instanceof RefusedBookError) refused.push(`${basename(pdf)}: ${error.message}`)
        else if (error instanceof UnrecognisedBookError || error instanceof LayoutError || error instanceof OseImportError) unrecognised.push(pdf)
        else throw error
      }
      progress(i + 1, pdfs.length)
    }
    return { found, unrecognised, refused, skipped }
  }

  async run(found: readonly FoundBook[], progress: Progress): Promise<ImportReport> {
    try {
      checkOutsideGit(this.rulesDir)
    } catch (error) {
      if (error instanceof OseImportError) return { lines: [error.message], ok: false }
      throw error
    }
    const lines: string[] = []
    let ok = true
    for (const [i, book] of found.entries()) {
      try {
        const report = await importBook(book.pdf, this.rulesDir, this.extract, this.specs)
        const total = report.found.length + report.missing.length
        let line = `${report.spec.name}: `
        line += total ? `found ${report.found.length} of ${total} rule index sections, ` : ''
        line += `written to ${report.path}`
        if (report.missing.length) {
          line += `; missing: ${report.missing.join(', ')}`
          ok = false
        }
        lines.push(line)
        if (report.unmatched.length) {
          lines.push(`${report.spec.name}: overrides that matched no table: ${report.unmatched.join('; ')}`)
          ok = false
        }
      } catch (error) {
        if (!(error instanceof OseImportError)) throw error
        lines.push(error.message)
        ok = false
      }
      progress(i + 1, found.length)
    }
    const stray = strayOverrides(this.rulesDir, SPECS)
    return { lines: [...lines, ...stray], ok: ok && !stray.length }
  }

  status(): BookStatus {
    const folder = pyPath(this.rulesDir, PLUGIN)
    const held = this.specs.filter((spec) => isFile(pyPath(folder, spec.file)))
    const status = statusOfFiles(held.map((spec) => pyPath(folder, spec.file)), this.specs.length)
    return { ...status, books: held.map((spec) => spec.name) }
  }
}
