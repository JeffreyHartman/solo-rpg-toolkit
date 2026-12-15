/** Tests for the helpers of `src/python.ts` against the values that `test/data/python_values.py` computed. */
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test, type TestContext } from 'node:test'
import {
  byCodePoint, checkHashable, isJsonInteger, pyIntText, pyIsDigit, pyItem, pyList, pyStrerror, pyTypeName, PY_SPACE_CLASS,
  pyIntOf, isWholeNumber, pyDictOf, isFileSystemError, OSError, StopIteration,
  filesUnder, loads, pad3, pyCopy, pyDict, pyDumps, pyEquals, pyGet, pyIndex, pyInt, pyJsonErrorText, pyLen, pyMin, pyOr, pyOSErrorText,
  pyCasefold, pyPath, pySigned, pyReadText, pyReadTextStrict, pyReplace, pyRepr, pyResolve, pyFormatG, pyRound, pySplit, pySplitlines, pyStr, pyStrip, pySum, pySumFloats, pyTupleRepr, SymlinkLoopError, truthy,
  type PyValue,
} from '../src/python.ts'
import { ValueError } from '../src/rng.ts'
import { PYTHON_VALUES, RULEBOOK_VALUES, tempFolder } from './fixtures.ts'

interface PythonValues {
  truthy: [PyValue, boolean][]
  round: [number, number, number][]
  str: [PyValue, string][]
  repr: [PyValue, string][]
  sum: [number[], number][]
  format_g: [number, string][]
  dumps: [PyValue, string, string][]
  dumps_unicode: [PyValue, string][]
  json_errors: [string, string | null][]
  ordered: [string, string, string[][]][]
  compact: [string, string][]
  deepcopy: [string, string][]
  dict_ops: [[string, PyValue][], ['set' | 'del', string, PyValue?][], string[], string][]
  strip: [string, string][]
  tuple_repr: [PyValue[], string][]
  int: [string, number | null][]
  equal: [PyValue, PyValue, boolean][]
  or: [PyValue, PyValue][]
  get: [Record<string, PyValue>, unknown, PyValue][]
  splitlines: [string, string[]][]
  os_error: [string, number, string, string, string][]
  index: [string[], number, Outcome][]
  int_of: [unknown, Outcome][]
  list_of: [unknown, Outcome][]
  hashable: [unknown, Outcome][]
  type_name: [PyValue, string][]
  item: [Record<string, PyValue>, string, Outcome][]
  int_text: [string, string | null][]
  is_digit: [string, boolean][]
  digit_code_points: number[]
  space_code_points: number[]
  json_integer: [string, boolean][]
  by_code_point: string[]
}

/** A value, or `['raises', error name, message]` where Python raised. */
type Outcome = PyValue | ['raises', string, string]

/** What `call` returns, or the error it throws in the shape of `Outcome`. */
function outcome(call: () => unknown): unknown {
  try {
    return call()
  } catch (error) {
    return ['raises', (error as Error).name, (error as Error).message]
  }
}

const VALUES = PYTHON_VALUES as unknown as PythonValues

test('truthy is Python bool(): an empty list, dict and string are no value', () => {
  for (const [value, want] of VALUES.truthy) assert.equal(truthy(value), want, JSON.stringify(value))
})

test('pyRound rounds half to even on the binary value, as Python round(x, n)', () => {
  for (const [x, n, want] of VALUES.round) assert.equal(pyRound(x, n), want, `round(${x}, ${n})`)
})

test('pySum adds floats with compensation, as Python 3.12 sum() does', () => {
  for (const [values, want] of VALUES.sum) assert.equal(pySumFloats(values), want, JSON.stringify(values))
})

test('pyStr prints a value as an f-string does', () => {
  for (const [value, want] of VALUES.str) assert.equal(pyStr(value), want, want)
})

test('pyStr of undefined prints None, as a missing dict key read with get() does', () => {
  assert.equal(pyStr(undefined), 'None')
})

test('pyRepr prints a value as Python repr() and the {!r} conversion do', () => {
  for (const [value, want] of VALUES.repr) assert.equal(pyRepr(value), want, want)
})

test('pyDumps writes JSON as json.dumps does, with and without indent', () => {
  for (const [value, compact, indented] of VALUES.dumps) {
    assert.equal(pyDumps(value), compact, compact)
    assert.equal(pyDumps(value, 2), indented, indented)
  }
})

