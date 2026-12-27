/** Random table files: flat entries or ranges, with one draw for each die. */
import { existsSync } from 'node:fs'
import { isAbsolute } from 'node:path'

import { DiceError, parseDice, rollDice } from './dice.ts'
import { isJsonInteger, loads, pyIndex, pyPath, pyReadTextStrict, pyRepr, pyStr } from './python.ts'
import type { DiceSource } from './rng.ts'

export const DICE_FACES: Record<string, number> = {
  d4: 4, d6: 6, d8: 8, d10: 10, d12: 12, d20: 20, d100: 100,
}

export class TableError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'TableError'
  }
}

export class TableNotFoundError extends TableError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'TableNotFoundError'
  }
}

export class TableDataError extends TableError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'TableDataError'
  }
}

export interface RangeBand {
  min: number | boolean
  max: number | boolean
  result: string
}

export interface Table {
  name: string
  dice: string
  description?: string
  rule?: string
  display_name?: string
  entries?: string[]
  ranges?: RangeBand[]
}

export interface TableRoll {
  table: string
  display_name: string
  dice: string
  rolls: number[]
  natural: number
  modifier: number
  roll: number
  result: string
  rule?: string
}

type NumberTypes = Map<string, boolean>

export function loadTable(name: string, dataDir: string): Table {
  const tableName = pyStr(name)
  const path = pyPath(dataDir, 'tables', `${tableName}.json`)
  // A name can come from a Referee fact, such as `ose.wandering_table`, so it must not leave `<dataDir>/tables/`.
  const leaves = isAbsolute(tableName) || tableName.split('/').includes('..')
  if (leaves || !existsSync(path)) throw new TableNotFoundError(`Table not found: ${tableName} (looked in ${path})`)
  const numberTypes: NumberTypes = new Map()
  const text = pyReadTextStrict(path)
  let payload
  try {
    payload = loads(text, (numberPath, source) => {
      numberTypes.set(pathKey(numberPath), isJsonInteger(source))
    })
  } catch (error) {
    if (error instanceof SyntaxError) throw new TableDataError(`Invalid JSON in ${path}: ${error.message}`, { cause: error })
    throw error
  }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new TableDataError(`${path}: expected a JSON object, got ${typeName(payload, numberTypes.get(pathKey([])))}`)
  }
  const table = payload as unknown as Table
  validate(table, path, numberTypes)
  return table
}

function pathKey(path: readonly (string | number)[]): string {
  return JSON.stringify(path)
}

function typeName(value: unknown, jsonInteger = false): string {
  if (value === null || value === undefined) return 'NoneType'
  if (Array.isArray(value)) return 'list'
  if (typeof value === 'string') return 'str'
  if (typeof value === 'boolean') return 'bool'
  if (typeof value === 'number') return Number.isInteger(value) && jsonInteger ? 'int' : 'float'
  return 'dict'
}

function validate(table: Table, path: string, numberTypes: NumberTypes): void {
  const spec = tableSpec(table, path, numberTypes)
  const hasEntries = Object.hasOwn(table, 'entries')
  const hasRanges = Object.hasOwn(table, 'ranges')
  if (hasEntries && hasRanges) throw new TableDataError(`${path}: both 'entries' and 'ranges' present`)
  if (!hasEntries && !hasRanges) throw new TableDataError(`${path}: neither 'entries' nor 'ranges' present`)
  if (hasEntries) {
    validateEntries(table, path, spec, numberTypes)
    return
  }
  validateRanges(table, path, spec, numberTypes)
}

function tableSpec(table: Table, path: string, numberTypes: NumberTypes) {
  if (typeof table.name !== 'string') throw new TableDataError(`${path}: 'name' must be a non-empty string`)
  if (Object.hasOwn(table, 'description') && typeof table.description !== 'string') {
    throw new TableDataError(`${path}: 'description' must be a string when present`)
  }
  if (Object.hasOwn(table, 'rule') && typeof table.rule !== 'string') {
    throw new TableDataError(`${path}: 'rule' must be a string when present`)
  }
  const dice: unknown = table.dice
  if (typeof dice !== 'string') {
    throw new TableDataError(`${path}: 'dice' must be a string, got ${typeName(dice, numberTypes.get(pathKey(['dice'])))}`)
  }
  try {
    return parseDice(dice)
  } catch (error) {
    if (error instanceof DiceError) throw new TableDataError(`${path}: ${error.message}`, { cause: error })
    throw error
  }
}

