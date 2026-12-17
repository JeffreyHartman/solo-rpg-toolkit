/**
 * The Books screen on the server, ported from `books.py`: the book importers, the player's pick for each, its check
 * and its import.
 *
 * A `BookImporter` turns the player's own PDFs into local data (a book import, ADR 0008). The shelf lists the PDFs of
 * a pick and hands them to the importer, so an importer never walks a folder. Picks and the report of the last import
 * are saved in the user config (`userconfig.ts`), so they survive a restart.
 */
import { statSync, type Stats } from 'node:fs'
import { readdir, stat as statAsync } from 'node:fs/promises'
import { basename } from 'node:path'
import { BookError } from './errors.ts'
import { byCodePoint, pyCopy, pyDict, pyPath, pyRepr, pyTypeName, truthy, type PyDict, type PyValue } from './python.ts'
import { saveValue, savedValue } from './userconfig.ts'

/** Called with (done, total) as a check or an import works through the PDFs. */
export type Progress = (done: number, total: number) => void

export const BOOKS_KEY = 'books'
export const BROWSE_KEY = 'browse'

/** One PDF that an importer recognised, with the name of the book it is. `pdf` is the path as `str(Path)` prints it. */
export interface Found {
  readonly book: string
  readonly pdf: string
}

/**
 * What a check of a pick found: the books, the PDFs that are no book of the importer, the refusals, and the books that
 * the importer knows but does not support yet, which the screen lists as skipped rather than as a problem.
 */
export interface Detection {
  readonly found: readonly Found[]
  readonly unrecognised: readonly string[]
  readonly refused: readonly string[]
  readonly skipped: readonly string[]
}

/**
 * How many of the importer's books are imported, and the local date `YYYY-MM-DD` of the newest import, or null.
 * `books` names the imported books, for an importer that can tell them apart.
 */
export interface BookStatus {
  have: number
  total: number
  date: string | null
  books?: string[]
}

export interface ImportReport {
  readonly lines: readonly string[]
  readonly ok: boolean
}

/**
 * One row of the Books screen. The importer knows where its output goes. `detect` and `run` are async where Python
 * runs them in a thread, so a slow tool or drive never blocks the server.
 */
export interface BookImporter {
  readonly title: string
  /** A hidden importer, such as the test one, has a row only when the shelf shows hidden importers. */
  readonly hidden: boolean
  /** Recognise the books among `pdfs` without importing any. Call `progress` after each PDF. */
  detect(pdfs: readonly string[], progress: Progress): Promise<Detection>
  /** Import the books of `found`, which `detect` returned. Call `progress` after each one. */
  run(found: readonly Found[], progress: Progress): Promise<ImportReport>
  /** What is imported now, read from the importer's output. */
  status(): BookStatus
}

/** The status of an importer whose output is `files`, those of its `total` books that exist. */
export function statusOfFiles(files: readonly string[], total: number): BookStatus {
  const newest = files.length ? Math.max(...files.map((file) => statSync(file).mtimeMs)) : 0
  return { have: files.length, total, date: newest ? localDate(new Date(newest)) : null }
}