test('pyDumps keeps non-ASCII characters as json.dumps does with ensure_ascii=False', () => {
  for (const [value, want] of VALUES.dumps_unicode) assert.equal(pyDumps(value, 2, false), want, want)
})

test('pyJsonErrorText gives the message of the JSONDecodeError that json.loads raises, or null', () => {
  for (const [text, want] of VALUES.json_errors) assert.equal(pyJsonErrorText(text), want, text)
})

test('loads keeps the key order of the JSON text, also for integer-like keys and __proto__, as json.loads does', () => {
  for (const [text, dumped, keys] of VALUES.ordered) {
    const value = loads(text)
    assert.equal(pyDumps(value), dumped, text)
    assert.deepEqual(keysOf(value), keys, text)
  }
})

test('a __proto__ key of loads is a key and not the prototype', () => {
  const command = loads('{"type": "move", "__proto__": {"to": "hall"}}') as Record<string, PyValue>
  assert.equal(Object.getPrototypeOf(command), Object.prototype)
  assert.ok(!('to' in command))
})

test('loads refuses text that is not JSON', () => {
  for (const text of ['', '{', '{"a" 1}', '[1,]', 'nul', '"a', '1 2']) assert.throws(() => loads(text), SyntaxError, text)
})

test('JSON.stringify writes a dict of loads as json.dumps with no spaces does', () => {
  for (const [text, want] of VALUES.compact) assert.equal(JSON.stringify(loads(text)), want, text)
})

test('pyCopy keeps the key order of each dict, as copy.deepcopy does', () => {
  for (const [text, want] of VALUES.deepcopy) assert.equal(pyDumps(pyCopy(loads(text))), want, text)
})

test('pyCopy refuses a value that JSON cannot hold, such as a Map', () => {
  assert.throws(() => pyCopy(new Map([['a', 1]])), TypeError)
})

test('pyDict puts a new key last and drops a deleted key, as a Python dict does', () => {
  for (const [entries, steps, keys, dumped] of VALUES.dict_ops) {
    const dict = pyDict(entries)
    for (const [op, key, value] of steps) {
      if (op === 'set') dict[key] = value!
      else delete dict[key]
    }
    assert.deepEqual(Object.keys(dict), keys, JSON.stringify(steps))
    assert.equal(pyDumps(dict), dumped)
  }
})

function keysOf(value: PyValue): string[][] {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return [Object.keys(value), ...Object.values(value).flatMap(keysOf)]
  }
  if (Array.isArray(value)) return value.flatMap(keysOf)
  return []
}

interface Tree {
  folders: string[]
  files: string[]
  links: Record<string, string>
}

const TREE_VALUES = PYTHON_VALUES as unknown as {
  tree: Tree
  walk: string[]
  walk_missing: string[]
  resolve: [string, string][]
  resolve_loops: [string, string][]
  format03: [number, string][]
  min: [number[], number][]
}

/** The folder tree of `test/data/python_values.py` in a temp folder of `t`, and its root. */
function makeTree(t: TestContext): string {
  const root = join(realpathSync(tempFolder(t)), 'tree')
  const { folders, files, links } = TREE_VALUES.tree
  for (const folder of folders) mkdirSync(join(root, folder), { recursive: true })
  for (const file of files) writeFileSync(join(root, file), '')
  for (const [name, target] of Object.entries(links)) symlinkSync(target, join(root, name))
  return root
}

test('filesUnder lists the files that os.walk lists, and no symlink to a folder', (t) => {
  const root = makeTree(t)
  assert.deepEqual(filesUnder(root).map((path) => relative(root, path)), TREE_VALUES.walk)
})

test('filesUnder reads a missing folder as empty, as os.walk does', (t) => {
  assert.deepEqual(filesUnder(join(makeTree(t), 'missing')), TREE_VALUES.walk_missing)
})

test('filesUnder does not enter a folder that enter refuses', (t) => {
  const root = makeTree(t)
  const shown = filesUnder(root, (name) => !name.startsWith('.')).map((path) => relative(root, path))
  assert.deepEqual(shown, TREE_VALUES.walk.filter((path) => !path.startsWith('.hidden/')))
})

