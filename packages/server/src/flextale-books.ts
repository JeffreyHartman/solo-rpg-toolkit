/** The FlexTale row of the Books screen, ported from `flextale_books.py`: a `BookImporter` for the QuickStart tables. */
import { readdirSync } from 'node:fs'
import { isFile, statusOfFiles, type BookImporter, type BookStatus, type Detection, type Found, type ImportReport, type Progress } from './books.ts'
import {
  checkOutsideGit, FlextaleImportError, importFlextale, isQuickstart, loadOverrides, pdftotextExtract, type Extractor,
} from './flextale-import.ts'
import { byCodePoint, pyPath } from './python.ts'

export const BOOK = 'FlexTale QuickStart'
const FIRST_PAGE = 23
const LAST_PAGE = 65

/**
 * Imports the QuickStart tables into `<outDir>/tables/quickstart/`.
 *
 * A check reads the text of the QuickStart pages of each PDF, so a PDF is recognised by its content and not its name.
 */
export class FlextaleImporter implements BookImporter {
  readonly title = BOOK
  readonly hidden = false
  private readonly outDir: string
  private readonly extract: Extractor

  constructor(outDir: string, extract: Extractor = pdftotextExtract) {
    this.outDir = pyPath(outDir)
    this.extract = extract
  }

  async detect(pdfs: readonly string[], progress: Progress): Promise<Detection> {
    const found: Found[] = []
    const unrecognised: string[] = []
    for (const [index, pdf] of pdfs.entries()) {
      let quickstart
      try {
        quickstart = isQuickstart(await this.extract(pdf, 'layout', FIRST_PAGE, LAST_PAGE))
      } catch (error) {
        if (!(error instanceof FlextaleImportError)) throw error
        quickstart = false
      }
      if (quickstart && !found.length) found.push({ book: BOOK, pdf })
      else unrecognised.push(pdf)
      progress(index + 1, pdfs.length)
    }
    return { found, unrecognised, refused: [], skipped: [] }
  }

  async run(found: readonly Found[], progress: Progress): Promise<ImportReport> {
    let result
    try {
      checkOutsideGit(this.outDir)
      const overridesPath = pyPath(this.outDir, 'overrides.json')
      const overrides = isFile(overridesPath) ? loadOverrides(overridesPath) : null
      result = await importFlextale(found[0]!.pdf, this.outDir, this.extract, FIRST_PAGE, LAST_PAGE, overrides)
    } catch (error) {
      if (!(error instanceof FlextaleImportError)) throw error
      return { lines: [error.message], ok: false }
    }
    const lines = [`${BOOK}: ${result.written.length} tables written to ${this.outDir}`]
    for (const [name, reason] of Object.entries(result.skipped)) lines.push(`skipped ${name}: ${reason}`)
    for (const [name, bands] of Object.entries(result.flagged)) {
      lines.push(`${name}: bands ${bands.join(', ')} cannot be rolled for every context; add a 'set' override`)
    }
    progress(1, 1)
    return { lines, ok: !Object.keys(result.skipped).length }
  }

  status(): BookStatus {
    const folder = pyPath(this.outDir, 'tables', 'quickstart')
    let names: string[]
    try {
      names = readdirSync(folder)
    } catch {
      names = []
    }
    const files = names.filter((name) => name.endsWith('.json')).sort(byCodePoint).map((name) => pyPath(folder, name))
    const status = statusOfFiles(files, 1)
    return { have: Math.min(status.have, 1), total: 1, date: status.date }
  }
}
