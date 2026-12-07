/** Tests for `pyJsonErrorText` of `src/python.ts` against the messages that `test/data/json_errors.py` computed. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { loads, pyJsonErrorText } from '../src/python.ts'

const CASES = JSON.parse(readFileSync(new URL('./data/json-errors.json', import.meta.url), 'utf8')) as [string, string | null][]

test('pyJsonErrorText gives the message of python json.loads', () => {
  for (const [text, want] of CASES) assert.equal(pyJsonErrorText(text), want, JSON.stringify(text))
})

test('loads reads NaN and Infinity as python json.loads does', () => {
  assert.deepEqual(loads('[NaN, Infinity, -Infinity, -1]'), [NaN, Infinity, -Infinity, -1])
})
