/**
 * Python behaviors that the port keeps and that JavaScript does not copy (spec #149). Use these helpers where the
 * Python code relied on one: `truthy` for `if value`, `pyRound` for `round`, `pyStrip` for `strip`, `pyInt` for
 * `int` of a string, `pyReadText` for `Path.read_text`, `pyStr` and `pyRepr` for an f-string,
 * `pyDumps` for `json.dumps`, `loads` for `json.loads`, `pyDict` for a dict, `pyCopy` for `copy.deepcopy`, `filesUnder`
 * for `os.walk`, `pyResolve` for `Path.resolve`, `pad3` for `f"{n:03d}"`, `pyIndex` for a list index and `pyMin` for
 * `min` with a key. The rule for dicts is in `packages/server/README.md`.
 *
 * JavaScript has no float with no fraction, so a number that is an integer always prints as a Python int: `1.0`
 * prints as `1`.
 */
import { lstatSync, readdirSync, readFileSync, readlinkSync, statSync } from 'node:fs'
import { dirname, isAbsolute, join, sep } from 'node:path'
import { ValueError } from './rng.ts'

/** A value as Python's `json.loads` gives it. `loads` gives a `PyDict` for each JSON object. */
export type PyValue = null | undefined | boolean | number | string | PyValue[] | { [key: string]: PyValue }

declare const DICT: unique symbol

/**
 * A Python dict: an object whose keys stay in insertion order, also integer-like keys such as `"10"` and `"9"`. Make
 * one with `pyDict`, `loads` or `pyCopy`. The type check refuses a `{}` literal, which puts integer-like keys first.
 * An object rest of a dict keeps this type and is a plain object, so the `pydict/keep-order` rule of ESLint refuses it.
 */
export type PyDict<T = PyValue> = { [key: string]: T } & { readonly [DICT]: true }

/** Python's `bool(value)`: None, False, 0, and an empty string, list or dict are false. */
export function truthy(value: PyValue): boolean {
  if (value === null || value === undefined) return false
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'boolean') return value
  if (typeof value === 'string' || Array.isArray(value)) return value.length > 0
  return Object.keys(value).length > 0
}

/**
 * True for a number that Python's `loads` reads as an int. JavaScript has one number type, so a value of 1e21 or more
 * stands for a float such as `1e+21`, which Python's `type(value) is int` refuses.
 */
export function isWholeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && Math.abs(value) < 1e21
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
 * Python 3.12's `sum(values)`. Leading whole numbers add exactly, the first float adds with no compensation, then each
 * float adds with Neumaier's compensation and each whole number adds plainly. A JavaScript number cannot tell `2` from
 * `2.0`, so a whole value counts as an int. Use `pySumFloats` for a list that Python holds as floats only.
 */
export function pySum(values: number[]): number {
  let total = 0
  let at = 0
  while (at < values.length && Number.isInteger(values[at]!)) total += values[at++]!
  if (at === values.length) return total
  total += values[at++]!
  let compensation = 0
  for (const x of values.slice(at)) {
    if (Number.isInteger(x)) {
      total += x
      continue
    }
    const t = total + x
    compensation += Math.abs(total) >= Math.abs(x) ? total - t + x : x - t + total
    total = t
  }
  return compensation !== 0 && Number.isFinite(compensation) ? total + compensation : total
}

/** Python 3.12's `sum(values)` of floats: Neumaier's compensated sum, so `sum([0.1] * 10)` is `1.0` where a plain loop gives `0.9999999999999999`. */
export function pySumFloats(values: number[]): number {
  let total = 0
  let compensation = 0
  for (const x of values) {
    const t = total + x
    compensation += Math.abs(total) >= Math.abs(x) ? total - t + x : x - t + total
    total = t
  }
  return compensation !== 0 && Number.isFinite(compensation) ? total + compensation : total
}

/** The exact product `x * y` as a high part and a low part: Dekker's product with Veltkamp's split. */
function exactProduct(x: number, y: number): [number, number] {
  const z = x * y
  const split = (a: number): [number, number] => {
    const c = 134217729 * a
    const hi = c - (c - a)
    return [hi, a - hi]
  }
  const [xh, xl] = split(x)
  const [yh, yl] = split(y)
  return [z, xh * yh - z + xh * yl + xl * yh + xl * yl]
}

/** The exact sum `a + b`, for `|a| >= |b|`, as a high part and a low part. */
function fastTwoSum(a: number, b: number): [number, number] {
  const x = a + b
  return [x, b - (x - a)]
}

/**
 * Python's `math.hypot(*values)` and `math.dist`: `vector_norm` of CPython 3.12, which scales, squares and adds with
 * no loss, then corrects the square root. `Math.hypot` can differ from it in the last bit.
 */
