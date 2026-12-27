/** Tests for `loadOverrides` and `applyOverrides` of `src/ose-import/overrides.ts`. */
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { applyOverrides, loadOverrides } from '../src/ose-import/overrides.ts'
import { Table } from '../src/ose-import/tables.ts'
import { tempFolder } from './fixtures.ts'

function alpha(): Table {
  const table = new Table(0, 0, 100, ['A', 'B'], [['1', '2']])
  table.heading = 'Alpha'
  return table
}

/** Applies the overrides file with the content `text` to `table`, a table of the booklet `fake.md`. */
function correct(t: TestContext, table: Table, text: string): string[] {
  const path = join(tempFolder(t), 'overrides.json')
  writeFileSync(path, text)
  return applyOverrides([table], 'fake.md', loadOverrides(path))
}

test('a cell of an override can be a number', (t) => {
  const table = alpha()

  const unmatched = correct(t, table, '{"fake.md": [{"heading": "Alpha", "ops": [{"op": "row", "row": 1, "cells": [3, 0.5]}]}]}')

  assert.deepEqual(unmatched, [])
  assert.deepEqual(table.rows, [['3', '0.5']])
})

const MALFORMED: [string, string][] = [
  ['{"fake.md": [5]}', 'overrides for fake.md: 5 is not an object'],
  ['{"fake.md": [{"heading": "Alpha", "ops": 5}]}', 'override for Alpha: ops must be a list'],
  ['{"fake.md": [{"heading": "Alpha", "ops": ["row"]}]}', 'override for Alpha: op "row" is not an object'],
  ['{"fake.md": [{"heading": "Alpha", "ops": [{"op": "replace", "header": ["A"], "rows": 5}]}]}', 'override for Alpha: rows must be a list'],
  ['{"fake.md": [{"heading": "Alpha", "ops": [{"op": "frob"}]}]}', 'override for Alpha: unknown op "frob"'],
  ['{"fake.md": [{"heading": "Alpha", "ops": [{"op": "row", "row": 1.5, "cells": ["x", "y"]}]}]}', 'override for Alpha: no row 1.5'],
  ['{"fake.md": [{"heading": "Alpha", "ops": [{"op": "cell", "row": 1, "column": 3, "text": "x"}]}]}', 'override for Alpha: no column 3'],
]

for (const [text, message] of MALFORMED) {
  test(`a malformed override is an overrides error [${text}]`, (t) => {
    assert.throws(() => correct(t, alpha(), text), { name: 'OverridesError', message })
  })
}

test('an overrides file that is not UTF-8 is an overrides error', (t) => {
  const path = join(tempFolder(t), 'overrides.json')
  writeFileSync(path, Buffer.from([0x7b, 0xff, 0x7d]))

  assert.throws(() => loadOverrides(path), { name: 'OverridesError', message: `cannot read ${path}: it is not UTF-8 text` })
})
