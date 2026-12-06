/**
 * Python behaviors that the port keeps and that JavaScript does not copy (spec #149). Use these helpers where the
 * Python code relied on one: `truthy` for `if value`, `pyRound` for `round`, `pyStr` and `pyRepr` for an f-string,
 * `pyDumps` for `json.dumps`, `loads` and `pyDict` for a dict, `pyCopy` for `copy.deepcopy`, `filesUnder` for `os.walk`,
 * `pyResolve` for `Path.resolve`, `pad3` for `f"{n:03d}"` and `pyMin` for `min` with a key.
 *
 * JavaScript has no float with no fraction, so a number that is an integer always prints as a Python int: `1.0`
 * prints as `1`.
 */
import { readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

/** A value as Python's `json.loads` gives it. `loadsOrdered` gives a `Map` for a dict, `JSON.parse` an object. */
export type PyValue = null | undefined | boolean | number | string | PyValue[] | Map<string, PyValue> | { [key: string]: PyValue }

/** Python's `bool(value)`: None, False, 0, and an empty string, list or dict are false. */
export function truthy(value: PyValue): boolean {
  if (value === null || value === undefined) return false
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'boolean') return value
  if (typeof value === 'string' || Array.isArray(value)) return value.length > 0
  if (value instanceof Map) return value.size > 0
  return Object.keys(value).length > 0
}

const MAX_DIGITS = 20

/**
 * Python's `round(x, ndigits)` for `ndigits` from 0 to 20: half to even on the exact binary value of `x`.
 * `toFixed` also rounds the exact value, but it takes a tie away from zero. A tie at `ndigits` decimals is
 * `x * 2 ** (ndigits + 1)` being an odd integer.
 */
export function pyRound(x: number, ndigits = 0): number {
  if (!Number.isInteger(ndigits) || ndigits < 0 || ndigits > MAX_DIGITS) {
    throw new RangeError(`pyRound takes 0 to ${MAX_DIGITS} digits, not ${ndigits}`)
  }
  if (!Number.isFinite(x)) return x
  const fixed = x.toFixed(ndigits)
  const scaled = x * 2 ** (ndigits + 1)
  if (!Number.isInteger(scaled) || Math.abs(scaled % 2) !== 1 || Number(fixed.at(-1)) % 2 === 0) return Number(fixed)
  return Number(towardZero(fixed, ndigits))
}

/** `fixed`, a decimal with `ndigits` decimals, one unit in its last place nearer to zero. */
function towardZero(fixed: string, ndigits: number): string {
  const sign = fixed.startsWith('-') ? '-' : ''
  const units = (BigInt(fixed.replace(/[-.]/g, '')) - 1n).toString().padStart(ndigits + 1, '0')
  return ndigits === 0 ? `${sign}${units}` : `${sign}${units.slice(0, -ndigits)}.${units.slice(-ndigits)}`
}

/**
 * Python's `sum(values)` of floats since 3.12: Neumaier's compensated sum, so `sum([0.1] * 10)` is `1.0` where a plain
 * loop gives `0.9999999999999999`.
 */
export function pySum(values: number[]): number {
  let total = 0
  let compensation = 0
  for (const x of values) {
    const t = total + x
    compensation += Math.abs(total) >= Math.abs(x) ? total - t + x : x - t + total
    total = t
  }
  return compensation !== 0 && Number.isFinite(compensation) ? total + compensation : total
}

/** Python's `str(value)`, which an f-string prints: a string as it is, anything else as `pyRepr`. */
export function pyStr(value: unknown): string {
  return typeof value === 'string' ? value : pyRepr(value)
}

