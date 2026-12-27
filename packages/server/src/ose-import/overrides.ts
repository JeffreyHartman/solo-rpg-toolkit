/**
 * Reads the player's table corrections and applies them to the tables of one booklet, ported from
 * `ose_import/overrides.py`.
 *
 * `<library>/ose/overrides.json` maps a booklet file to a list of overrides. Each names a table by the heading above
 * it (`heading`, and `table` to pick the nth table under that heading, from 1) and lists `ops`: `cell` (`row`,
 * `column`, `text`), `row` (`row`, `cells`), `header` (`cells`) and `replace` (`header`, `rows`). Rows and columns
 * count from 1; row 1 is the first row under the header.
 */
import { isWholeNumber, loads, pyDict, pyReadTextStrict, pyStr, UnicodeDecodeError, type PyDict, type PyValue } from '../python.ts'
import { stat } from '../books.ts'
import type { Table } from './tables.ts'

export const FILE = 'overrides.json'

/** Raised when the overrides file cannot be read or an override does not fit its table. */
export class OverridesError extends Error {
  override name = 'OverridesError'
}

/** The list of overrides of each booklet file, by its name. */
export type Overrides = PyDict<PyValue[]>

/** The overrides in `path`, or none when the file does not exist. */
export function loadOverrides(path: string): Overrides {
  if (stat(path) === null) return pyDict()
  let text: string
  let overrides: PyValue
  try {
    text = pyReadTextStrict(path)
  } catch (error) {
    if (error instanceof UnicodeDecodeError) throw new OverridesError(`cannot read ${path}: it is not UTF-8 text`, { cause: error })
    if (error instanceof Error && 'code' in error) throw new OverridesError(`cannot read ${path}: ${error.message}`, { cause: error })
    throw error
  }
  try {
    overrides = loads(text)
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    throw new OverridesError(`${path} is not valid JSON: ${error.message}`, { cause: error })
  }
  if (!isDict(overrides) || !Object.values(overrides).every(Array.isArray)) {
    throw new OverridesError(`${path} must be a JSON object of booklet file to a list of overrides`)
  }
  return overrides as Overrides
}

/** Applies the overrides of the booklet file `file` to its `tables` and returns those that matched no table. */
export function applyOverrides(tables: readonly Table[], file: string, overrides: Overrides): string[] {
  const unmatched: string[] = []
  for (const override of Object.hasOwn(overrides, file) ? overrides[file]! : []) {
    if (!isDict(override)) throw new OverridesError(`overrides for ${file}: ${JSON.stringify(override)} is not an object`)
    const heading = pyStr(get(override, 'heading', ''))
    const number = get(override, 'table', 1)
    const matches = tables.filter((t) => t.heading === heading)
    const table = isWholeNumber(number) ? matches[number - 1] : undefined
    if (table === undefined) {
      unmatched.push(number === 1 ? heading : `${heading} (table ${JSON.stringify(number)})`)
      continue
    }
    for (const op of listOf(override, 'ops', heading)) {
      if (!isDict(op)) throw new OverridesError(`override for ${heading}: op ${JSON.stringify(op)} is not an object`)
      applyOp(table, op, heading)
    }
  }
  return unmatched
}

function applyOp(table: Table, op: PyDict, heading: string): void {
  const kind = get(op, 'op')
  if (kind === 'replace') {
    table.header = cellsOf(get(op, 'header'), heading)
    table.rows = listOf(op, 'rows', heading).map((row) => cellsOf(row, heading))
    table.caption = []
  } else if (kind === 'header') {
    table.header = cellsOf(get(op, 'cells'), heading)
  } else if (kind === 'row') {
    const cells = cellsOf(get(op, 'cells'), heading)
    table.rows[indexOf(op, 'row', table.rows.length, heading)] = cells
  } else if (kind === 'cell') {
    const row = table.rows[indexOf(op, 'row', table.rows.length, heading)]!
    row[indexOf(op, 'column', row.length, heading)] = pyStr(get(op, 'text', ''))
  } else {
    throw new OverridesError(`override for ${heading}: unknown op ${JSON.stringify(kind)}`)
  }
}

/** The index from 0 of the row or column that `op[key]` counts from 1, of `count` in the table. */
function indexOf(op: PyDict, key: 'row' | 'column', count: number, heading: string): number {
  const number = get(op, key)
  if (!isWholeNumber(number) || number < 1 || number > count) {
    throw new OverridesError(`override for ${heading}: no ${key} ${JSON.stringify(number)}`)
  }
  return number - 1
}

/** The list at `key` of `item`, or an empty one when `item` has no `key`. */
function listOf(item: PyDict, key: string, heading: string): PyValue[] {
  const value = get(item, key, [])
  if (!Array.isArray(value)) throw new OverridesError(`override for ${heading}: ${key} must be a list`)
  return value
}

function cellsOf(value: PyValue, heading: string): string[] {
  if (!Array.isArray(value)) throw new OverridesError(`override for ${heading}: cells must be a list`)
  return value.map(pyStr)
}

function isDict(value: PyValue): value is PyDict {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Python's `dict.get(key, fallback)`. */
function get(item: PyDict, key: string, fallback: PyValue = null): PyValue {
  return Object.hasOwn(item, key) ? item[key] : fallback
}
