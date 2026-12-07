/**
 * The dice of the engine, ported from `rng.py`. `ScriptedDice` gives fixed dice in tests; `RandomDice` seeds a
 * campaign.
 *
 * TODO(#151): replace this stand-in with the port of `rng.py`.
 */
export interface DiceSource {
  roll(low: number, high: number): number
}

/** A small seeded generator with no dependency. A roll is uniform over the whole numbers `low` to `high`. */
export class RandomDice implements DiceSource {
  private state: number

  constructor(seed: number | null = null) {
    this.state = seed === null ? Math.floor(Math.random() * 2 ** 31) : seed >>> 0
  }

  roll(low: number, high: number): number {
    return low + Math.floor(this.next() * (high - low + 1))
  }

  private next(): number {
    this.state = (Math.imul(this.state, 1664525) + 1013904223) >>> 0
    return this.state / 2 ** 32
  }
}

/** Fixed dice in the order the engine asks for them. */
export class ScriptedDice implements DiceSource {
  private readonly values: number[]
  private index = 0

  constructor(values: number[]) {
    this.values = [...values]
  }

  roll(low: number, high: number): number {
    if (this.index >= this.values.length) {
      throw new PyRuntimeError(`ScriptedDice exhausted after ${this.index} rolls`)
    }
    const value = this.values[this.index]!
    if (!(low <= value && value <= high)) {
      throw new PyValueError(`ScriptedDice value ${value} out of bounds [${low}, ${high}]`)
    }
    this.index++
    return value
  }
}

/** Python's `RuntimeError`, as `rng.py` raises it for a scripted dice run out. */
class PyRuntimeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RuntimeError'
  }
}

/** Python's `ValueError`, as `rng.py` raises it for a scripted value outside the bounds. */
class PyValueError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ValueError'
  }
}