/** Python's `repr(value)`, which `{value!r}` prints. `undefined` prints as `None`, as a missing key read with `get`. */
export function pyRepr(value: unknown): string {
  if (value === null || value === undefined) return 'None'
  if (typeof value === 'boolean') return value ? 'True' : 'False'
  if (typeof value === 'number') return numberRepr(value)
  if (typeof value === 'string') return stringRepr(value)
  if (Array.isArray(value)) return `[${value.map(pyRepr).join(', ')}]`
  if (value instanceof Map || isPlainObject(value)) {
    return `{${entries(value as Map<string, PyValue>).map(([k, v]) => `${stringRepr(k)}: ${pyRepr(v)}`).join(', ')}}`
  }
  throw new TypeError(`pyRepr takes a value that JSON can hold, not ${typeof value}`)
}

function isPlainObject(value: unknown): value is { [key: string]: PyValue } {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype
}

function entries(value: Map<string, PyValue> | { [key: string]: PyValue }): [string, PyValue][] {
  const all = value instanceof Map ? [...value.entries()] : Object.entries(value)
  return all.filter(([, v]) => v !== undefined)
}

/** Python's `repr` of an int, or of a float: the shortest digits, with an exponent below 1e-4 and from 1e16. */
function numberRepr(value: number): string {
  if (Number.isNaN(value)) return 'nan'
  if (!Number.isFinite(value)) return value > 0 ? 'inf' : '-inf'
  if (Number.isInteger(value)) return BigInt(value).toString()
  const [mantissa = '', exponentText = '0'] = value.toExponential().split('e')
  const sign = mantissa.startsWith('-') ? '-' : ''
  const digits = mantissa.replace(/[-.]/g, '')
  const exponent = Number(exponentText)
  if (exponent < -4 || exponent >= 16) {
    const shown = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits
    return `${sign}${shown}e${exponent < 0 ? '-' : '+'}${String(Math.abs(exponent)).padStart(2, '0')}`
  }
  if (exponent < 0) return `${sign}0.${'0'.repeat(-exponent - 1)}${digits}`
  const whole = digits.slice(0, exponent + 1).padEnd(exponent + 1, '0')
  return `${sign}${whole}.${digits.slice(exponent + 1) || '0'}`
}

// Python's str.isprintable() is false for the categories Cc, Cf, Cs, Co, Cn, Zl, Zp and Zs, except the space.
const UNPRINTABLE = /[\p{C}\p{Z}]/u

function stringRepr(text: string): string {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'"
  let out = ''
  for (const char of text) {
    if (char === quote || char === '\\') out += `\\${char}`
    else if (char === '\t') out += '\\t'
    else if (char === '\n') out += '\\n'
    else if (char === '\r') out += '\\r'
    else if (char !== ' ' && UNPRINTABLE.test(char)) out += escapeCode(char.codePointAt(0)!)
    else out += char
  }
  return `${quote}${out}${quote}`
}

function escapeCode(code: number): string {
  if (code <= 0xff) return `\\x${code.toString(16).padStart(2, '0')}`
  if (code <= 0xffff) return `\\u${code.toString(16).padStart(4, '0')}`
  return `\\U${code.toString(16).padStart(8, '0')}`
}

/**
 * Python's `json.dumps(value)` or `json.dumps(value, indent=indent)`: `", "` and `": "` between items with no
 * indent, `","` with one, and U+007F and each character past it as `\uXXXX`. A `Map` writes as an object in its order,
 * and a key whose value is `undefined` is left out, as `JSON.stringify` does.
 */
export function pyDumps(value: PyValue, indent?: number): string {
  return dump(value, indent, '')
}

function dump(value: PyValue, indent: number | undefined, outer: string): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return numberJson(value)
  if (typeof value === 'string') return stringJson(value)
  const items: [string | null, PyValue][] = Array.isArray(value) ? value.map((v) => [null, v]) : entries(value)
  const [open, close] = Array.isArray(value) ? ['[', ']'] : ['{', '}']
  if (items.length === 0) return `${open}${close}`
  const inner = indent === undefined ? '' : outer + ' '.repeat(indent)
  const parts = items.map(([k, v]) => `${k === null ? '' : `${stringJson(k)}: `}${dump(v, indent, inner)}`)
  if (indent === undefined) return `${open}${parts.join(', ')}${close}`
  return `${open}\n${inner}${parts.join(`,\n${inner}`)}\n${outer}${close}`
}

