/** Tests for `loadOverrides` and `applyOverrides` of `src/ose-import/overrides.ts` on JSON floats with no fraction. */
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { applyOverrides, loadOverrides, OverridesError } from '../src/ose-import/overrides.ts'
import { Table } from '../src/ose-import/tables.ts'
import { tempFolder } from './fixtures.ts'

function alpha(): Table {
  const table = new Table(0, 0, 100, ['A', 'B'], [['1', '2']])
  table.heading = 'Alpha'
  return table
}

function overridesFile(t: TestContext, ops: string) {
  const path = join(tempFolder(t), 'overrides.json')
  writeFileSync(path, `{"fake.md": [{"heading": "Alpha", "ops": ${ops}}]}`)
  return loadOverrides(path).for('fake.md')
}

test('a float inside a list or dict cell prints as Python str prints it', (t) => {
  const table = alpha()

  applyOverrides([table], overridesFile(t, '[{"op": "row", "row": 1, "cells": [[1.0, 2], {"a": 2e1}]}]'))

  assert.deepEqual(table.rows, [['[1.0, 2]', "{'a': 20.0}"]])
})

test('a scalar float cell still prints as a float', (t) => {
  const table = alpha()

  applyOverrides([table], overridesFile(t, '[{"op": "cell", "row": 1, "column": 2, "text": 3.0}]'))

  assert.deepEqual(table.rows, [['1', '3.0']])
})

test('an unknown op that is a float is named as Python repr names it', (t) => {
  assert.throws(
    () => applyOverrides([alpha()], overridesFile(t, '[{"op": 1.0}]')),
    (error) => error instanceof OverridesError && error.message === 'override for Alpha: unknown op 1.0',
  )
})

test('a float row is refused with the row printed as a float', (t) => {
  assert.throws(
    () => applyOverrides([alpha()], overridesFile(t, '[{"op": "row", "row": 1.0, "cells": ["x", "y"]}]')),
    (error) => error instanceof OverridesError && error.message === 'override for Alpha: no row 1.0',
  )
})