export function pyHypot(...values: number[]): number {
  const vec = values.map(Math.abs)
  if (vec.some((v) => v === Infinity)) return Infinity
  if (vec.some(Number.isNaN)) return NaN
  const max = Math.max(0, ...vec)
  if (max === 0 || vec.length <= 1) return max
  let maxE = Math.floor(Math.log2(max)) + 1
  while (max * 2 ** -maxE >= 1) maxE += 1
  while (max * 2 ** -maxE < 0.5) maxE -= 1
  if (maxE < -1023) return Math.hypot(...values)
  const scale = 2 ** -maxE
  let csum = 1
  let frac1 = 0
  let frac2 = 0
  for (const v of vec) {
    const x = v * scale
    const [hi, lo] = exactProduct(x, x)
    const [sum, rest] = fastTwoSum(csum, hi)
    csum = sum
    frac1 += lo
    frac2 += rest
  }
  let h = Math.sqrt(csum - 1 + (frac1 + frac2))
  const [hi, lo] = exactProduct(-h, h)
  const [sum, rest] = fastTwoSum(csum, hi)
  csum = sum
  frac1 += lo
  frac2 += rest
  const x = csum - 1 + (frac1 + frac2)
  h += x / (2 * h)
  return h / scale
}

/**
 * Python's `f"{x:g}"`: six significant digits, half to even, with no trailing zeros, and an exponent of two digits or
 * more when the exponent is below -4 or from 6.
 */
export function pyFormatG(x: number): string {
  if (Number.isNaN(x)) return 'nan'
  if (!Number.isFinite(x)) return x > 0 ? 'inf' : '-inf'
  if (x === 0) return Object.is(x, -0) ? '-0' : '0'
  const [mantissa, exponent] = sixDigits(x)
  const trimmed = mantissa.includes('.') ? mantissa.replace(/\.?0+$/, '') : mantissa
  if (exponent < -4 || exponent >= 6) {
    return `${trimmed}e${exponent < 0 ? '-' : '+'}${String(Math.abs(exponent)).padStart(2, '0')}`
  }
  const sign = trimmed.startsWith('-') ? '-' : ''
  const digits = trimmed.replace(/^-/, '').replace('.', '')
  const point = exponent + 1
  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`
  const whole = digits.padEnd(point, '0').slice(0, point)
  const fraction = digits.slice(point)
  return `${sign}${whole}${fraction ? `.${fraction}` : ''}`
}

/** `x` rounded half to even to six significant digits, as the mantissa text `d.ddddd` and the decimal exponent. */
function sixDigits(x: number): [string, number] {
  const exponent = Number(x.toExponential(5).split('e')[1])
  if (5 - exponent >= 0 && 5 - exponent <= MAX_DIGITS) {
    const [mantissa, power] = pyRound(x, 5 - exponent).toExponential(5).split('e') as [string, string]
    return [mantissa, Number(power)]
  }
  if (!Number.isInteger(x)) {
    const [mantissa, power] = x.toExponential(5).split('e') as [string, string]
    return [mantissa, Number(power)]
  }
  const negative = x < 0
  const n = BigInt(Math.abs(x))
  const unit = 10n ** BigInt(String(n).length - 6)
  let kept = n / unit
  const rest = n % unit
  if (rest * 2n > unit || (rest * 2n === unit && kept % 2n === 1n)) kept += 1n
  const text = String(kept)
  const power = String(n).length - 6 + text.length - 1
  return [`${negative ? '-' : ''}${text[0]}.${text.slice(1, 6)}`, power]
}

/** Python's `repr(container[key])`, where `floats` marks the numbers that are floats. */
export function pyReprAt(container: PyValue[] | PyDict, key: string | number, floats: JsonFloats): string {
  const value = (container as Record<string | number, PyValue>)[key]
  return typeof value === 'number' && floats.has(container, key) ? numberRepr(value, true) : repr(value, floats)
}

/** Python's `str(container[key])`, where `floats` marks the numbers that are floats. */
export function pyStrAt(container: PyValue[] | PyDict, key: string | number, floats: JsonFloats): string {
  const value = (container as Record<string | number, PyValue>)[key]
  return typeof value === 'string' ? value : pyReprAt(container, key, floats)
}

/** Python's `str(value)`, which an f-string prints: a string as it is, anything else as `pyRepr`. */
export function pyStr(value: unknown): string {
  return typeof value === 'string' ? value : pyRepr(value)
}

/** Python's `value or fallback`: `value` when it is true as `truthy` reads it, else `fallback`. */
export function pyOr<T>(value: unknown, fallback: T): unknown {
  return truthy(value as PyValue) ? value : fallback
}

/**
 * Python's `dict.get(key, fallback)`: the value of `key` when `dict` holds it as its own key, even `null`, else
 * `fallback`. A key such as `"constructor"` does not read `Object.prototype`.
 */
export function pyGet<T, F = undefined>(dict: Readonly<Record<string, T>>, key: unknown, fallback?: F): T | F {
  return typeof key === 'string' && Object.hasOwn(dict, key) ? dict[key]! : (fallback as F)
}

/**
 * The items of a `for` loop over `value` in Python: a list's items, a string's characters, a dict's keys. Throws a
 * `TypeError` with Python's message for a value that Python cannot iterate.
 */
export function pyList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string') return [...value]
  if (value !== null && typeof value === 'object') return Object.keys(value)
  throw new TypeError(`'${pyTypeName(value)}' object is not iterable`)
}

/**
 * Python's `dict(value)` for a JSON value: a dict is copied, a list or string of pairs gives its pairs, and anything
 * else raises Python's `TypeError` or `ValueError`. A key that is not text becomes its `pyStr`, because a `PyDict`
 * holds text keys only.
 */
export function pyDictOf(value: unknown): PyDict<PyValue> {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) return pyDict(Object.entries(value as Record<string, PyValue>))
  const out = pyDict<PyValue>()
  pyList(value).forEach((item, index) => {
    if (item === null || typeof item !== 'object' && typeof item !== 'string') {
      throw new TypeError(`cannot convert dictionary update sequence element #${index} to a sequence`)
    }
    const pair = pyList(item)
    if (pair.length !== 2) throw new ValueError(`dictionary update sequence element #${index} has length ${pair.length}; 2 is required`)
    checkHashable(pair[0])
    out[pyStr(pair[0])] = pair[1] as PyValue
  })
  return out
}

