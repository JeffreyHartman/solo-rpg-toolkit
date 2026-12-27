/** Tests for `loadsWithFloats` of `src/python.ts`. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadsWithFloats, pyDumps, pyReprAt, pyStrAt, type PyDict } from '../src/python.ts'

test('loadsWithFloats keeps the floats with no fraction, as python json.loads and json.dumps do', () => {
  const { value, floats } = loadsWithFloats('{"a": [1, 2.0, 2e1], "b": {"c": -0.0, "d": 1e16, "e": 3}}')
  const dict = value as PyDict

  assert.equal(pyDumps(value, undefined, true, floats), '{"a": [1, 2.0, 20.0], "b": {"c": -0.0, "d": 1e+16, "e": 3}}')
  assert.equal(pyReprAt(dict, 'a', floats), '[1, 2.0, 20.0]')
  assert.equal(pyStrAt(dict.a as number[], 2, floats), '20.0')
  assert.equal(pyStrAt(dict.b as PyDict, 'e', floats), '3')
})
