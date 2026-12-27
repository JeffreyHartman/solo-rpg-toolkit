/** Reads one amount of a FlexTale coin-table result, ported from `coins.py`. */
import { PY_SPACE_CLASS, pyInt, pyStrip } from './python.ts'

const S = PY_SPACE_CLASS
const AMOUNT = new RegExp(`^(\\p{Nd}+)d(\\p{Nd}+)(?:${S}*x${S}*(\\p{Nd}+)(k?))?(?:${S}*gp)?$`, 'u')

/** The band of character levels that each amount of a coin row is for, in the order of the row, with the highest level of the band. */
export const LEVEL_BANDS = [
  { levels: '1-4', max: 4 }, { levels: '5-10', max: 10 }, { levels: '11-15', max: 15 }, { levels: '16+', max: Infinity },
]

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