/** Throw Python's `TypeError` for a list or dict used as a dict key, as `key in dict` and `dict.get(key)` do. */
export function checkHashable(key: unknown): void {
  if (key !== null && typeof key === 'object') throw new TypeError(`unhashable type: '${pyTypeName(key)}'`)
}

/** Python's `type(value).__name__` for a JSON value. */
export function pyTypeName(value: unknown): string {
  if (value === null || value === undefined) return 'NoneType'
  if (typeof value === 'boolean') return 'bool'
  if (typeof value === 'number') return Number.isInteger(value) ? 'int' : 'float'
  if (typeof value === 'string') return 'str'
  return Array.isArray(value) ? 'list' : 'dict'
}

/** Python's `text.splitlines()`: it splits at each line boundary that Python knows, and keeps no final empty line. */
export function pySplitlines(text: string): string[] {
  const lines: string[] = []
  let start = 0
  for (let i = 0; i < text.length; i++) {
    if (!LINE_BREAKS.has(text[i]!)) continue
    lines.push(text.slice(start, i))
    if (text[i] === '\r' && text[i + 1] === '\n') i++
    start = i + 1
  }
  if (start < text.length) lines.push(text.slice(start))
  return lines
}

const LINE_BREAKS = new Set(['\n', '\r', '\v', '\f', '\x1c', '\x1d', '\x1e', '\x85', '\u2028', '\u2029'])

const ERRNO: Record<string, [number, string]> = {
  ENOENT: [2, 'No such file or directory'],
  EACCES: [13, 'Permission denied'],
  EEXIST: [17, 'File exists'],
  ENOTDIR: [20, 'Not a directory'],
  EISDIR: [21, 'Is a directory'],
  EIO: [5, 'Input/output error'],
  ELOOP: [40, 'Too many levels of symbolic links'],
  ENAMETOOLONG: [36, 'File name too long'],
  EADDRINUSE: [98, 'Address already in use'],
  EADDRNOTAVAIL: [99, 'Cannot assign requested address'],
}

/** The `strerror` of the `OSError` that Python raises for a file error of Node, such as `Permission denied`. */
export function pyStrerror(error: unknown): string {
  const known = ERRNO[(error as NodeJS.ErrnoException).code ?? '']
  if (known !== undefined) return known[1]
  return error instanceof Error ? error.message : pyStr(error)
}

/** True for an error of Node's file system, which has a POSIX code such as `ENOENT`. */
export function isFileSystemError(error: unknown): boolean {
  return error instanceof Error && ERRNO[(error as NodeJS.ErrnoException).code ?? ''] !== undefined
}

/** Python's `OSError`: a file operation failed. The message is the text that Python prints for it. */
export class OSError extends Error {
  override name = 'OSError'
}

/** Python's `StopIteration`: `next()` found no item and had no default. */
export class StopIteration extends Error {
  override name = 'StopIteration'
}

/**
 * A file error of Node as Python's `OSError` prints it, for example `[Errno 2] No such file or directory: '/a.md'`.
 * `path` is the file that Python names. An error with no known code keeps Node's message.
 */
export function pyOSErrorText(error: unknown, path: string): string {
  const known = ERRNO[(error as NodeJS.ErrnoException).code ?? '']
  if (known === undefined) return error instanceof Error ? error.message : pyStr(error)
  return `[Errno ${known[0]}] ${known[1]}: ${pyRepr(path)}`
}

// Python's str.isspace() is true for the categories Zs, Zl and Zp, the characters with bidirectional class WS, B or
// S, and the ASCII whitespace. It is false for the BOM (Cf), which ECMAScript's trim() strips.
const PY_SPACE = new Set([
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x1c, 0x1d, 0x1e, 0x1f, 0x20, 0x85, 0xa0, 0x1680,
  0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200a,
  0x2028, 0x2029, 0x202f, 0x205f, 0x3000,
].map((code) => String.fromCodePoint(code)))

/** Python's `text.strip()`: it drops the characters where `str.isspace()` is true, from both ends. */
export function pyStrip(text: string): string {
  const chars = [...text]
  let start = 0
  let end = chars.length
  while (start < end && PY_SPACE.has(chars[start]!)) start++
  while (end > start && PY_SPACE.has(chars[end - 1]!)) end--
  return chars.slice(start, end).join('')
}

/** A regex character class, for the `u` flag, of the characters that Python's `\s` matches in a str pattern. */
export const PY_SPACE_CLASS = `[${[...PY_SPACE].join('')}]`

const PY_SPACE_RUN = new RegExp(`${PY_SPACE_CLASS}+`, 'u')

/** Python's `text.split()`: the words between runs of the characters where `str.isspace()` is true. */
export function pySplit(text: string): string[] {
  return text.split(PY_SPACE_RUN).filter((word) => word !== '')
}

