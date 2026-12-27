/** Reads one amount of a FlexTale coin-table result, ported from `coins.py`, and gives the level band that an amount is for. */
import { PY_SPACE_CLASS, pyInt, pyStrip } from './python.ts'

const S = PY_SPACE_CLASS
const AMOUNT = new RegExp(`^(\\p{Nd}+)d(\\p{Nd}+)(?:${S}*x${S}*(\\p{Nd}+)(k?))?(?:${S}*gp)?$`, 'u')

/** The number of amounts in a coin row: one for each of the four level bands. */
export const COIN_AMOUNTS = 4
/** The highest level of each band but the last, as the book gives them for a system of 20 levels. */
const BOOK_BANDS = [4, 10, 15]

/** The character levels, such as "4-7", that the amount `index` of a coin row is for. */
export interface LevelBand {
  index: number
  levels: string
}

/** The band that holds `level`. Each band is a quarter of the levels up to `highest`, the highest level of the ruleset, or that of the book when it is null. */
export function levelBand(level: number, highest: number | null): LevelBand {
  const ends = highest === null ? BOOK_BANDS : [1, 2, 3].map((quarter) => Math.floor((highest * quarter) / COIN_AMOUNTS))
  const index = ends.filter((end) => level > end).length
  const first = index === 0 ? 1 : ends[index - 1]! + 1
  const last = ends[index] ?? highest
  return { index, levels: last === null ? `${first}+` : `${first}-${last}` }
}

/**
 * `[dice count, sides, factor]` for slot `index` of a `/`-separated result, or null if it has none or cannot be read.
 */
export function parseCoinSlot(result: string, index: number): [number, number, number] | null {
  const slots = result.split('/').map(pyStrip)
  if (index >= slots.length) return null
  const match = AMOUNT.exec(slots[index]!)
  if (match === null) return null
  const factor = match[3] === undefined ? 1 : pyInt(match[3])!
  return [pyInt(match[1]!)!, pyInt(match[2]!)!, factor * (match[4] ? 1000 : 1)]
}
