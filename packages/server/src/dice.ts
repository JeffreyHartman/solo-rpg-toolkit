/** Dice notation: NdN with an optional modifier, rolled one die at a time. */
import { pyStr } from './python.ts'
import type { DiceSource } from './rng.ts'

export class DiceError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'DiceError'
  }
}

const NOTATION = /^(\p{Nd}*)d(\p{Nd}+)(?:([+-])(\p{Nd}+))?$/iu
const MAX_COUNT = 100
const DECIMAL_ZEROS = [
  0x30, 0x660, 0x6f0, 0x7c0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xde6,
  0xe50, 0xed0, 0xf20, 0x1040, 0x1090, 0x17e0, 0x1810, 0x1946, 0x19d0, 0x1a80, 0x1a90, 0x1b50, 0x1bb0,
  0x1c40, 0x1c50, 0xa620, 0xa8d0, 0xa900, 0xa9d0, 0xa9f0, 0xaa50, 0xabf0, 0xff10, 0x104a0, 0x10d30,
  0x10d40, 0x11066, 0x110f0, 0x11136, 0x111d0, 0x112f0, 0x11450, 0x114d0, 0x11650, 0x116c0, 0x116d0, 0x116da,
  0x11730, 0x118e0, 0x11950, 0x11bf0, 0x11c50, 0x11d50, 0x11da0, 0x11f50, 0x16130, 0x16a60, 0x16ac0,
  0x16b50, 0x16d70, 0x1ccf0, 0x1d7ce, 0x1d7d8, 0x1d7e2, 0x1d7ec, 0x1d7f6, 0x1e140, 0x1e2f0, 0x1e4f0,
  0x1e5f1, 0x1e950, 0x1fbf0,
]

/** The number of a Unicode decimal digit string, as Python's `int` reads it. */
function parseDecimalDigits(text: string): number {
  let ascii = ''
  for (const char of text) {
    const point = char.codePointAt(0)!
    const zero = DECIMAL_ZEROS.find((candidate) => point >= candidate && point <= candidate + 9)
    if (zero === undefined) throw new DiceError(`not a decimal digit: ${char}`)
    ascii += String(point - zero)
  }
  return Number(ascii)
}

export class DiceSpec {
  readonly count: number
  readonly faces: number
  readonly modifier: number

  constructor(count: number, faces: number, modifier = 0) {
    this.count = count
    this.faces = faces
    this.modifier = modifier
  }

  get minimum(): number {
    return this.count + this.modifier
  }

  get maximum(): number {
    return this.count * this.faces + this.modifier
  }

  get notation(): string {
    return `${this.count}d${this.faces}${this.modifier ? `${this.modifier > 0 ? '+' : ''}${this.modifier}` : ''}`
  }
}

export function parseDice(text: unknown): DiceSpec {
  const compact = [...pyStr(text)].filter((char) => {
    const point = char.codePointAt(0)!
    return !/\p{White_Space}/u.test(char) && (point < 0x1c || point > 0x1f)
  }).join('')
  const match = NOTATION.exec(compact)
  if (match === null) throw new DiceError(`invalid dice '${pyStr(text)}' — expected NdN, NdN+M, or dN`)
  const [, countText = '', facesText = '', sign, amount] = match
  const count = countText ? parseDecimalDigits(countText) : 1
  const faces = parseDecimalDigits(facesText)
  if (count < 1) throw new DiceError(`invalid dice '${pyStr(text)}' — need at least one die`)
  if (count > MAX_COUNT) throw new DiceError(`invalid dice '${pyStr(text)}' — at most ${MAX_COUNT} dice`)
  if (faces < 2) throw new DiceError(`invalid dice '${pyStr(text)}' — dice must have at least 2 sides`)
  const modifier = sign ? parseDecimalDigits(amount!) * (sign === '+' ? 1 : -1) : 0
  return new DiceSpec(count, faces, modifier)
}

export interface DiceRoll {
  dice: string
  rolls: number[]
  modifier: number
  total: number
}

export function rollDice(spec: DiceSpec, dice: DiceSource): DiceRoll {
  const rolls = Array.from({ length: spec.count }, () => dice.roll(1, spec.faces))
  return {
    dice: spec.notation,
    rolls,
    modifier: spec.modifier,
    total: rolls.reduce((sum, value) => sum + value, 0) + spec.modifier,
  }
}