/** Python's `int(text)` of a string: the whole number in Unicode decimal digits, or null where `int` raises `ValueError`. */
export function pyInt(text: string): number | null {
  const digits = pyIntText(text)
  return digits === null ? null : Number(digits) + 0
}

// int() strips the characters of PY_SPACE apart from the separators \x1c to \x1f.
const INT_SPACE = `[${[...PY_SPACE].filter((c) => c < '\x1c' || c > '\x1f').join('')}]*`
const INT_TEXT = new RegExp(`^${INT_SPACE}([+-]?\\p{Nd}+(?:_\\p{Nd}+)*)${INT_SPACE}$`, 'u')

/** The text of `str(int(text))` in ASCII digits, for example `-12` for ` -1_٢ `, or null where `int` raises. */
export function pyIntText(text: string): string | null {
  const match = INT_TEXT.exec(text)
  if (match === null) return null
  const digits = [...match[1]!.replaceAll('_', '')].map((c) => (/\p{Nd}/u.test(c) ? String(digitValue(c)) : c)).join('')
  const unsigned = digits.replace(/^[+-]/, '').replace(/^0+(?=\d)/, '')
  return digits.startsWith('-') && unsigned !== '0' ? `-${unsigned}` : unsigned
}

/** Python's `f"{n:+d}"`: a whole number with its sign, such as `+2`, `+0` or `-1`. */
export function pySigned(n: number): string {
  return n < 0 ? `${n}` : `+${n}`
}

/**
 * The characters where Python's `str.isdigit()` is true: the decimal digits, and the digits that are not decimals,
 * such as `²`, for which `int()` raises `ValueError`. The list comes from Python 3.12.
 */
const DIGITS = new RegExp(
  '^[\\p{Nd}\\u00b2\\u00b3\\u00b9\\u1369-\\u1371\\u19da\\u2070\\u2074-\\u2079\\u2080-\\u2089\\u2460-\\u2468' +
    '\\u2474-\\u247c\\u2488-\\u2490\\u24ea\\u24f5-\\u24fd\\u24ff\\u2776-\\u277e\\u2780-\\u2788\\u278a-\\u2792' +
    '\\u{10a40}-\\u{10a43}\\u{10e60}-\\u{10e68}\\u{11052}-\\u{1105a}\\u{1f100}-\\u{1f10a}]+$',
  'u',
)

/** Python's `text.isdigit()`. */
export function pyIsDigit(text: string): boolean {
  return DIGITS.test(text)
}

/** Python's `KeyError`: `dict[key]` of a key that the dict does not hold. Its message is the repr of the key. */
export class KeyError extends Error {
  constructor(key: unknown) {
    super(pyRepr(key))
    this.name = 'KeyError'
  }
}

/** Python's `dict[key]`: the value of an own key, or `KeyError`. */
export function pyItem<T>(dict: Readonly<Record<string, T>>, key: string): T {
  if (!Object.hasOwn(dict, key)) throw new KeyError(key)
  return dict[key]!
}

/** Python's `int(value)` of a JSON value: it truncates a float, reads a string as `pyInt` does, and raises as Python does. */
export function pyIntOf(value: unknown): number {
  if (typeof value === 'boolean') return Number(value)
  if (typeof value === 'number') return Math.trunc(value) + 0
  if (typeof value === 'string') {
    const parsed = pyInt(value)
    if (parsed === null) throw new ValueError(`invalid literal for int() with base 10: ${pyRepr(value)}`)
    return parsed
  }
  throw new TypeError(`int() argument must be a string, a bytes-like object or a real number, not '${pyTypeName(value)}'`)
}

/** The value of the decimal digit `digit`. Unicode puts each set of decimal digits in a run of ten, from 0 to 9. */
function digitValue(digit: string): number {
  let code = digit.codePointAt(0)!
  let value = 0
  while (/\p{Nd}/u.test(String.fromCodePoint(code - 1))) {
    code--
    value++
  }
  return value % 10
}

/**
 * Python's `path.read_text()` with UTF-8: each `\r\n` and each `\r` reads as `\n`. A byte that is not UTF-8 reads as
 * U+FFFD, as `errors="replace"` gives it.
 */
export function pyReadText(path: string): string {
  return readFileSync(path, 'utf8').replace(/\r\n?/g, '\n')
}

/** Python's `UnicodeDecodeError`: the bytes of a file are not valid UTF-8. */
export class UnicodeDecodeError extends Error {
  override name = 'UnicodeDecodeError'
}

const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/**
 * Python's `path.read_text(encoding="utf-8")`: each `\r\n` and each `\r` reads as `\n`, and a BOM stays in the text.
 *
 * @throws UnicodeDecodeError for bytes that are not valid UTF-8.
 */
export function pyReadTextStrict(path: string): string {
  const bytes = readFileSync(path)
  let text
  try {
    text = STRICT_UTF8.decode(bytes)
  } catch (error) {
    if (error instanceof TypeError) throw new UnicodeDecodeError(`'utf-8' codec can't decode ${pyRepr(path)}`, { cause: error })
    throw error
  }
  return text.replace(/\r\n?/g, '\n')
}