function validateEntries(table: Table, path: string, spec: ReturnType<typeof parseDice>, numberTypes: NumberTypes): void {
  if (spec.count !== 1) {
    throw new TableDataError(`${path}: flat 'entries' need a single die; ${table.dice} is not uniform, use 'ranges'`)
  }
  const entries: unknown = table.entries
  const entryCount = spec.maximum
  if (!Array.isArray(entries) || entries.length !== entryCount) {
    const got = Array.isArray(entries) ? entries.length : typeName(entries, numberTypes.get(pathKey(['entries'])))
    throw new TableDataError(`${path}: expected ${entryCount} entries for ${table.dice}, got ${got}`)
  }
}

function validateRanges(table: Table, path: string, spec: ReturnType<typeof parseDice>, numberTypes: NumberTypes): void {
  const ranges: unknown = table.ranges
  if (!Array.isArray(ranges) || ranges.length === 0) throw new TableDataError(`${path}: ranges must be a non-empty list`)
  const covered = new Set<number>()
  for (const [index, band] of (ranges as RangeBand[]).entries()) {
    const low: unknown = band.min
    const high: unknown = band.max
    const lowInteger = numberTypes.get(pathKey(['ranges', index, 'min']))
    const highInteger = numberTypes.get(pathKey(['ranges', index, 'max']))
    if (!isPythonInt(low, lowInteger) || !isPythonInt(high, highInteger)) {
      throw new TableDataError(`${path}: range min/max must be ints`)
    }
    if (!Object.hasOwn(band, 'result') || typeof band.result !== 'string') {
      throw new TableDataError(`${path}: range band missing or non-string 'result'`)
    }
    if (low > high) throw new TableDataError(`${path}: range ${pyRepr(low)}-${pyRepr(high)} invalid for ${table.dice}`)
    for (let value = Math.max(Number(low), spec.minimum); value <= Math.min(Number(high), spec.maximum); value++) {
      if (covered.has(value)) throw new TableDataError(`${path}: range value ${value} overlaps`)
      covered.add(value)
    }
  }
  const missing = Array.from({ length: spec.maximum - spec.minimum + 1 }, (_, i) => spec.minimum + i)
    .filter((value) => !covered.has(value))
  if (missing.length) throw new TableDataError(`${path}: ranges do not cover ${pyRepr(missing)}`)
}

function isPythonInt(value: unknown, jsonInteger = false): value is number | boolean {
  return typeof value === 'boolean' || (typeof value === 'number' && Number.isInteger(value) && jsonInteger)
}

export function rollTable(name: string, dataDir: string, dice: DiceSource, modifier = 0): TableRoll {
  const table = loadTable(name, dataDir)
  const spec = parseDice(table.dice)
  const rolled = rollDice(spec, dice)
  const natural = rolled.total
  const total = natural + modifier
  const result = resultOf(table, spec, total)
  const payload: TableRoll = {
    table: name,
    display_name: Object.hasOwn(table, 'display_name') ? table.display_name! : table.name,
    dice: table.dice,
    rolls: rolled.rolls,
    natural,
    modifier,
    roll: total,
    result,
  }
  if (Object.hasOwn(table, 'rule')) payload.rule = table.rule!
  return payload
}

/** The result of table `name` on the total `roll`, the row that a roll of that total reads. */
export function tableResult(name: string, dataDir: string, roll: number): string {
  const table = loadTable(name, dataDir)
  return resultOf(table, parseDice(table.dice), roll)
}

/** An entries table clamps `total` to the range of its dice, from 1 up; a ranges table reads its band, else its lowest or highest. */
function resultOf(table: Table, spec: ReturnType<typeof parseDice>, total: number): string {
  if (!Object.hasOwn(table, 'entries')) return lookupRange(table.ranges!, total)
  return pyIndex(table.entries!, Math.min(Math.max(total, spec.minimum, 1), spec.maximum) - 1)
}

function lookupRange(ranges: RangeBand[], roll: number): string {
  for (const band of ranges) {
    if (Number(band.min) <= roll && roll <= Number(band.max)) return band.result
  }
  let lowest = ranges[0]!
  let highest = ranges[0]!
  for (const band of ranges.slice(1)) {
    if (Number(band.min) < Number(lowest.min)) lowest = band
    if (Number(band.max) > Number(highest.max)) highest = band
  }
  return roll < Number(lowest.min) ? lowest.result : highest.result
}
