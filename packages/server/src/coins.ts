/** Reads one context slot of a FlexTale coin-table result, ported from `coins.py`. */
import { PY_SPACE_CLASS, pyInt, pyStrip } from './python.ts'

const S = PY_SPACE_CLASS
const AMOUNT = new RegExp(`^(\\p{Nd}+)d(\\p{Nd}+)(?:${S}*x${S}*(\\p{Nd}+)(k?))?(?:${S}*gp)?$`, 'u')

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
