/**
 * Builds table JSON from the text of the owner's FlexTale PDF, ported from `flextale_import.py`.
 *
 * `importFlextale` takes the PDF path and an output data folder, and writes
 * `<out>/tables/quickstart/<slug>-<context>.json`, which `loadTable` reads with `dataDir=<out>`. Text extraction is
 * injected so tests never need a PDF.
 *
 * An overrides file (`<out>/overrides.json` by default) corrects the book's own range errors after parsing and before
 * each table is validated. It maps a table name to a list of ops: `set` (match a band by `[min, max]`, then change its
 * `min`, `max` or `result`), `add`, `remove` and `replace` (swap in a full `ranges` list; the only op that can create a
 * table the parser missed).
 */
import { execFile } from 'node:child_process'
import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { isFile } from './books.ts'
import { COIN_AMOUNTS, parseCoinSlot } from './coins.ts'
import { CommandLineExit, readCommandLine, usageError } from './command-line.ts'
import { defaultDataDir } from '../../../plugins/flextale/server/index.ts'
import { specialRow } from '../../../plugins/flextale/server/treasure.ts'
import {
  JsonFloats, loadsWithFloats, PY_SPACE_CLASS, pyDict, pyDumps, pyEquals, pyInt, pyJsonErrorText, pyLen, pyMin,
  pyOSErrorText, pyPath, pyReadTextStrict, pyRepr, pyReprAt, pySplitlines, pyStr, pyStrAt, pyStrip, type PyDict,
  type PyValue, UnicodeDecodeError,
} from './python.ts'
import { loadTable, TableError } from './tables.ts'
import { gitWorkTree } from './worktree.ts'

/** Reads the text of pages `first` to `last` of `pdf`, in `layout` or `raw` mode, as `pdftotext` prints it. */
export type Extractor = (pdf: string, mode: 'layout' | 'raw', first: number, last: number) => Promise<string>

export const SOURCE = 'FlexTale Solo Adventuring Toolkit, QuickStart (imported by the owner)'
export const CONTEXTS = ['a', 'b', 'c', 'd'] as const
/** The first and the last PDF page of the QuickStart. */
export const FIRST_PAGE = 23
export const LAST_PAGE = 65

const S = PY_SPACE_CLASS
const NS = `[^${PY_SPACE_CLASS.slice(1)}`
const D = '\\p{Nd}'
const RANGE = `(?:${D}+(?:-${D}*)?|-)`
const ROW = new RegExp(`^(${S}*)(${RANGE})${S}+(${RANGE})${S}+(${RANGE})${S}+(${RANGE})(?:${S}+(${NS}.*))?$`, 'du')
const TITLE = new RegExp(`^${S}*FlexTable${S}+${D}+:${S}*QuickStart${S}+(${NS}.*?)${S}*$`, 'u')
const HEADER = new RegExp(`^(${S}*)A(${S}+)B(${S}+)C(${S}+)D(.*)$`, 'u')
const CHUNKS = new RegExp(`${NS}+(?: ${NS}+)*`, 'gu')
const PAGE_NUMBER = new RegExp(`^${S}*${D}+${S}*$`, 'u')
const TAIL = new RegExp(`^${S}*(${D}+)${S}*(.*)$`, 'du')
const LEADING_SPACE = new RegExp(`^${S}*`, 'u')

/** Raised when the PDF cannot be read or the output folder is not allowed. */
export class FlextaleImportError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'FlextaleImportError'
  }
}

/** The tables an import wrote, those it skipped with the reason, and the rows of each coin table that lack an amount for a level band. */
export interface ImportResult {
  written: string[]
  skipped: PyDict<string>
  flagged: PyDict<string[]>
}

interface Band {
  tokens: string[]
  lines: [number, string][]
}

interface LayoutTable {
  title: string
  posB: number
  posD: number
  systems: [number, string][]
  bands: Band[]
}

/** A table file as the import writes it. `ranges` holds the bands, which an override can make any JSON value. */
type Payload = PyDict & { ranges: PyValue[] }