// Where String.prototype.toUpperCase().toLowerCase() differs from str.casefold() of Python 3.12 (Unicode 15.0): the
// letters that casefold keeps, among them those that Unicode 15.0 does not have, and the Cherokee lowercase letters,
// which casefold maps to uppercase.
const CASEFOLD_KEEPS = [
  [0x131, 0x131], [0x13a0, 0x13f5], [0x1c89, 0x1c89], [0xa7cb, 0xa7cc], [0xa7ce, 0xa7ce], [0xa7d2, 0xa7d2],
  [0xa7d4, 0xa7d4], [0xa7da, 0xa7da], [0xa7dc, 0xa7dc], [0x10d50, 0x10d65], [0x16ea0, 0x16eb8],
]
const CASEFOLD_UPPER = [[0x13f8, 0x13fd], [0xab70, 0xabbf]]

const inRanges = (code: number, ranges: number[][]) => ranges.some(([low, high]) => code >= low! && code <= high!)

/** Python's `text.casefold()`, for example `ss` for `ß` and `ẞ`. Each code point folds on its own, as in Python. */
export function pyCasefold(text: string): string {
  let folded = ''
  for (const char of text) {
    const code = char.codePointAt(0)!
    if (code === 0x1e9e) folded += 'ss'
    else if (inRanges(code, CASEFOLD_KEEPS)) folded += char
    else if (inRanges(code, CASEFOLD_UPPER)) folded += char.toUpperCase()
    else folded += char.toUpperCase().toLowerCase()
  }
  return folded
}

/** Python's `len(text)`: the number of Unicode code points, not UTF-16 code units. */
export function pyLen(text: string): number {
  return [...text].length
}

/**
 * Python's `text.replace(old, replacement, count)`: `count` is 1 for the first occurrence or -1 for every one, and the
 * replacement is literal, so `$` is not a pattern as JavaScript reads it.
 */
export function pyReplace(text: string, old: string, replacement: string, count: 1 | -1): string {
  if (count === -1) return text.split(old).join(replacement)
  const at = text.indexOf(old)
  return at < 0 ? text : text.slice(0, at) + replacement + text.slice(at + old.length)
}

/** Python's `repr(value)`, which `{value!r}` prints. `undefined` prints as `None`, as a missing key read with `get`. */
export function pyRepr(value: unknown): string {
  return repr(value)
}

function repr(value: unknown, floats?: JsonFloats): string {
  if (value === null || value === undefined) return 'None'
  if (typeof value === 'boolean') return value ? 'True' : 'False'
  if (typeof value === 'number') return numberRepr(value)
  if (typeof value === 'string') return stringRepr(value)
  const item = (container: object, key: string | number, v: unknown) =>
    typeof v === 'number' && floats?.has(container, key) ? numberRepr(v, true) : repr(v, floats)
  if (Array.isArray(value)) return `[${value.map((v, i) => item(value, i, v)).join(', ')}]`
  if (isPlainObject(value)) return `{${entries(value).map(([k, v]) => `${stringRepr(k)}: ${item(value, k, v)}`).join(', ')}}`
  throw new TypeError(`pyRepr takes a value that JSON can hold, not ${typeof value}`)
}

function isPlainObject(value: unknown): value is { [key: string]: PyValue } {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype
}

function entries(value: { [key: string]: PyValue }): [string, PyValue][] {
  return Object.entries(value).filter(([, v]) => v !== undefined)
}

/**
 * Python's `repr` of an int, or of a float: the shortest digits, with an exponent below 1e-4 and from 1e16. A number
 * with no fraction is an int unless `float` is true. A whole number of 1e21 or more prints as a float, as
 * `isWholeNumber` reads it.
 */
function numberRepr(value: number, float = false): string {
  if (Number.isNaN(value)) return 'nan'
  if (!Number.isFinite(value)) return value > 0 ? 'inf' : '-inf'
  if (Number.isInteger(value) && !float && Math.abs(value) < 1e21) return BigInt(value).toString()
  if (Object.is(value, -0)) return '-0.0'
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
 * indent, `","` with one, and U+007F and each character past it as `\uXXXX`. A key whose value is `undefined` is left
 * out, as `JSON.stringify` does. With `ensureAscii` false, as `ensure_ascii=False`, those characters stay as they are;
 * a lone surrogate is still escaped, where Python would write it as it is.
 */
export function pyDumps(value: PyValue, indent?: number, ensureAscii = true, floats?: JsonFloats): string {
  return dump(value, indent, '', ensureAscii ? stringJson : (text) => JSON.stringify(text), floats, false)
}

function dump(
  value: PyValue, indent: number | undefined, outer: string, string: (text: string) => string, floats: JsonFloats | undefined,
  float: boolean,
): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return numberJson(value, float)
  if (typeof value === 'string') return string(value)
  const items: [string | number, PyValue][] = Array.isArray(value) ? value.map((v, i) => [i, v]) : entries(value)
  const [open, close] = Array.isArray(value) ? ['[', ']'] : ['{', '}']
  if (items.length === 0) return `${open}${close}`
  const inner = indent === undefined ? '' : outer + ' '.repeat(indent)
  const parts = items.map(([k, v]) => {
    const child = dump(v, indent, inner, string, floats, floats?.has(value, k) ?? false)
    return `${typeof k === 'number' ? '' : `${string(k)}: `}${child}`
  })
  if (indent === undefined) return `${open}${parts.join(', ')}${close}`
  return `${open}\n${inner}${parts.join(`,\n${inner}`)}\n${outer}${close}`
}

