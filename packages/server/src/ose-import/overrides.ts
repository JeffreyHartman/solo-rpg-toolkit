/**
 * Reads the player's table corrections and applies them to the tables of one booklet, ported from
 * `ose_import/overrides.py`.
 *
 * `<library>/ose/overrides.json` maps a booklet file to a list of overrides. Each names a table by the heading above
 * it (`heading`, and `table` to pick the nth table under that heading, from 1) and lists `ops`: `cell` (`row`,
 * `column`, `text`), `row` (`row`, `cells`), `header` (`cells`) and `replace` (`header`, `rows`). Rows and columns
 * count from 1; row 1 is the first row under the header.
 */
import {
  JsonFloats, loadsWithFloats, pyDict, pyJsonErrorText, pyOSErrorText, pyReadTextStrict, pyRepr, pyReprAt, pyStr, pyStrAt,
  UnicodeDecodeError, type PyDict, type PyValue,
} from '../python.ts'
import { stat } from '../books.ts'
import type { Table } from './tables.ts'

export const FILE = 'overrides.json'

/** Raised when the overrides file cannot be read or an override does not fit its table. */
export class OverridesError extends Error {
  override name = 'OverridesError'
}

type JsonPath = readonly (string | number)[]

/**
 * The overrides of an overrides file, and its numbers that Python reads as a float, such as `2.0`. A float is no row
 * number for Python, and prints as `2.0`.
 */
export class Overrides {
  readonly data: PyDict<PyValue[]>
  private readonly floats: JsonFloats

  constructor(data: PyDict<PyValue[]> = pyDict(), floats = new JsonFloats()) {
    this.data = data
    this.floats = floats
  }

  /** The overrides for the booklet file `file`, or none. */
  for(file: string): BookletOverrides {
    return { items: Object.hasOwn(this.data, file) ? this.data[file]! : [], at: [file], values: this }
  }

  /** Python's `isinstance(value, int)` of `value`, read at `path`: true for an integer and a boolean. */
  isInt(value: PyValue, path: JsonPath): boolean {
    if (typeof value === 'boolean') return true
    const place = this.place(path)
    return typeof value === 'number' && !(place !== null && this.floats.has(...place))
  }

  /** Python's `str(value)` of `value`, read at `path`. */
  str(value: PyValue, path: JsonPath): string {
    const place = this.place(path)
    return place === null ? pyStr(value) : pyStrAt(...place, this.floats)
  }

  /** Python's `repr(value)` of `value`, read at `path`. */
  repr(value: PyValue, path: JsonPath): string {
    const place = this.place(path)
    return place === null ? pyRepr(value) : pyReprAt(...place, this.floats)
  }

  /** The list or dict at `path` without its last key, and that key, or null when the file has no value at `path`. */
  private place(path: JsonPath): [PyValue[] | PyDict, string | number] | null {
    let container: PyValue = this.data
    for (const key of path.slice(0, -1)) {
      if (container === null || typeof container !== 'object' || !Object.hasOwn(container, key)) return null
      container = (container as Record<string | number, PyValue>)[key]
    }
    const last = path.at(-1)
    if (last === undefined || container === null || typeof container !== 'object' || !Object.hasOwn(container, last)) return null
    return [container as PyValue[] | PyDict, last]
  }
}

/** The overrides of one booklet file, with their place in the overrides file. */
export interface BookletOverrides {
  readonly items: readonly PyValue[]
  readonly at: JsonPath
  readonly values: Overrides
}

/** The overrides in `path`, or none when the file does not exist. */
export function loadOverrides(path: string): Overrides {
  if (stat(path) === null) return new Overrides()
  let text: string
  let loaded: { value: PyValue; floats: JsonFloats }
  try {
    text = pyReadTextStrict(path)
  } catch (error) {
    if (error instanceof UnicodeDecodeError) throw new OverridesError(`cannot read ${path}: it is not UTF-8 text`, { cause: error })
    if (error instanceof Error && 'code' in error) throw new OverridesError(`cannot read ${path}: ${pyOSErrorText(error, path)}`, { cause: error })
    throw error
  }
  try {
    loaded = loadsWithFloats(text)
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    throw new OverridesError(`cannot read ${path}: ${pyJsonErrorText(text) ?? error.message}`, { cause: error })
  }
  const { value, floats } = loaded
  if (!isDict(value) || !Object.values(value).every(Array.isArray)) {
    throw new OverridesError(`${path} must be a JSON object of booklet file to a list of overrides`)
  }
  return new Overrides(value as PyDict<PyValue[]>, floats)
}