/** The code point index in `text` of the UTF-16 index `index`, as Python counts a match position. */
function at(text: string, index: number): number {
  return pyLen(text.slice(0, index))
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

function chunks(text: string): { start: number; text: string }[] {
  return [...text.matchAll(CHUNKS)].map((m) => ({ start: at(text, m.index), text: m[0] }))
}

function parseLayout(text: string): LayoutTable[] {
  const tables: LayoutTable[] = []
  let current: LayoutTable | null = null
  let lastBand: Band | null = null
  const lines = pySplitlines(text)
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    i += 1
    const title = TITLE.exec(line)
    if (title) {
      current = { title: title[1]!, posB: 0, posD: 0, systems: [], bands: [] }
      tables.push(current)
      lastBand = null
      continue
    }
    if (current === null) continue
    const header = HEADER.exec(line)
    if (header) {
      current.posB = pyLen(header[1]!) + 1 + pyLen(header[2]!)
      current.posD = current.posB + 1 + pyLen(header[3]!) + 1 + pyLen(header[4]!)
      const tailStart = current.posD + 1
      if (!current.systems.length) {
        current.systems = chunks(header[5]!)
          .filter((chunk) => chunk.text !== 'Outcome')
          .map((chunk) => [tailStart + chunk.start, chunk.text])
      }
      continue
    }
    const row = ROW.exec(line)
    if (row && pyLen(row[1]!) < current.posB) {
      const tokens = [row[2]!, row[3]!, row[4]!, row[5]!]
      const linesOfBand: [number, string][] = []
      if (row[6]) linesOfBand.push([at(line, row.indices![6]![0]), row[6]])
      for (const [k, token] of tokens.entries()) {
        if (token !== '-' && token.endsWith('-') && i < lines.length) {
          const next = lines[i]!
          const tail = TAIL.exec(next)
          if (tail) {
            tokens[k] = token + tail[1]!
            if (tail[2]) linesOfBand.push([at(next, tail.indices![2]![0]), tail[2]])
            i += 1
          }
        }
      }
      lastBand = { tokens, lines: linesOfBand }
      current.bands.push(lastBand)
      continue
    }
    // The next page can open with the sidebar of the next table, so only a new row resumes the table.
    if (PAGE_NUMBER.test(line)) lastBand = null
    const stripped = pyStrip(line)
    if (lastBand && stripped && stripped !== 'QuickStart') {
      const indent = pyLen(LEADING_SPACE.exec(line)![0])
      if (indent >= current.posD + 2) lastBand.lines.push([indent, stripped])
    }
  }
  return tables
}

function parseRange(token: string): [number, number] | null {
  if (token === '-') return null
  const dash = token.indexOf('-')
  const low = dash < 0 ? token : token.slice(0, dash)
  const high = dash < 0 ? '' : token.slice(dash + 1)
  return [pyInt(low)!, pyInt(high || low)!]
}

function tablePayload(name: string, display: string, ranges: PyValue[]): Payload {
  return pyDict<PyValue>([
    ['name', name],
    ['display_name', display],
    ['description', `Imported from the owner's FlexTale PDF: ${display}.`],
    ['dice', 'd20'],
    ['source', SOURCE],
    ['ranges', ranges],
  ]) as Payload
}

function band(min: PyValue, max: PyValue, result: PyValue): PyDict {
  return pyDict<PyValue>([['min', min ?? null], ['max', max ?? null], ['result', result ?? null]])
}

function joinedText(band: Band): string {
  return band.lines.map(([, text]) => pyStrip(text)).join(' ')
}