function numberJson(value: number): string {
  if (Number.isNaN(value)) return 'NaN'
  if (!Number.isFinite(value)) return value > 0 ? 'Infinity' : '-Infinity'
  return numberRepr(value)
}

function stringJson(text: string): string {
  return JSON.stringify(text).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

/**
 * Python's `json.loads(text)`, with each JSON object as a `Map` in the order of the text. `JSON.parse` puts
 * integer-like keys first, in number order, where a Python dict keeps them where they were. Throws `SyntaxError`.
 */
export function loadsOrdered(text: string): PyValue {
  const reader = new JsonReader(text)
  const value = reader.value()
  reader.end()
  return value
}

/**
 * A Python dict: an object whose keys stay in insertion order, also integer-like keys, which a plain object puts first
 * in number order. `Object.keys`, `Object.entries`, `for in` and `JSON.stringify` follow that order. A spread
 * (`{...dict}`) and `structuredClone` do not: use `pyCopy` to copy one.
 */
export function pyDict<T = PyValue>(entries: Iterable<readonly [string, T]> = []): Record<string, T> {
  const order: string[] = []
  const empty: Record<string, T> = {}
  const dict = new Proxy(empty, {
    defineProperty(target, key, descriptor) {
      if (typeof key === 'string' && !Object.hasOwn(target, key)) order.push(key)
      return Reflect.defineProperty(target, key, descriptor)
    },
    deleteProperty(target, key) {
      if (typeof key === 'string' && Object.hasOwn(target, key)) order.splice(order.indexOf(key), 1)
      return Reflect.deleteProperty(target, key)
    },
    ownKeys: () => [...order],
  })
  for (const [key, value] of entries) dict[key] = value
  return dict
}

/** Python's `json.loads(text)`, with each JSON object as a `pyDict`. Throws `SyntaxError`. */
export function loads(text: string): PyValue {
  return fromMaps(loadsOrdered(text))
}

function fromMaps(value: PyValue): PyValue {
  if (value instanceof Map) return pyDict([...value].map(([k, v]) => [k, fromMaps(v)] as const))
  return Array.isArray(value) ? value.map(fromMaps) : value
}

/** Python's `copy.deepcopy(value)` of a JSON value: each object becomes a `pyDict` with the keys in the same order. */
export function pyCopy<T>(value: T): T {
  if (Array.isArray(value)) return value.map(pyCopy) as T
  if (value === null || typeof value !== 'object') return value
  return pyDict(Object.entries(value).map(([k, v]) => [k, pyCopy(v as PyValue)] as const)) as T
}

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y
const WHITESPACE = /[ \t\n\r]*/y
// `JSON.parse` of the match refuses a control character and a wrong escape.
const STRING = /"(?:[^"\\]|\\.)*"/y

class JsonReader {
  private at = 0
  private readonly text: string

  constructor(text: string) {
    this.text = text
  }

  value(): PyValue {
    this.skip()
    const char = this.text[this.at]
    if (char === '{') return this.object()
    if (char === '[') return this.array()
    if (char === '"') return this.string()
    for (const [word, value] of [['true', true], ['false', false], ['null', null]] as const) {
      if (this.text.startsWith(word, this.at)) {
        this.at += word.length
        return value
      }
    }
    return Number(this.match(NUMBER, 'a value'))
  }

  end(): void {
    this.skip()
    if (this.at < this.text.length) this.fail('the end of the text')
  }

  private object(): Map<string, PyValue> {
    const map = new Map<string, PyValue>()
    this.at++
    this.skip()
    if (this.take('}')) return map
    do {
      this.skip()
      const key = this.string()
      this.skip()
      this.expect(':')
      map.set(key, this.value())
      this.skip()
    } while (this.take(','))
    this.expect('}')
    return map
  }