function numberJson(value: number, float: boolean): string {
  if (Number.isNaN(value)) return 'NaN'
  if (!Number.isFinite(value)) return value > 0 ? 'Infinity' : '-Infinity'
  return numberRepr(value, float)
}

function stringJson(text: string): string {
  return JSON.stringify(text).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
}

/**
 * Python's `json.loads(text)`, with each JSON object as a `PyDict`. Throws `SyntaxError`. `onNumber` receives the
 * path and source text of each number, for callers that distinguish a JSON integer from a float.
 */
export function loads(text: string, onNumber?: (path: readonly (string | number)[], source: string) => void): PyValue {
  const reader = new JsonReader(text, onNumber)
  const value = reader.value()
  reader.end()
  return value
}

/**
 * The JSON numbers with no fraction that Python reads as a float, such as `20.0` or `2e1`. Each mark is on the list or
 * dict that holds the number and its key there, so it moves with that list or dict. `pyRepr` and `pyDumps` print a
 * marked number as a float.
 */
export class JsonFloats {
  private readonly marks = new WeakMap<object, Set<string | number>>()

  has(container: object, key: string | number): boolean {
    return this.marks.get(container)?.has(key) ?? false
  }

  /** Mark `container[key]` as a float when `float` is true, else remove its mark. */
  set(container: object, key: string | number, float: boolean): void {
    const keys = this.marks.get(container) ?? new Set()
    if (float) keys.add(key)
    else keys.delete(key)
    this.marks.set(container, keys)
  }

  /** Copy the mark of `from[fromKey]` to `to[toKey]`. */
  copy(from: object, fromKey: string | number, to: object, toKey: string | number): void {
    this.set(to, toKey, this.has(from, fromKey))
  }
}

/** `loads(text)`, and the numbers of the value that Python reads as a float with no fraction. Throws `SyntaxError`. */
export function loadsWithFloats(text: string): { value: PyValue; floats: JsonFloats } {
  const paths: (readonly (string | number)[])[] = []
  const value = loads(text, (path, source) => {
    if (!isJsonInteger(source) && path.length) paths.push(path)
  })
  const floats = new JsonFloats()
  for (const path of paths) {
    let container = value as Record<string | number, PyValue>
    for (const key of path.slice(0, -1)) container = container[key] as Record<string | number, PyValue>
    floats.set(container, path.at(-1)!, true)
  }
  return { value, floats }
}

/**
 * The message of the `JSONDecodeError` that Python's `json.loads(text)` raises, such as
 * `Expecting ',' delimiter: line 2 column 3 (char 9)`, or null where Python loads `text`.
 */
export function pyJsonErrorText(text: string): string | null {
  const chars = [...text]
  const fail = (message: string, at: number) => new PyJsonError(message, chars, at)
  const space = (at: number) => {
    while (at < chars.length && ' \t\n\r'.includes(chars[at]!)) at++
    return at
  }
  const value = (at: number): number => {
    const char = chars[at]
    if (char === '"') return string(at)
    if (char === '{') return object(at)
    if (char === '[') return array(at)
    for (const word of ['null', 'true', 'false', 'NaN', 'Infinity', '-Infinity']) {
      if (chars.slice(at, at + word.length).join('') === word) return at + word.length
    }
    const end = numberEnd(at)
    if (end === null) throw fail('Expecting value', at)
    return end
  }
  const digit = (at: number) => {
    const char = chars[at]
    return char !== undefined && char >= '0' && char <= '9'
  }
  const digitsEnd = (at: number) => {
    while (digit(at)) at++
    return at
  }
  const numberEnd = (start: number): number | null => {
    let at = chars[start] === '-' ? start + 1 : start
    if (chars[at] === '0') at++
    else if (digit(at)) at = digitsEnd(at)
    else return null
    if (chars[at] === '.' && digit(at + 1)) at = digitsEnd(at + 1)
    if (chars[at] === 'e' || chars[at] === 'E') {
      const sign = chars[at + 1] === '+' || chars[at + 1] === '-' ? at + 2 : at + 1
      if (digit(sign)) at = digitsEnd(sign)
    }
    return at
  }
  const string = (start: number): number => {
    let at = start + 1
    for (;;) {
      while (at < chars.length && chars[at] !== '"' && chars[at] !== '\\') {
        if (chars[at]!.codePointAt(0)! < 0x20) throw fail('Invalid control character at', at)
        at++
      }
      if (at >= chars.length) throw fail('Unterminated string starting at', start)
      if (chars[at] === '"') return at + 1
      at++
      if (at >= chars.length) throw fail('Unterminated string starting at', start)
      if (chars[at] !== 'u') {
        if (!'"\\/bfnrt'.includes(chars[at]!)) throw fail('Invalid \\escape', at - 1)
        at++
        continue
      }
      const end = at + 5
      if (end >= chars.length || !isHex(at + 1)) throw fail('Invalid \\uXXXX escape', at)
      const code = Number.parseInt(chars.slice(at + 1, end).join(''), 16)
      at = end
      if (code >= 0xd800 && code <= 0xdbff && end + 6 < chars.length && chars[end] === '\\' && chars[end + 1] === 'u') {
        if (!isHex(end + 2)) throw fail('Invalid \\uXXXX escape', end + 1)
        at = end + 6
      }
    }
  }
  const isHex = (at: number) => chars.slice(at, at + 4).every((c) => /^[0-9a-fA-F]$/.test(c))
  const object = (start: number): number => {
    let at = space(start + 1)
    if (chars[at] === '}') return at + 1
    for (;;) {
      if (chars[at] !== '"') throw fail('Expecting property name enclosed in double quotes', at)
      at = space(string(at))
      if (chars[at] !== ':') throw fail("Expecting ':' delimiter", at)
      at = space(value(space(at + 1)))
      if (chars[at] === '}') return at + 1
      if (chars[at] !== ',') throw fail("Expecting ',' delimiter", at)
      at = space(at + 1)
    }
  }
  const array = (start: number): number => {
    let at = space(start + 1)
    if (chars[at] === ']') return at + 1
    for (;;) {
      at = space(value(at))
      if (chars[at] === ']') return at + 1
      if (chars[at] !== ',') throw fail("Expecting ',' delimiter", at)
      at = space(at + 1)
    }
  }
  try {
    if (chars[0] === '﻿') throw fail('Unexpected UTF-8 BOM (decode using utf-8-sig)', 0)
    const end = space(value(space(0)))
    if (end !== chars.length) throw fail('Extra data', end)
    return null
  } catch (error) {
    if (error instanceof PyJsonError) return error.message
    throw error
  }
}