test('pyResolve resolves each symlink and keeps a missing part, as Path.resolve does', (t) => {
  const root = makeTree(t)
  for (const [path, want] of TREE_VALUES.resolve) assert.equal(relative(root, pyResolve(`${root}/${path}`)), want, path)
})

test('pyResolve throws SymlinkLoopError for a symlink loop, as Path.resolve raises RuntimeError', (t) => {
  const root = makeTree(t)
  for (const [path, message] of TREE_VALUES.resolve_loops) {
    assert.throws(() => pyResolve(`${root}/${path}`), (e) => e instanceof SymlinkLoopError && e.message.replace(`${root}/`, '') === message, path)
  }
})

test('pad3 writes an int with three digits at least, as the format 03d does', () => {
  for (const [n, want] of TREE_VALUES.format03) assert.equal(pad3(n), want, String(n))
})

test('pyMin picks the first item with the least key, as min with a key does', () => {
  for (const [keys, want] of TREE_VALUES.min) {
    const indexes = keys.map((_, i) => i)
    assert.equal(pyMin(indexes, (i) => keys[i]!), want, JSON.stringify(keys))
  }
  assert.throws(() => pyMin([], () => 0), RangeError)
})

const REFEREE_VALUES = JSON.parse(readFileSync(new URL('./data/referee-values.json', import.meta.url), 'utf8')) as {
  len: [string, number][]
  replace: [string, string, string, 1 | -1, string][]
  strip: [string, string][]
  read_text: [string, string][]
}

test('pyLen counts code points, as Python len()', () => {
  for (const [text, want] of REFEREE_VALUES.len) assert.equal(pyLen(text), want, text)
})

test('pyReplace replaces as Python str.replace(old, new, count), with no $ patterns', () => {
  for (const [text, old, replacement, count, want] of REFEREE_VALUES.replace) {
    assert.equal(pyReplace(text, old, replacement, count), want, `${text} ${old} ${count}`)
  }
})

test('pyStrip removes the characters that Python str.strip() removes', () => {
  for (const [text, want] of REFEREE_VALUES.strip) assert.equal(pyStrip(text), want, JSON.stringify(text))
})

test('pyReadText reads a file as Python Path.read_text(), with each \\r\\n and \\r read as \\n', (t) => {
  const folder = tempFolder(t)
  for (const [text, want] of REFEREE_VALUES.read_text) {
    const path = join(folder, 'note.md')
    writeFileSync(path, text)
    assert.equal(pyReadText(path), want, JSON.stringify(text))
  }
})

test('pyStrip drops the characters that Python str.isspace names, and no others', () => {
  for (const [text, want] of VALUES.strip) assert.equal(pyStrip(text), want, JSON.stringify(text))
})

test('pyTupleRepr prints a list as repr of a tuple does', () => {
  for (const [values, want] of VALUES.tuple_repr) assert.equal(pyTupleRepr(values), want, JSON.stringify(values))
})

test('pyInt reads a string as int does, or gives null where int raises ValueError', () => {
  for (const [text, want] of VALUES.int) assert.equal(pyInt(text), want, JSON.stringify(text))
})

test('pyEquals compares JSON values as == does, with a boolean equal to 1 or 0', () => {
  for (const [a, b, want] of VALUES.equal) assert.equal(pyEquals(a, b), want, JSON.stringify([a, b]))
})

test('pyCasefold folds every code point as str.casefold does', () => {
  const folded = RULEBOOK_VALUES.casefold as Record<string, string>
  for (let code = 0; code <= 0x10ffff; code++) {
    if (code >= 0xd800 && code <= 0xdfff) continue
    const char = String.fromCodePoint(code)
    assert.equal(pyCasefold(char), folded[code] ?? char, `U+${code.toString(16)}`)
  }
  assert.equal(pyCasefold('ΣΑΣ Straße'), 'σασ strasse')
})

test('pyReadTextStrict reads a file as read_text with utf-8 does, and throws where Python raises UnicodeDecodeError', (t) => {
  const path = join(tempFolder(t), 'f.md')
  for (const [hex, want] of RULEBOOK_VALUES.read as [string, string | null][]) {
    writeFileSync(path, Buffer.from(hex, 'hex'))
    if (want === null) assert.throws(() => pyReadTextStrict(path), { name: 'UnicodeDecodeError' }, hex)
    else assert.equal(pyReadTextStrict(path), want, hex)
  }
})