/** `date.isoformat()` of the local date of `when`. */
export function localDate(when: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${String(when.getFullYear()).padStart(4, '0')}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`
}

/** `os.stat` of `path`, following symlinks, or null where Python's `Path.exists` gives False. */
export function stat(path: string): Stats | null {
  try {
    return statSync(path)
  } catch {
    return null
  }
}

/** Python's `Path(path).is_dir()`. */
export function isDir(path: string): boolean {
  return stat(path)?.isDirectory() ?? false
}

/** Python's `Path(path).is_file()`. */
export function isFile(path: string): boolean {
  return stat(path)?.isFile() ?? false
}

/** `stat`, read off the event loop, so a drive that does not answer stops no other work. */
async function statOff(path: string): Promise<Stats | null> {
  try {
    return await statAsync(path)
  } catch {
    return null
  }
}

async function isDirOff(path: string): Promise<boolean> {
  return (await statOff(path))?.isDirectory() ?? false
}

async function isFileOff(path: string): Promise<boolean> {
  return (await statOff(path))?.isFile() ?? false
}

/** Python's `str(Path(path).parent)`. */
export function parentOf(path: string): string {
  const normal = pyPath(path)
  const anchor = /^\/*/.exec(normal)![0]
  const parts = normal.slice(anchor.length).split('/').filter((part) => part !== '' && part !== '.')
  return anchor + parts.slice(0, -1).join('/') || '.'
}

/**
 * The PDFs of a pick: each PDF it names, and every PDF in each folder it names and their subfolders, in the order of
 * Python's `os.walk` with sorted names.
 *
 * Symlinked folders are not followed, so a link loop cannot hang the walk. Hidden files and folders are left out. The
 * walk reads the disk off the event loop, as Python ran it in a thread.
 */
export async function pickPdfs(pick: readonly PyValue[]): Promise<string[]> {
  const pdfs: string[] = []
  for (const entry of pick) {
    const path = pathOf(entry)
    if (await isDirOff(path)) await walk(path, pdfs)
    else if ((await isFileOff(path)) && isPdfName(basename(path))) pdfs.push(path)
  }
  return pdfs
}

/** One step of `os.walk` with `followlinks=False`: the PDFs of `folder`, then those of each subfolder, by name. */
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
    if (entry.isDirectory() || (isLink && (await isDirOff(path)))) {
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

/** `str(Path(value))`: a TypeError, as Python raises, for a value that is no string. */
function pathOf(value: PyValue): string {
  if (typeof value !== 'string') throw new TypeError(`expected str, bytes or os.PathLike object, not ${pyTypeName(value)}`)
  return pyPath(value)
}

/** The items of `for p in value`, for a pick that a hand edit of the config left as any JSON value. */
function items(value: PyValue): PyValue[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string') return [...value]
  if (value !== null && typeof value === 'object') return Object.keys(value)
  if (value === null || value === undefined) return []
  throw new TypeError(`'${pyTypeName(value)}' object is not iterable`)
}

/** The shown importers, their saved picks and reports, and the latest check of each on this server. */
export class BookShelf {
  private readonly importers: ReadonlyMap<string, BookImporter>
  private readonly config: string
  private readonly showHidden: boolean
  private readonly today: () => Date
  private readonly checks = new Map<string, Detection>()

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
      const saved = this.saved(id)
      const pick = saved.pick ?? null
      const check = this.checks.get(id)
      rows.push({
        id,
        title: importer.title,
        status: importer.status(),
        pick,
        missing: await missingOf(truthy(pick) ? items(pick) : []),
        check: check === undefined ? null : checkPayload(check),
        report: saved.report ?? null,
      })
    }
    return rows
  }

  /** Save `paths`, absolute paths of folders or PDFs, as the pick of the importer, and forget its last check. */
  async choose(importerId: string, paths: readonly PyValue[]): Promise<void> {
    this.importer(importerId)
    if (!paths.length || !(await allPickable(paths))) throw new BookError('a pick is one or more full paths of folders or PDFs')
    this.save(importerId, 'pick', [...paths])
    this.checks.delete(importerId)
    const first = pyPath(paths[0] as string)
    saveValue(this.config, BROWSE_KEY, (await isDirOff(first)) ? first : parentOf(first))
  }

  /** Recognise the books of the saved pick, and keep the result for `runImport`. Nothing is imported. */
  async check(importerId: string, progress: Progress): Promise<Detection> {
    const importer = this.importer(importerId)
    const pick = this.saved(importerId).pick ?? null
    if (!truthy(pick)) throw new BookError('Choose a folder or PDFs first.')
    const missing = await missingOf(items(pick))
    if (missing.length) throw new BookError(`${missing[0] as string} is not there. Is the drive mounted?`)
    const pdfs = await pickPdfs(items(pick))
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
    this.save(importerId, 'report', pyDict<PyValue>([['date', localDate(this.today())], ['lines', [...report.lines]], ['ok', report.ok]]))
    return report
  }

  /** The folder the browse dialog opens first: the folder of the last pick while it exists, else `home`. */
  async browseStart(home: string): Promise<string> {
    const last = savedValue(this.config, BROWSE_KEY)
    return typeof last === 'string' && last && (await isDirOff(last)) ? last : pyPath(home)
  }

  private importer(importerId: string): BookImporter {
    if (!this.ids().includes(importerId)) throw new BookError(`no importer ${pyRepr(importerId)}`)
    return this.importers.get(importerId)!
  }

  private saved(importerId: string): PyDict {
    const books = savedValue(this.config, BOOKS_KEY)
    const saved = isDict(books) && Object.hasOwn(books, importerId) ? books[importerId] : null
    return isDict(saved) ? saved : pyDict()
  }

  private save(importerId: string, key: string, value: PyValue): void {
    const books = savedValue(this.config, BOOKS_KEY)
    const all = isDict(books) ? books : pyDict()
    const changed = pyCopy(this.saved(importerId))
    changed[key] = value
    all[importerId] = changed
    saveValue(this.config, BOOKS_KEY, all)
  }
}

/** One row of the `books` message. */
export interface BookRow {
  id: string
  title: string
  status: BookStatus
  pick: PyValue
  missing: PyValue[]
  check: { found: { book: string; pdf: string }[]; unrecognised: string[]; refused: string[]; skipped: string[] } | null
  report: PyValue
  error?: string
}

function isDict(value: PyValue): value is PyDict {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** The paths of a pick that are not there, for example on a drive that is not mounted. */
async function missingOf(pick: readonly PyValue[]): Promise<PyValue[]> {
  const missing: PyValue[] = []
  for (const path of pick) if ((await statOff(pathOf(path))) === null) missing.push(path)
  return missing
}

async function allPickable(paths: readonly PyValue[]): Promise<boolean> {
  for (const path of paths) if (typeof path !== 'string' || !(await pickable(path))) return false
  return true
}

async function pickable(path: string): Promise<boolean> {
  const normal = pyPath(path)
  if (!normal.startsWith('/')) return false
  return (await isDirOff(normal)) || ((await isFileOff(normal)) && isPdfName(basename(normal)))
}

function checkPayload(detection: Detection): NonNullable<BookRow['check']> {
  return {
    found: detection.found.map((f) => ({ book: f.book, pdf: f.pdf })),
    unrecognised: [...detection.unrecognised],
    refused: [...detection.refused],
    skipped: [...detection.skipped],
  }
}
