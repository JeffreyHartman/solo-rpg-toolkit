/**
 * The Books screen on the server: the book importers, the player's pick for each, its check and its import.
 *
 * A `BookImporter` turns the player's own PDFs into local data (a book import, ADR 0008). The shelf lists the PDFs of a
 * pick and hands them to the importer, so an importer never walks a folder. Picks and the report of the last import are
 * saved in the user config (`userconfig.ts`), so they survive a restart.
 */
import type { BookCheck, BookReport, BookRow, BookStatus, FoundBook } from '@solo-rpg/shared/protocol'
import { statSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { basename } from 'node:path'
import { BookError } from './errors.ts'
import { isDirAsync, isFileAsync, statOrNull } from './files.ts'
import { dictAt, isDict } from './narrow.ts'
import { byCodePoint, pyDict, pyPath, pyRepr, type PyValue } from './python.ts'
import { saveValue, savedValue } from './userconfig.ts'

/** Called with (done, total) as a check or an import works through the PDFs. */
export type Progress = (done: number, total: number) => void

const BOOKS_KEY = 'books'
const BROWSE_KEY = 'browse'

/** What an import gives: the lines of its report, and whether every book went in. */
export type ImportReport = Omit<BookReport, 'date'>

/** What the user config keeps for one importer, null for a part with no valid value. */
interface SavedImporter {
  pick: string[] | null
  report: BookReport | null
}

/**
 * One row of the Books screen. The importer knows where its output goes. `detect` and `run` do their slow
 * work off the event loop, so a slow tool or drive never blocks the server.
 */
export interface BookImporter {
  readonly title: string
  /** A hidden importer, such as the test one, has a row only when the shelf shows hidden importers. */
  readonly hidden: boolean
  /** Recognise the books among `pdfs` without importing any. Call `progress` after each PDF. */
  detect(pdfs: readonly string[], progress: Progress): Promise<BookCheck>
  /** Import the books of `found`, which `detect` returned. Call `progress` after each one. */
  run(found: readonly FoundBook[], progress: Progress): Promise<ImportReport>
  /** What is imported now, read from the importer's output. */
  status(): BookStatus
}

/** The status of an importer whose output is `files`, those of its `total` books that exist. */
export function statusOfFiles(files: readonly string[], total: number): BookStatus {
  const newest = files.length ? Math.max(...files.map((file) => statSync(file).mtimeMs)) : 0
  return { have: files.length, total, date: newest ? localDate(new Date(newest)) : null }
}

/** `date.isoformat()` of the local date of `when`. */
function localDate(when: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${String(when.getFullYear()).padStart(4, '0')}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`
}

/** The folder that holds `path`: `/` for the root, and `.` for a bare name. */
export function parentOf(path: string): string {
  const normal = pyPath(path)
  const anchor = /^\/*/.exec(normal)![0]
  const parts = normal.slice(anchor.length).split('/').filter((part) => part !== '' && part !== '.')
  return anchor + parts.slice(0, -1).join('/') || '.'
}

/**
 * The PDFs of a pick: each PDF it names, and every PDF in each folder it names and in their subfolders. The PDFs of a
 * folder come before those of its subfolders, each by name.
 *
 * Symlinked folders are not followed, so a link loop cannot hang the walk. Hidden files and folders are left out.
 */
export async function pickPdfs(pick: readonly string[]): Promise<string[]> {
  const pdfs: string[] = []
  for (const entry of pick) {
    const path = pyPath(entry)
    if (await isDirAsync(path)) await walk(path, pdfs)
    else if ((await isFileAsync(path)) && isPdfName(basename(path))) pdfs.push(path)
  }
  return pdfs
}

/** Add to `pdfs` the PDFs of `folder`, then those of each subfolder, by name. */
async function walk(folder: string, pdfs: string[]): Promise<void> {
  let entries
  try {
    entries = await readdir(folder, { withFileTypes: true })
  } catch {
    return
  }
  const folders: string[] = []
  const files: string[] = []
  for (const entry of entries) {
    const path = pyPath(folder, entry.name)
    const isLink = entry.isSymbolicLink()
    if (entry.isDirectory() || (isLink && (await isDirAsync(path)))) {
      if (!isLink) folders.push(entry.name)
    } else {
      files.push(entry.name)
    }
  }
  for (const name of files.sort(byCodePoint)) if (isPdfName(name)) pdfs.push(pyPath(folder, name))
  for (const name of folders.filter((f) => !f.startsWith('.')).sort(byCodePoint)) await walk(pyPath(folder, name), pdfs)
}

/** Whether a file name is a PDF that a pick holds: a `.pdf` name that is not hidden. */
export function isPdfName(name: string): boolean {
  return name.toLowerCase().endsWith('.pdf') && !name.startsWith('.')
}

/** The shown importers, their saved picks and reports, and the latest check of each on this server. */
export class BookShelf {
  private readonly importers: ReadonlyMap<string, BookImporter>
  private readonly config: string
  private readonly showHidden: boolean
  private readonly today: () => Date
  private readonly checks = new Map<string, BookCheck>()

  constructor(importers: ReadonlyMap<string, BookImporter>, config: string, showHidden = false, today: () => Date = () => new Date()) {
    this.importers = importers
    this.config = config
    this.showHidden = showHidden
    this.today = today
  }

  /** The ids of the shown importers. */
  ids(): string[] {
    return [...this.importers].filter(([, importer]) => this.showHidden || !importer.hidden).map(([id]) => id)
  }

  /**
   * One row for each shown importer: `{id, title, status, pick, missing, check, report}`.
   *
   * `missing` lists the paths of the pick that are not there, for example on a drive that is not mounted. `check` is
   * the latest check of this server, or null; `report` is the saved report of the last import.
   */
  async rows(): Promise<BookRow[]> {
    const rows: BookRow[] = []
    for (const id of this.ids()) {
      const importer = this.importers.get(id)!
      const { pick, report } = this.saved(id)
      rows.push({
        id,
        title: importer.title,
        status: importer.status(),
        pick,
        missing: await missingOf(pick ?? []),
        check: this.checks.get(id) ?? null,
        report,
      })
    }
    return rows
  }

  /** Save `paths`, absolute paths of folders or PDFs, as the pick of the importer, and forget its last check. */
  async choose(importerId: string, paths: readonly unknown[]): Promise<void> {
    this.importer(importerId)
    const pick = paths.filter((path) => typeof path === 'string')
    if (!pick.length || pick.length < paths.length || !(await allPickable(pick))) {
      throw new BookError('a pick is one or more full paths of folders or PDFs')
    }
    this.save(importerId, 'pick', pick)
    this.checks.delete(importerId)
    const first = pyPath(pick[0]!)
    saveValue(this.config, BROWSE_KEY, (await isDirAsync(first)) ? first : parentOf(first))
  }

  /** Recognise the books of the saved pick, and keep the result for `runImport`. Nothing is imported. */
  async check(importerId: string, progress: Progress): Promise<BookCheck> {
    const importer = this.importer(importerId)
    const { pick } = this.saved(importerId)
    if (!pick) throw new BookError('Choose a folder or PDFs first.')
    const missing = await missingOf(pick)
    if (missing.length) throw new BookError(`${missing[0]} is not there. Is the drive mounted?`)
    const pdfs = await pickPdfs(pick)
    progress(0, pdfs.length)
    const detection = await importer.detect(pdfs, progress)
    this.checks.set(importerId, detection)
    return detection
  }

  /** Import the books that the latest check found, checking the pick first when this server has not, and save the report. */
  async runImport(importerId: string, progress: Progress): Promise<ImportReport> {
    const importer = this.importer(importerId)
    const detection = this.checks.get(importerId) ?? (await this.check(importerId, () => {}))
    if (!detection.found.length) throw new BookError('The pick holds none of these books. Choose another folder.')
    progress(0, detection.found.length)
    const report = await importer.run(detection.found, progress)
    this.save(importerId, 'report', { date: localDate(this.today()), lines: report.lines, ok: report.ok })
    return report
  }

  /** The folder the browse dialog opens first: the folder of the last pick while it exists, else `home`. */
  async browseStart(home: string): Promise<string> {
    const last = savedValue(this.config, BROWSE_KEY)
    return typeof last === 'string' && last && (await isDirAsync(last)) ? last : pyPath(home)
  }

  private importer(importerId: string): BookImporter {
    if (!this.ids().includes(importerId)) throw new BookError(`no importer ${pyRepr(importerId)}`)
    return this.importers.get(importerId)!
  }

  private saved(importerId: string): SavedImporter {
    const { pick, report } = dictAt(this.savedImporters(), importerId)
    return { pick: isPick(pick) ? pick : null, report: isReport(report) ? report : null }
  }

  private save(importerId: string, key: keyof SavedImporter, value: PyValue): void {
    const all = this.savedImporters()
    const importer = dictAt(all, importerId)
    importer[key] = value
    all[importerId] = importer
    saveValue(this.config, BOOKS_KEY, all)
  }

  private savedImporters(): Record<string, PyValue> {
    const importers = savedValue(this.config, BOOKS_KEY)
    return isDict(importers) ? importers : pyDict()
  }
}

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isPick(value: unknown): value is string[] {
  return isTextList(value) && value.length > 0
}

function isReport(value: unknown): value is BookReport {
  return isDict(value) && typeof value.date === 'string' && isTextList(value.lines) && typeof value.ok === 'boolean'
}

/** The paths of a pick that are not there, for example on a drive that is not mounted. */
async function missingOf(pick: readonly string[]): Promise<string[]> {
  const missing: string[] = []
  for (const path of pick) if ((await statOrNull(pyPath(path))) === null) missing.push(path)
  return missing
}

async function allPickable(paths: readonly string[]): Promise<boolean> {
  for (const path of paths) if (!(await pickable(path))) return false
  return true
}

async function pickable(path: string): Promise<boolean> {
  const normal = pyPath(path)
  if (!normal.startsWith('/')) return false
  return (await isDirAsync(normal)) || ((await isFileAsync(normal)) && isPdfName(basename(normal)))
}