class PyJsonError extends Error {
  constructor(message: string, chars: readonly string[], at: number) {
    const before = chars.slice(0, at)
    const line = before.filter((c) => c === '\n').length + 1
    const column = at - before.lastIndexOf('\n')
    super(`${message}: line ${line} column ${column} (char ${at})`)
  }
}

/**
 * A new `PyDict` with `entries` in order. A set of a new key puts it last, also `"__proto__"`, which stays a key and
 * never becomes the prototype. A delete drops the key, and a later set puts it last again.
 */
export function pyDict<T = PyValue>(entries: Iterable<readonly [string, T]> = []): PyDict<T> {
  const order: string[] = []
  const empty: Record<string, T> = {}
  const dict = new Proxy(empty, {
    defineProperty(target, key, descriptor) {
      if (typeof key === 'string' && !Object.hasOwn(target, key)) order.push(key)
      return Reflect.defineProperty(target, key, descriptor)
    },
    set(target, key, value, receiver) {
      if (typeof key !== 'string' || Object.hasOwn(target, key)) return Reflect.set(target, key, value)
      return Reflect.defineProperty(receiver as object, key, { value, writable: true, enumerable: true, configurable: true })
    },
    deleteProperty(target, key) {
      if (typeof key === 'string' && Object.hasOwn(target, key)) order.splice(order.indexOf(key), 1)
      return Reflect.deleteProperty(target, key)
    },
    ownKeys: () => [...order],
  }) as PyDict<T>
  for (const [key, value] of entries) dict[key] = value
  return dict
}

/**
 * Python's `copy.deepcopy(value)` of a JSON value: each object becomes a `PyDict` with its keys in the same order.
 * Throws `TypeError` for an object that JSON cannot hold, such as a `Map`.
 */
export function pyCopy<T>(value: T): T {
  if (Array.isArray(value)) return value.map(pyCopy) as T
  if (value === null || typeof value !== 'object') return value
  if (!isPlainObject(value)) throw new TypeError(`pyCopy takes a value that JSON can hold, not ${value.constructor.name}`)
  return pyDict(Object.entries(value).map(([k, v]) => [k, pyCopy(v)] as const)) as T
}

/** Python's `repr(tuple(values))`: parens, a trailing comma for one item, and each value as `pyRepr`. */
export function pyTupleRepr(values: readonly PyValue[]): string {
  const items = values.map(pyRepr).join(', ')
  return `(${values.length === 1 ? `${items},` : items})`
}

/** Python's `a == b` of two JSON values: dicts by their keys in any order, and a boolean equal to 1 or 0. */
export function pyEquals(a: PyValue, b: PyValue): boolean {
  const scalar = (v: PyValue) => (typeof v === 'boolean' ? Number(v) : v)
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => pyEquals(v, b[i]))
  }
  if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object') {
    const keys = Object.keys(a)
    return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && pyEquals(a[k], b[k]))
  }
  return scalar(a) === scalar(b)
}

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y
const JSON_INTEGER = /^-?(?:0|[1-9]\d*)$/

/** Whether `source` is the JSON token of an integer rather than a float, including `1.0` and `1e0`. */
export function isJsonInteger(source: string): boolean {
  return JSON_INTEGER.test(source)
}

const WHITESPACE = /[ \t\n\r]*/y
// `JSON.parse` of the match refuses a control character and a wrong escape.
const STRING = /"(?:[^"\\]|\\.)*"/y

class JsonReader {
  private at = 0
  private readonly text: string
  private readonly onNumber?: (path: readonly (string | number)[], source: string) => void

  constructor(text: string, onNumber?: (path: readonly (string | number)[], source: string) => void) {
    this.text = text
    this.onNumber = onNumber
  }