  private array(): PyValue[] {
    const list: PyValue[] = []
    this.at++
    this.skip()
    if (this.take(']')) return list
    do {
      list.push(this.value())
      this.skip()
    } while (this.take(','))
    this.expect(']')
    return list
  }

  private string(): string {
    return JSON.parse(this.match(STRING, 'a string')) as string
  }

  private match(pattern: RegExp, what: string): string {
    pattern.lastIndex = this.at
    const found = pattern.exec(this.text)
    if (found === null) this.fail(what)
    this.at += found[0].length
    return found[0]
  }

  private skip(): void {
    this.match(WHITESPACE, 'whitespace')
  }

  private take(char: string): boolean {
    if (this.text[this.at] !== char) return false
    this.at++
    return true
  }

  private expect(char: string): void {
    if (!this.take(char)) this.fail(`'${char}'`)
  }

  private fail(what: string): never {
    throw new SyntaxError(`expected ${what} at character ${this.at} of the JSON text`)
  }
}

/**
 * Every file under `root` that Python's `os.walk(root)` lists, also in subfolders, sorted by code point as `sorted`
 * does. A missing folder or one that cannot be read gives no files. A symlink to a folder is not entered and is not a
 * file. `enter(name)` says whether to walk into a subfolder, as an edit of `dirs` in the loop of `os.walk` does.
 */
export function filesUnder(root: string, enter: (name: string) => boolean = () => true): string[] {
  const found: string[] = []
  const walk = (folder: string) => {
    let names
    try {
      names = readdirSync(folder, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of names) {
      const path = join(folder, entry.name)
      if (entry.isDirectory()) {
        if (enter(entry.name)) walk(path)
      } else if (!(entry.isSymbolicLink() && isFolder(path))) {
        found.push(path)
      }
    }
  }
  walk(root)
  return found.sort(byCodePoint)
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

const MAX_LINKS = 40

/**
 * Python's `Path(path).resolve()`: the absolute path with each symlink resolved, also a symlink whose target does not
 * exist. A missing part stays as it is. A `..` part is read before the symlinks, where Python reads it after.
 */
export function pyResolve(path: string, links = 0): string {
  const absolute = resolve(path)
  try {
    return realpathSync(absolute)
  } catch {
    // A part is missing: resolve the parent, then follow this part if it is a symlink.
  }
  const parent = dirname(absolute)
  if (parent === absolute) return absolute
  const joined = join(pyResolve(parent, links), basename(absolute))
  if (links >= MAX_LINKS) return joined
  let target: string
  try {
    target = readlinkSync(joined)
  } catch {
    return joined
  }
  return pyResolve(resolve(dirname(joined), target), links + 1)
}

/** `n` with three digits at least, as Python's `f"{n:03d}"`: the sign counts as a digit. */
export function pad3(n: number): string {
  return n < 0 ? `-${String(-n).padStart(2, '0')}` : String(n).padStart(3, '0')
}

/** Python's `min(items, key=key)`: the first item with the least key. Throws `RangeError` for no items. */
export function pyMin<T>(items: readonly T[], key: (item: T) => number): T {
  if (items.length === 0) throw new RangeError('min() arg is an empty sequence')
  let best: T = items[0]!
  let bestKey = key(best)
  for (const item of items.slice(1)) {
    const k = key(item)
    if (k < bestKey) {
      best = item
      bestKey = k
    }
  }
  return best
}

/** Python's order of two strings: by code point. JavaScript's default sort compares UTF-16 units. */
export function byCodePoint(a: string, b: string): number {
  const one = [...a]
  const two = [...b]
  for (let i = 0; i < Math.min(one.length, two.length); i++) {
    const diff = one[i]!.codePointAt(0)! - two[i]!.codePointAt(0)!
    if (diff !== 0) return diff
  }
  return one.length - two.length
}