/** Applies each override to its table and returns the overrides that matched no table. */
export function applyOverrides(tables: readonly Table[], overrides: BookletOverrides): string[] {
  const { values } = overrides
  const unmatched: string[] = []
  for (const [i, override] of overrides.items.entries()) {
    const at = [...overrides.at, i]
    if (!isDict(override)) throw new OverridesError(`overrides for ${overrides.at.join()}: ${JSON.stringify(override)} is not an object`)
    const heading = values.str(get(override, 'heading', ''), [...at, 'heading'])
    const number = get(override, 'table', 1)
    const matches = tables.filter((t) => t.heading === heading)
    if (!values.isInt(number, [...at, 'table']) || !(1 <= Number(number) && Number(number) <= matches.length)) {
      unmatched.push((typeof number === 'number' || typeof number === 'boolean') && Number(number) === 1 ? heading : `${heading} (table ${values.str(number, [...at, 'table'])})`)
      continue
    }
    for (const [j, op] of listOf(override, 'ops', heading).entries()) {
      if (!isDict(op)) throw new OverridesError(`override for ${heading}: op ${JSON.stringify(op)} is not an object`)
      applyOp(matches[Number(number) - 1]!, op, heading, values, [...at, 'ops', j])
    }
  }
  return unmatched
}

function applyOp(table: Table, op: PyDict, heading: string, values: Overrides, at: JsonPath): void {
  const kind = get(op, 'op')
  if (kind === 'replace') {
    table.header = cellsOf(get(op, 'header'), heading, values, [...at, 'header'])
    table.rows = listOf(op, 'rows', heading).map((r, k) => cellsOf(r, heading, values, [...at, 'rows', k]))
    table.caption = []
  } else if (kind === 'header') {
    table.header = cellsOf(get(op, 'cells'), heading, values, [...at, 'cells'])
  } else if (kind === 'row') {
    const cells = cellsOf(get(op, 'cells'), heading, values, [...at, 'cells'])
    table.rows[rowIndex(table, op, heading, values, at)] = cells
  } else if (kind === 'cell') {
    const row = table.rows[rowIndex(table, op, heading, values, at)]!
    const column = get(op, 'column')
    if (!values.isInt(column, [...at, 'column']) || !(1 <= Number(column) && Number(column) <= row.length)) {
      throw new OverridesError(`override for ${heading}: no column ${values.str(column, [...at, 'column'])}`)
    }
    row[Number(column) - 1] = values.str(get(op, 'text', ''), [...at, 'text'])
  } else {
    throw new OverridesError(`override for ${heading}: unknown op ${values.repr(kind, [...at, 'op'])}`)
  }
}

function rowIndex(table: Table, op: PyDict, heading: string, values: Overrides, at: JsonPath): number {
  const row = get(op, 'row')
  if (!values.isInt(row, [...at, 'row']) || !(1 <= Number(row) && Number(row) <= table.rows.length)) {
    throw new OverridesError(`override for ${heading}: no row ${values.str(row, [...at, 'row'])}`)
  }
  return Number(row) - 1
}

/** The list at `key` of `item`, or an empty one when `item` has no `key`. */
function listOf(item: PyDict, key: string, heading: string): PyValue[] {
  const value = get(item, key, [])
  if (!Array.isArray(value)) throw new OverridesError(`override for ${heading}: ${key} must be a list`)
  return value
}

function cellsOf(value: PyValue, heading: string, values: Overrides, at: JsonPath): string[] {
  if (!Array.isArray(value)) throw new OverridesError(`override for ${heading}: cells must be a list`)
  return value.map((cell, k) => values.str(cell, [...at, k]))
}

function isDict(value: PyValue): value is PyDict {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Python's `dict.get(key, fallback)`. */
function get(item: PyDict, key: string, fallback: PyValue = null): PyValue {
  return Object.hasOwn(item, key) ? item[key] : fallback
}