test('pySplit and pyCasefold give the text of " ".join(text.split()).casefold()', () => {
  for (const [text, want] of RULEBOOK_VALUES.normal as [string, string][]) {
    assert.equal(pyCasefold(pySplit(text).join(' ')), want, JSON.stringify(text))
  }
})

test('pyPath joins and prints paths as str of a pathlib Path does', () => {
  for (const [base, name, want] of RULEBOOK_VALUES.paths as [string, string, string][]) {
    assert.equal(pyPath(base, name), want, JSON.stringify([base, name]))
  }
})

test("pySigned prints a whole number with its sign, as Python's format +d does", () => {
  assert.deepEqual([3, 0, -2].map(pySigned), ['+3', '+0', '-2'])
})

test("pyFormatG prints a number as Python's format g does", () => {
  for (const [x, want] of VALUES.format_g) assert.equal(pyFormatG(x), want, `${x}`)
})

test('pyOr is Python `value or fallback`', () => {
  for (const [value, want] of VALUES.or) assert.deepEqual(pyOr(value, 'x'), want, JSON.stringify(value))
})

test('pyGet is Python dict.get: a key set to null gives null, a missing or inherited key the fallback', () => {
  for (const [dict, key, want] of VALUES.get) assert.deepEqual(pyGet(loads(JSON.stringify(dict)) as Record<string, PyValue>, key, 'x'), want, JSON.stringify(key))
})

test('pySplitlines splits as Python str.splitlines()', () => {
  for (const [text, want] of VALUES.splitlines) assert.deepEqual(pySplitlines(text), want, JSON.stringify(text))
})

test('pyStrerror and pyOSErrorText print a file error as Python OSError does', () => {
  for (const [code, errno, strerror, path, text] of VALUES.os_error) {
    const error = Object.assign(new Error(`${code}: node text`), { code })
    assert.equal(pyStrerror(error), strerror, `${code} (${errno})`)
    assert.equal(pyOSErrorText(error, path), text, `${code} ${path}`)
  }
})

test('pyIndex reads a negative index from the end and throws IndexError past either end, as a list index does', () => {
  for (const [items, at, want] of VALUES.index) assert.deepEqual(outcome(() => pyIndex(items, at)), want, `${at}`)
})

test('pyIntOf reads a value as Python int() does, with the error that Python raises', () => {
  for (const [value, want] of VALUES.int_of) assert.deepEqual(outcome(() => pyIntOf(value)), want, JSON.stringify(value))
})

test('pyList lists a value as Python list() does, and throws its TypeError for a value that Python cannot iterate', () => {
  for (const [value, want] of VALUES.list_of) assert.deepEqual(outcome(() => pyList(value)), want, JSON.stringify(value))
})

test('checkHashable throws the TypeError of Python hash() for a list or dict', () => {
  for (const [value, want] of VALUES.hashable) {
    assert.deepEqual(outcome(() => (checkHashable(value), null)), want, JSON.stringify(value))
  }
})

test('pyTypeName is the type name that Python gives', () => {
  for (const [value, want] of VALUES.type_name) assert.equal(pyTypeName(value), want, JSON.stringify(value))
})

test('pyItem is Python dict[key], with the KeyError that Python raises', () => {
  for (const [dict, key, want] of VALUES.item) assert.deepEqual(outcome(() => pyItem(dict, key)), want, key)
})

test('pyIntText gives the text of Python str(int(text)), or null where int raises', () => {
  for (const [text, want] of VALUES.int_text) assert.equal(pyIntText(text), want, JSON.stringify(text))
})

test('pyIsDigit is Python str.isdigit() on strings', () => {
  for (const [text, want] of VALUES.is_digit) assert.equal(pyIsDigit(text), want, JSON.stringify(text))
})

test('pyIsDigit is true for every code point where Python str.isdigit() is true', () => {
  for (const code of VALUES.digit_code_points) assert.ok(pyIsDigit(String.fromCodePoint(code)), `U+${code.toString(16)}`)
})

// Digits that Node 24 knows from Unicode 16 and 17 and Python 3.12 does not. The owner accepted them (finding 25 of #165).
const NEWER_DIGITS: [number, number][] = [
  [0x10d40, 0x10d49], [0x116d0, 0x116e3], [0x11bf0, 0x11bf9], [0x11de0, 0x11de9],
  [0x16130, 0x16139], [0x16d70, 0x16d79], [0x1ccf0, 0x1ccf9], [0x1e5f1, 0x1e5fa],
]