/** One string per system column from a band's lines. Text that starts with a letter is a rule for every system. */
function systemValues(band: Band, systems: [number, string][]): string[] {
  if (!band.lines.length) return systems.map(() => '')
  if (/^[A-Za-z]/.test(band.lines[0]![1])) return systems.map(() => joinedText(band))
  const cells: string[][] = systems.map(() => [])
  const columns = systems.map((_, k) => k)
  for (const [col, text] of band.lines) {
    const values = chunks(text)
    for (const [n, chunk] of values.entries()) {
      const start = col + chunk.start
      // `pdftotext` can put a line out of line with the header, so a line with a value for each system goes by order.
      const column = values.length === systems.length ? n : pyMin(columns, (k) => Math.abs(systems[k]![0] - start))
      cells[column]!.push(chunk.text)
    }
  }
  return cells.map((cell) => cell.join(' / '))
}

function contextTables(table: LayoutTable): PyDict<Payload> {
  const tableSlug = slug(table.title)
  const out = pyDict<Payload>()
  let columns: [string, string[]][]
  if (table.systems.length) {
    const perBand = table.bands.map((b) => systemValues(b, table.systems))
    columns = table.systems.map(([, label], k) => [`-${slug(label)}`, perBand.map((values) => values[k]!)])
  } else {
    columns = [['', table.bands.map(joinedText)]]
  }
  for (const [index, context] of CONTEXTS.entries()) {
    for (const [suffix, results] of columns) {
      const ranges: PyValue[] = []
      for (const [k, b] of table.bands.entries()) {
        const span = parseRange(b.tokens[index]!)
        if (span !== null) ranges.push(band(span[0], span[1], results[k]))
      }
      const name = `quickstart/${tableSlug}-${context}${suffix}`
      const label = `${table.title} (context ${context.toUpperCase()}${suffix ? `, ${suffix.slice(1)})` : ')'}`
      out[name] = tablePayload(name, label, ranges)
    }
  }
  return out
}

const SIMPLE_AI = new RegExp(`Table${S}+${D}+:${S}*Simple AI (Outcomes|Targeting)`, 'u')
const SIMPLE_AI_NAMES: Record<string, string> = { Outcomes: 'simple-ai-action', Targeting: 'simple-ai-target' }
const SIMPLE_ROW = new RegExp(`^(${D}+)(?:-(${D}+))?${S}+(${NS}.*?)${S}*$`, 'u')

function simpleAiTables(raw: string): PyDict<Payload> {
  const out = pyDict<Payload>()
  const lines = pySplitlines(raw)
  for (const [i, line] of lines.entries()) {
    const match = SIMPLE_AI.exec(line)
    if (!match) continue
    const ranges: PyValue[] = []
    for (const rowLine of lines.slice(i + 2)) {
      const row = SIMPLE_ROW.exec(pyStrip(rowLine))
      if (!row) break
      const low = pyInt(row[1]!)!
      ranges.push(band(low, row[2] === undefined ? low : pyInt(row[2])!, row[3]))
    }
    const name = `quickstart/${SIMPLE_AI_NAMES[match[1]!]!}`
    out[name] = tablePayload(name, `Simple AI ${match[1]!}`, ranges)
  }
  return out
}

const COIN_TABLE = /^quickstart\/treasure-[a-z]+-coin-/

/** The rows of a coin table that should hold an amount for each level band and do not, as `min-max`. */
function shortCoinRows(name: string, payload: Payload): string[] {
  if (!COIN_TABLE.test(name)) return []
  return (payload.ranges as PyDict[])
    .filter((row) => specialRow(pyStr(row.result)) === undefined && Array.from({ length: COIN_AMOUNTS }, (_, i) => parseCoinSlot(pyStr(row.result), i)).includes(null))
    .map((row) => `${pyStr(row.min)}-${pyStr(row.max)}`)
}

/** The ops of each table that an overrides file names, and the numbers of the file that Python reads as a float. */
export interface Overrides {
  readonly tables: PyDict
  readonly floats: JsonFloats
}

/** Reads an overrides file; the shape is checked when the ops are applied. */
export function loadOverrides(path: string): Overrides {
  let text
  try {
    text = pyReadTextStrict(path)
  } catch (error) {
    if (error instanceof UnicodeDecodeError) {
      throw new FlextaleImportError(`cannot read overrides file ${path}: it is not UTF-8 text`, { cause: error })
    }
    if (!(error as NodeJS.ErrnoException).code) throw error
    throw new FlextaleImportError(`cannot read overrides file ${path}: ${pyOSErrorText(error, path)}`, { cause: error })
  }
  return parseOverrides(text, path)
}

