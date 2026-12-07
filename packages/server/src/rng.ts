/** Dice sources: reproducible seeded dice and fixed values in the order the engine asks for them. */
import { randomBytes } from 'node:crypto'

export interface DiceSource {
  roll: (low: number, high: number) => number
}

export class RuntimeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RuntimeError'
  }
}

export class ValueError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ValueError'
  }
}

const MODULUS = 1n << 64n
const GOLDEN = 0x9e3779b97f4a7c15n
const MASK = 0xffffffffffffffffn

/** SplitMix64, a small seeded generator whose `getrandbits64` supplies a fresh campaign seed. */
export class SeededRandom {
  private state: bigint

  constructor(seed?: number | bigint | string) {
    this.state = seed === undefined ? randomBytes(8).readBigUInt64LE() : BigInt.asUintN(64, BigInt(seed))
  }

  getrandbits64(): bigint {
    this.state = BigInt.asUintN(64, this.state + GOLDEN)
    let value = this.state
    value = BigInt.asUintN(64, (value ^ (value >> 30n)) * 0xbf58476d1ce4e5b9n)
    value = BigInt.asUintN(64, (value ^ (value >> 27n)) * 0x94d049bb133111ebn)
    return (value ^ (value >> 31n)) & MASK
  }

  below(limit: bigint): bigint {
    if (limit <= 0n || limit > MODULUS) throw new ValueError(`random range must be between 1 and 2^64, got ${limit}`)
    const cutoff = MODULUS - (MODULUS % limit)
    let value = this.getrandbits64()
    while (value >= cutoff) value = this.getrandbits64()
    return value % limit
  }
}

export class RandomDice implements DiceSource {
  private readonly random: SeededRandom

  constructor(seed?: number | bigint | string) {
    this.random = new SeededRandom(seed)
  }

  roll(low: number, high: number): number {
    const span = BigInt(high - low + 1)
    if (span <= 0n) throw new ValueError(`empty range for randint(${low}, ${high})`)
    return low + Number(this.random.below(span))
  }
}

export class ScriptedDice implements DiceSource {
  private readonly values: number[]
  private index = 0

  constructor(values: number[]) {
    this.values = [...values]
  }

  roll(low: number, high: number): number {
    if (this.index >= this.values.length) throw new RuntimeError(`ScriptedDice exhausted after ${this.index} rolls`)
    const value = this.values[this.index]!
    if (value < low || value > high) throw new ValueError(`ScriptedDice value ${value} out of bounds [${low}, ${high}]`)
    this.index++
    return value
  }
}