  value(path: (string | number)[] = []): PyValue {
    this.skip()
    const char = this.text[this.at]
    if (char === '{') return this.object(path)
    if (char === '[') return this.array(path)
    if (char === '"') return this.string()
    for (const [word, value] of [['true', true], ['false', false], ['null', null]] as const) {
      if (this.text.startsWith(word, this.at)) {
        this.at += word.length
        return value
      }
    }
    for (const word of ['NaN', 'Infinity', '-Infinity']) {
      if (this.text.startsWith(word, this.at)) {
        this.at += word.length
        this.onNumber?.(path, word)
        return Number(word)
      }
    }
    const source = this.match(NUMBER, 'a value')
    this.onNumber?.(path, source)
    return Number(source)
  }

  end(): void {
    this.skip()
    if (this.at < this.text.length) this.fail('the end of the text')
  }

  private object(path: (string | number)[]): PyDict {
    const dict = pyDict()
    this.at++
    this.skip()
    if (this.take('}')) return dict
    do {
      this.skip()
      const key = this.string()
      this.skip()
      this.expect(':')
      dict[key] = this.value([...path, key])
      this.skip()
    } while (this.take(','))
    this.expect('}')
    return dict
  }

  private array(path: (string | number)[]): PyValue[] {
    const list: PyValue[] = []
    this.at++
    this.skip()
    if (this.take(']')) return list
    do {
      list.push(this.value([...path, list.length]))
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

/**
 * `str(Path(first) / ...rest)` of Python's `pathlib` on POSIX: an absolute part starts the path again, and empty and `.`
 * parts and repeated slashes drop out. Unlike `join` of Node, it keeps each `..` part.
 */
export function pyPath(first: string, ...rest: string[]): string {
  let anchor = ''
  let parts: string[] = []
  for (const path of [first, ...rest]) {
    if (path.startsWith('/')) {
      anchor = path.startsWith('//') && !path.startsWith('///') ? '//' : '/'
      parts = []
    }
    parts.push(...path.split('/').filter((part) => part !== '' && part !== '.'))
  }
  return anchor + parts.join('/') || '.'
}

/**
 * Python's `os.path.normpath` on POSIX: it drops empty and `.` parts and reads each `..` as text, so `a/../b` is `b`.
 * Unlike `normalize` of Node, it keeps a leading `//` and drops a trailing slash.
 */
export function pyNormpath(path: string): string {
  if (path === '') return '.'
  const slashes = path.startsWith('//') && !path.startsWith('///') ? 2 : path.startsWith('/') ? 1 : 0
  const parts: string[] = []
  for (const part of path.split('/')) {
    if (part === '' || part === '.') continue
    if (part !== '..' || (!slashes && !parts.length) || parts.at(-1) === '..') parts.push(part)
    else if (parts.length) parts.pop()
  }
  return '/'.repeat(slashes) + parts.join('/') || '.'
}

/** Python's `RuntimeError` from `Path.resolve()` for a path that goes through a symlink loop. */
export class SymlinkLoopError extends Error {}

/**
 * Python's `Path(path).resolve()`, a port of `os.path.realpath`: it reads `path` part by part from the left, follows
 * each symlink, also one whose target does not exist, and reads a `..` part after the symlink before it. A missing part
 * stays as it is. A relative `path` starts at the working folder.
 *
 * @throws SymlinkLoopError when the path goes through a symlink loop, as Python 3.12 raises `RuntimeError`.
 */
export function pyResolve(path: string): string {
  // eslint-disable-next-line no-restricted-properties -- Path.resolve() starts a relative path at the working folder.
  const [resolved] = joinRealPath(isAbsolute(path) ? '' : process.cwd(), path, new Map())
  try {
    statSync(resolved)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ELOOP') throw new SymlinkLoopError(`Symlink loop from ${pyRepr(resolved)}`, { cause: error })
  }
  return resolved
}

/** `rest` resolved onto the resolved `start`, and whether no loop stopped it. `seen` maps each symlink to its target. */
function joinRealPath(start: string, rest: string, seen: Map<string, string | null>): [string, boolean] {
  let path = isAbsolute(rest) ? sep : start
  const parts = rest.split(sep)
  for (const [i, name] of parts.entries()) {
    if (name === '' || name === '.') continue
    if (name === '..') {
      path = path === '' ? '..' : dirname(path)
      continue
    }
    const next = join(path, name)
    let link: string | null = null
    try {
      if (lstatSync(next).isSymbolicLink()) link = readlinkSync(next)
    } catch {
      // A missing part is not a symlink.
    }
    if (link === null) {
      path = next
      continue
    }
    const known = seen.get(next)
    if (known !== undefined) {
      if (known === null) return [join(next, ...parts.slice(i + 1)), false]
      path = known
      continue
    }
    seen.set(next, null)
    const [target, ok] = joinRealPath(path, link, seen)
    if (!ok) return [join(target, ...parts.slice(i + 1)), false]
    seen.set(next, target)
    path = target
  }
  return [path, true]
}

/** `n` with three digits at least, as Python's `f"{n:03d}"`: the sign counts as a digit. */
export function pad3(n: number): string {
  return n < 0 ? `-${String(-n).padStart(2, '0')}` : String(n).padStart(3, '0')
}

/** Python's `IndexError`, which a list index past either end raises. */
export class IndexError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'IndexError'
  }
}

/** Python's `items[index]`: a negative index counts from the end. Throws `IndexError` past either end. */
export function pyIndex<T>(items: readonly T[], index: number): T {
  const at = index < 0 ? items.length + index : index
  if (at < 0 || at >= items.length) throw new IndexError('list index out of range')
  return items[at]!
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