/** The overrides in `text`, the content of the overrides file `path`. */
export function parseOverrides(text: string, path: string): Overrides {
  let data
  try {
    data = loadsWithFloats(text)
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    const message = pyJsonErrorText(text) ?? error.message
    throw new FlextaleImportError(`overrides file ${path} is not valid JSON: ${message}`, { cause: error })
  }
  if (!isDict(data.value)) throw new FlextaleImportError(`overrides file ${path} must be a JSON object keyed by table name`)
  return { tables: data.value, floats: data.floats }
}

function isDict(value: PyValue): value is PyDict {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function findBand(name: string, ranges: PyValue[], match: PyValue, floats: JsonFloats): number {
  if (!(Array.isArray(match) && match.length === 2)) throw new FlextaleImportError(`override for ${name}: 'match' must be [min, max]`)
  const index = ranges.findIndex((b) => pyEquals([item(name, b, 'min'), item(name, b, 'max')], match))
  if (index < 0) {
    throw new FlextaleImportError(`override for ${name}: no band ${pyStrAt(match, 0, floats)}-${pyStrAt(match, 1, floats)} to match`)
  }
  return index
}

/** `value[key]` of a band of the table `name`, which an override can make any JSON value. */
function item(name: string, value: PyValue, key: string): PyValue {
  if (!isDict(value)) throw new FlextaleImportError(`override for ${name}: band ${JSON.stringify(value)} is not an object`)
  if (!Object.hasOwn(value, key)) throw new FlextaleImportError(`override for ${name}: band ${JSON.stringify(value)} has no "${key}"`)
  return value[key]
}

/** The sort key of a band: `(min, max)` when `min` is an int, else `(0, 0)`. */
function bandKey(name: string, value: PyValue): [number, PyValue] {
  const min = item(name, value, 'min')
  if (typeof min === 'boolean' || (typeof min === 'number' && Number.isInteger(min))) return [Number(min), item(name, value, 'max')]
  return [0, 0]
}

function compareKeys(name: string, [minA, maxA]: [number, PyValue], [minB, maxB]: [number, PyValue]): number {
  if (minA !== minB) return minA - minB
  const number = (v: PyValue) => (typeof v === 'boolean' ? Number(v) : v)
  const a = number(maxA)
  const b = number(maxB)
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (pyEquals(maxA, maxB)) return 0
  const wrong = typeof a === 'number' ? maxB : maxA
  throw new FlextaleImportError(`override for ${name}: 'max' must be a whole number, not ${JSON.stringify(wrong)}`)
}

function applyOps(name: string, payload: Payload, ops: PyValue, floats: JsonFloats): void {
  if (!Array.isArray(ops)) throw new FlextaleImportError(`override for ${name}: expected a list of ops`)
  const ranges = payload.ranges
  for (const op of ops) {
    const kind = isDict(op) ? op.op : undefined
    if (kind === 'set' && isDict(op)) {
      const target = ranges[findBand(name, ranges, op.match, floats)] as PyDict
      for (const key of ['min', 'max', 'result']) {
        if (!Object.hasOwn(op, key)) continue
        target[key] = op[key]
        floats.copy(op, key, target, key)
      }
    } else if (kind === 'add' && isDict(op)) {
      const added = band(op.min, op.max, op.result)
      for (const key of ['min', 'max', 'result']) floats.copy(op, key, added, key)
      ranges.push(added)
    } else if (kind === 'remove' && isDict(op)) {
      ranges.splice(findBand(name, ranges, op.match, floats), 1)
    } else if (kind === 'replace' && isDict(op)) {
      if (!Array.isArray(op.ranges)) throw new FlextaleImportError(`override for ${name}: 'ranges' must be a list`)
      ranges.splice(0, ranges.length, ...op.ranges)
    } else {
      throw new FlextaleImportError(`override for ${name}: unknown op ${isDict(op) ? pyReprAt(op, 'op', floats) : pyRepr(kind)}`)
    }
  }
  const keys = new Map(ranges.map((b) => [b, bandKey(name, b)]))
  ranges.sort((a, b) => compareKeys(name, keys.get(a)!, keys.get(b)!))
}

function applyOverrides(payloads: PyDict<Payload>, overrides: Overrides): void {
  for (const [name, ops] of Object.entries(overrides.tables)) {
    if (!Object.hasOwn(payloads, name)) {
      const creates = Array.isArray(ops) && ops.some((op) => isDict(op) && op.op === 'replace')
      if (!creates) {
        throw new FlextaleImportError(
          `override names ${name}, which the import did not produce (only a 'replace' op can create a table)`,
        )
      }
      payloads[name] = tablePayload(name, name, [])
    }
    applyOps(name, payloads[name]!, ops, overrides.floats)
  }
}

const NO_OVERRIDES: Overrides = { tables: pyDict(), floats: new JsonFloats() }

/** Whether the layout text of the QuickStart pages holds at least three QuickStart FlexTable titles. */
export function isQuickstart(layoutText: string): boolean {
  return pySplitlines(layoutText).filter((line) => TITLE.test(line)).length >= 3
}

/**
 * Parse the text of the QuickStart pages of `pdf`, apply `overrides`, and write each table under `<outDir>/tables/`.
 * A table that `loadTable` refuses is deleted and listed as skipped.
 */
export async function importFlextale(
  pdf: string,
  outDir: string,
  extract: Extractor,
  overrides: Overrides | null = null,
): Promise<ImportResult> {
  const layout = await extract(pdf, 'layout', FIRST_PAGE, LAST_PAGE)
  const payloads = pyDict<Payload>()
  for (const table of parseLayout(layout)) for (const [name, payload] of Object.entries(contextTables(table))) payloads[name] = payload
  const raw = await extract(pdf, 'raw', FIRST_PAGE, LAST_PAGE)
  for (const [name, payload] of Object.entries(simpleAiTables(raw))) payloads[name] = payload
  const { floats } = overrides ?? NO_OVERRIDES
  applyOverrides(payloads, overrides ?? NO_OVERRIDES)

  const result: ImportResult = { written: [], skipped: pyDict(), flagged: pyDict() }
  for (const [name, payload] of Object.entries(payloads)) {
    const path = pyPath(outDir, 'tables', `${name}.json`)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `${pyDumps(payload, 2, false, floats)}\n`)
    try {
      loadTable(name, outDir)
    } catch (error) {
      if (!(error instanceof TableError)) throw error
      unlinkSync(path)
      result.skipped[name] = error.message
      continue
    }
    result.written.push(name)
    const short = shortCoinRows(name, payload)
    if (short.length) result.flagged[name] = short
  }
  return result
}