test('pyIsDigit is false for every code point where Python str.isdigit() is false', () => {
  const digits = new Set(VALUES.digit_code_points)
  for (const [first, last] of NEWER_DIGITS) for (let code = first; code <= last; code++) digits.add(code)
  for (let code = 0; code <= 0x10ffff; code++) {
    if (code >= 0xd800 && code <= 0xdfff) continue
    assert.equal(pyIsDigit(String.fromCodePoint(code)), digits.has(code), `U+${code.toString(16)}`)
  }
})

test('PY_SPACE_CLASS matches the code points where the Python pattern \\s matches', () => {
  const space = new RegExp(PY_SPACE_CLASS, 'u')
  const spaces = new Set(VALUES.space_code_points)
  for (let code = 0; code <= 0x10ffff; code++) {
    if (code >= 0xd800 && code <= 0xdfff) continue
    assert.equal(space.test(String.fromCodePoint(code)), spaces.has(code), `U+${code.toString(16)}`)
  }
})

test('isJsonInteger tells the token of an integer from the token of a float as json.loads does', () => {
  for (const [token, want] of VALUES.json_integer) assert.equal(isJsonInteger(token), want, token)
})

test('byCodePoint sorts strings as Python sorted() does', () => {
  const shuffled = [...VALUES.by_code_point].reverse()
  assert.deepEqual(shuffled.sort(byCodePoint), VALUES.by_code_point)
})

test('OSError and StopIteration are typed errors that carry the Python class name', () => {
  for (const [error, name] of [[new OSError('x'), 'OSError'], [new StopIteration(''), 'StopIteration']] as const) {
    assert.ok(error instanceof Error)
    assert.equal(error.name, name)
  }
})

test('isFileSystemError is true for a Node file error and false for a bug', () => {
  let missing: unknown
  try {
    readFileSync('/nonexist/x.md')
  } catch (error) {
    missing = error
  }

  assert.deepEqual([isFileSystemError(missing), isFileSystemError(new TypeError('x')), isFileSystemError('ENOENT')], [true, false, false])
})

test('pyDictOf gives what Python dict() gives for a dict, a list of pairs and a bad value', () => {
  assert.deepEqual(pyDictOf({ a: 1 }), { a: 1 })
  assert.deepEqual(pyDictOf([['a', 1], ['b', null]]), { a: 1, b: null })
  assert.deepEqual(pyDictOf([]), {})
  assert.throws(() => pyDictOf('x'), (e) => e instanceof ValueError && e.message === 'dictionary update sequence element #0 has length 1; 2 is required')
  assert.throws(() => pyDictOf([['a', 1, 2]]), (e) => e instanceof ValueError && e.message.endsWith('has length 3; 2 is required'))
  assert.throws(() => pyDictOf([3]), new TypeError('cannot convert dictionary update sequence element #0 to a sequence'))
  assert.throws(() => pyDictOf(5), new TypeError("'int' object is not iterable"))
  assert.throws(() => pyDictOf([[['k'], 1]]), new TypeError("unhashable type: 'list'"))
})

test('pySum adds whole numbers without compensation as Python 3.12 does, and pySumFloats compensates every item', () => {
  // Values of Python 3.12.13's `sum`. The whole numbers 3, 9 and 5 stay exact, and the first float adds with no compensation.
  assert.equal(pySum([3, 9, 5, 0.1, 0.1]), 17.200000000000003)
  assert.equal(pySum([1e16, 1, 1, 0.5]), 1e16)
  assert.equal(pySum([0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1]), 1)
  assert.equal(pySum([]), 0)
  assert.equal(pySumFloats([0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1]), 1)
})

test('isWholeNumber refuses a float that Python reads as a float, from 1e21 up', () => {
  for (const value of [0, -3, 2 ** 53, 9.99e20, -9.99e20]) assert.equal(isWholeNumber(value), true, `${value}`)
  for (const value of [1e21, -1e21, 1e300, 2.5, NaN, Infinity, '3', true, null]) assert.equal(isWholeNumber(value), false, `${value}`)
})
