/** Tests for `pyJsonErrorText` of `src/python.ts` against the messages that `test/data/json_errors.py` computed. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { loads, loadsWithFloats, pyDumps, pyJsonErrorText, pyReprAt, pyStrAt, type PyDict } from '../src/python.ts'

const CASES = JSON.parse(readFileSync(new URL('./data/json-errors.json', import.meta.url), 'utf8')) as [string, string | null][]

test('pyJsonErrorText gives the message of python json.loads', () => {
  for (const [text, want] of CASES) assert.equal(pyJsonErrorText(text), want, JSON.stringify(text))
})

test('loads reads NaN and Infinity as python json.loads does', () => {
  assert.deepEqual(loads('[NaN, Infinity, -Infinity, -1]'), [NaN, Infinity, -Infinity, -1])
})

test('loadsWithFloats keeps the floats with no fraction, as python json.loads and json.dumps do', () => {
  const { value, floats } = loadsWithFloats('{"a": [1, 2.0, 2e1], "b": {"c": -0.0, "d": 1e16, "e": 3}}')
  const dict = value as PyDict

  assert.equal(pyDumps(value, undefined, true, floats), '{"a": [1, 2.0, 20.0], "b": {"c": -0.0, "d": 1e+16, "e": 3}}')
  assert.equal(pyReprAt(dict, 'a', floats), '[1, 2.0, 20.0]')
  assert.equal(pyStrAt(dict.a as number[], 2, floats), '20.0')
  assert.equal(pyStrAt(dict.b as PyDict, 'e', floats), '3')
})