/** A report line for each coin table of `result` with rows that lack an amount for a level band. */
export function coinWarnings(result: ImportResult): string[] {
  return Object.entries(result.flagged).map(
    ([name, rows]) => `${name}: rows ${rows.join(', ')} do not hold a coin amount for each level band; add a 'set' override to fix the result`,
  )
}

/** An extractor that runs `tool`, poppler's `pdftotext` or a stand-in, on pages `first` to `last` of `pdf`. */
export const pdftotextExtractor = (tool: string): Extractor => (pdf, mode, first, last) =>
  new Promise((resolve, reject) => {
    const args = [`-${mode}`, '-f', String(first), '-l', String(last), pdf, '-']
    execFile(tool, args, { encoding: 'buffer', maxBuffer: 1 << 30 }, (error, stdout, stderr) => {
      // A throw in this callback is an uncaught exception that ends the server, so a decode error rejects.
      try {
        if (error && (error as NodeJS.ErrnoException).code === 'ENOENT') {
          reject(new FlextaleImportError('pdftotext not found; install poppler-utils'))
        } else if (error) {
          reject(new FlextaleImportError(`pdftotext failed: ${pyStrip(text(stderr))}`))
        } else {
          resolve(text(stdout))
        }
      } catch (caught) {
        if (!(caught instanceof UnicodeDecodeError)) throw caught
        reject(caught)
      }
    })
  })

