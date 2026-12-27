/** Random table files: flat entries or ranges, with one draw for each die. */
import { existsSync } from 'node:fs'
import { isAbsolute } from 'node:path'

import { DiceError, parseDice, rollDice } from './dice.ts'
import { isWholeNumber, loads, pyIndex, pyPath, pyReadTextStrict, pyRepr, pyStr } from './python.ts'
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
  min: number
  max: number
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

export function loadTable(name: string, dataDir: string): Table {
  const tableName = pyStr(name)
  const path = pyPath(dataDir, 'tables', `${tableName}.json`)
  // A name can come from a Referee fact, such as `ose.wandering_table`, so it must not leave `<dataDir>/tables/`.
  const leaves = isAbsolute(tableName) || tableName.split('/').includes('..')
  if (leaves || !existsSync(path)) throw new TableNotFoundError(`Table not found: ${tableName} (looked in ${path})`)
  const text = pyReadTextStrict(path)
  let payload
  try {
    payload = loads(text)
  } catch (error) {
    if (error instanceof SyntaxError) throw new TableDataError(`Invalid JSON in ${path}: ${error.message}`, { cause: error })
    throw error
  }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new TableDataError(`${path}: expected a JSON object`)
  }
  const table = payload as unknown as Table
  validate(table, path)
  return table
}

function validate(table: Table, path: string): void {
  const spec = tableSpec(table, path)
  const hasEntries = Object.hasOwn(table, 'entries')
  const hasRanges = Object.hasOwn(table, 'ranges')
  if (hasEntries && hasRanges) throw new TableDataError(`${path}: both 'entries' and 'ranges' present`)
  if (!hasEntries && !hasRanges) throw new TableDataError(`${path}: neither 'entries' nor 'ranges' present`)
  if (hasEntries) {
    validateEntries(table, path, spec)
    return
  }
  validateRanges(table, path, spec)
}

function tableSpec(table: Table, path: string) {
  if (typeof table.name !== 'string') throw new TableDataError(`${path}: 'name' must be a non-empty string`)
  if (Object.hasOwn(table, 'description') && typeof table.description !== 'string') {
    throw new TableDataError(`${path}: 'description' must be a string when present`)
  }
  if (Object.hasOwn(table, 'rule') && typeof table.rule !== 'string') {
    throw new TableDataError(`${path}: 'rule' must be a string when present`)
  }
  const dice: unknown = table.dice
  if (typeof dice !== 'string') throw new TableDataError(`${path}: 'dice' must be a string`)
  try {
    return parseDice(dice)
  } catch (error) {
    if (error instanceof DiceError) throw new TableDataError(`${path}: ${error.message}`, { cause: error })
    throw error
  }
}

function validateEntries(table: Table, path: string, spec: ReturnType<typeof parseDice>): void {
  if (spec.count !== 1) {
    throw new TableDataError(`${path}: flat 'entries' need a single die; ${table.dice} is not uniform, use 'ranges'`)
  }
  const entries: unknown = table.entries
  const entryCount = spec.maximum
  if (!Array.isArray(entries)) throw new TableDataError(`${path}: 'entries' must be a list of ${entryCount} results`)
  if (entries.length !== entryCount) {
    throw new TableDataError(`${path}: expected ${entryCount} entries for ${table.dice}, got ${entries.length}`)
  }
}

function validateRanges(table: Table, path: string, spec: ReturnType<typeof parseDice>): void {
  const ranges: unknown = table.ranges
  if (!Array.isArray(ranges) || ranges.length === 0) throw new TableDataError(`${path}: ranges must be a non-empty list`)
  const covered = new Set<number>()
  for (const band of ranges as (RangeBand | null)[]) {
    if (band === null || !isWholeNumber(band.min) || !isWholeNumber(band.max)) {
      throw new TableDataError(`${path}: the 'min' and 'max' of a range must be whole numbers`)
    }
    if (!Object.hasOwn(band, 'result') || typeof band.result !== 'string') {
      throw new TableDataError(`${path}: range band missing or non-string 'result'`)
    }
    const { min: low, max: high } = band
    if (low > high) throw new TableDataError(`${path}: range ${low}-${high} invalid for ${table.dice}`)
    for (let value = Math.max(low, spec.minimum); value <= Math.min(high, spec.maximum); value++) {
      if (covered.has(value)) throw new TableDataError(`${path}: range value ${value} overlaps`)
      covered.add(value)
    }
  }
  const missing = Array.from({ length: spec.maximum - spec.minimum + 1 }, (_, i) => spec.minimum + i)
    .filter((value) => !covered.has(value))
  if (missing.length) throw new TableDataError(`${path}: ranges do not cover ${pyRepr(missing)}`)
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
    if (band.min <= roll && roll <= band.max) return band.result
  }
  let lowest = ranges[0]!
  let highest = ranges[0]!
  for (const band of ranges.slice(1)) {
    if (band.min < lowest.min) lowest = band
    if (band.max > highest.max) highest = band
  }
  return roll < lowest.min ? lowest.result : highest.result
}
