/** Tests for the helpers of `src/python.ts` against the values that `test/data/python_values.py` computed. */
import assert from 'node:assert/strict'
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test, type TestContext } from 'node:test'
import {
  filesUnder, loads, loadsOrdered, pad3, pyCopy, pyDict, pyDumps, pyMin, pyRepr, pyResolve, pyRound, pyStr, pySum, truthy, type PyValue,
} from '../src/python.ts'
import { PYTHON_VALUES, tempFolder } from './fixtures.ts'

interface PythonValues {
  truthy: [PyValue, boolean][]
  round: [number, number, number][]
  str: [PyValue, string][]
  repr: [PyValue, string][]
  sum: [number[], number][]
  dumps: [PyValue, string, string][]
  ordered: [string, string, string[][]][]
}

const VALUES = PYTHON_VALUES as unknown as PythonValues

test('truthy is Python bool(): an empty list, dict and string are no value', () => {
  for (const [value, want] of VALUES.truthy) assert.equal(truthy(value), want, JSON.stringify(value))
})

test('truthy of an empty Map is false, as for an empty dict', () => {
  assert.equal(truthy(new Map()), false)
  assert.equal(truthy(new Map([['a', 1]])), true)
})

test('pyRound rounds half to even on the binary value, as Python round(x, n)', () => {
  for (const [x, n, want] of VALUES.round) assert.equal(pyRound(x, n), want, `round(${x}, ${n})`)
})

test('pySum adds floats with compensation, as Python 3.12 sum() does', () => {
  for (const [values, want] of VALUES.sum) assert.equal(pySum(values), want, JSON.stringify(values))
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

test('loadsOrdered keeps the key order of the JSON text, also for integer-like keys, as json.loads does', () => {
  for (const [text, dumped, keys] of VALUES.ordered) {
    const value = loadsOrdered(text)
    assert.equal(pyDumps(value), dumped, text)
    assert.deepEqual(keysOf(value), keys, text)
  }
})

test('loadsOrdered refuses text that is not JSON', () => {
  for (const text of ['', '{', '{"a" 1}', '[1,]', 'nul', '"a', '1 2']) assert.throws(() => loadsOrdered(text), SyntaxError, text)
})

test('loads gives objects that keep the key order of the JSON text, as json.loads does', () => {
  for (const [text, dumped, keys] of VALUES.ordered) {
    const value = loads(text)
    assert.equal(pyDumps(value), dumped, text)
    assert.deepEqual(keysOf(value), keys, text)
  }
})

test('JSON.stringify writes a dict of loads in the order of its keys', () => {
  assert.equal(JSON.stringify(loads('{"10": 1, "9": 2, "a": 3}')), '{"10":1,"9":2,"a":3}')
})

test('pyCopy keeps the key order of a dict, where structuredClone does not', () => {
  const dict = loads('{"10": {"2": 2, "1": 1}, "9": [{"b": 1, "0": 0}]}')
  assert.equal(pyDumps(pyCopy(dict)), '{"10": {"2": 2, "1": 1}, "9": [{"b": 1, "0": 0}]}')
})

test('pyDict puts a new key last and drops a deleted key, as a Python dict does', () => {
  const dict = pyDict([['10', 1], ['9', 2]])
  dict['1'] = 3
  delete dict['10']
  dict['10'] = 4
  assert.deepEqual(Object.keys(dict), ['9', '1', '10'])
})

function keysOf(value: PyValue): string[][] {
  if (value instanceof Map) return [[...value.keys()], ...[...value.values()].flatMap(keysOf)]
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
  for (const [path, want] of TREE_VALUES.resolve) assert.equal(relative(root, pyResolve(join(root, path))), want, path)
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