/** Runs poppler's `pdftotext` on pages `first` to `last` of `pdf`. */
export const pdftotextExtract = pdftotextExtractor('pdftotext')

/**
 * Bytes as Python's text mode reads them: strict UTF-8 with universal newlines.
 *
 * @throws UnicodeDecodeError for bytes that are not valid UTF-8.
 */
function text(bytes: Buffer): string {
  let decoded
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch (error) {
    throw new UnicodeDecodeError("'utf-8' codec can't decode the output of pdftotext", { cause: error })
  }
  return decoded.replace(/\r\n?/g, '\n')
}

/** Throws `FlextaleImportError` when `outDir` is inside a git work tree. */
export function checkOutsideGit(outDir: string): void {
  const tree = gitWorkTree(outDir)
  if (tree !== null) throw new FlextaleImportError(`refusing to write inside a git work tree: ${tree}`)
}

export interface MainDeps {
  extract?: Extractor
  /** The environment, which can name the data folder (`XDG_DATA_HOME`). */
  env: Readonly<Record<string, string | undefined>>
  home: string
  stdout: (line: string) => void
  stderr: (line: string) => void
}

const HELP = `usage: solo-flextale-import [-h] [--overrides FILE] pdf [out]

Write the FlexTale QuickStart tables from your PDF as table JSON.

arguments:
  pdf               path to the FlexTale Solo Adventuring Toolkit PDF
  out               output data folder (default:
                    $XDG_DATA_HOME/solo-rpg-toolkit/flextale)

options:
  -h, --help        show this help message and exit
  --overrides FILE  JSON file of corrections for the book's range errors
                    (default: overrides.json in the output folder, if present)`

/** The PDF, the output folder and the overrides file that `argv` names. Throws `CommandLineExit`. */
function importArgs(argv: string[]): { pdf: string; out: string | undefined; overrides: string | undefined } {
  const { values, positionals } = readCommandLine(argv, { overrides: { type: 'string' } }, HELP)
  const [pdf, out, extra] = positionals
  if (pdf === undefined) throw usageError(HELP, 'name the FlexTale PDF')
  if (extra !== undefined) throw usageError(HELP, `name one PDF and one output folder: remove '${extra}'`)
  return { pdf, out, overrides: values.overrides }
}

/** Run `solo-flextale-import` with `argv`, and return the exit code. */
export async function main(argv: string[], deps: MainDeps): Promise<number> {
  let args
  try {
    args = importArgs(argv)
  } catch (error) {
    if (!(error instanceof CommandLineExit)) throw error
    return error.print(deps)
  }
  const extract = deps.extract ?? pdftotextExtract
  const pdf = pyPath(args.pdf)
  const outDir = args.out === undefined ? defaultDataDir(deps.env, deps.home) : pyPath(args.out)
  let result
  try {
    if (!isFile(pdf)) throw new FlextaleImportError(`PDF not found: ${pdf}`)
    checkOutsideGit(outDir)
    const overridesPath = args.overrides === undefined ? pyPath(outDir, 'overrides.json') : pyPath(args.overrides)
    const overrides = args.overrides === undefined && !isFile(overridesPath) ? null : loadOverrides(overridesPath)
    result = await importFlextale(pdf, outDir, extract, overrides)
  } catch (error) {
    if (!(error instanceof FlextaleImportError)) throw error
    deps.stderr(`error: ${error.message}`)
    return 2
  }
  deps.stdout(`${result.written.length} tables written to ${outDir}`)
  for (const [name, reason] of Object.entries(result.skipped)) deps.stderr(`skipped ${name}: ${reason}`)
  for (const line of coinWarnings(result)) deps.stderr(`warning ${line}`)
  return Object.keys(result.skipped).length ? 1 : 0
}
