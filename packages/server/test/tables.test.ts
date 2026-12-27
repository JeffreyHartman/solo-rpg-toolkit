/** Tests for `tables`: table files, validation and flat or ranged rolls. Ported from `tests/test_tables.py`. */
import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { UnicodeDecodeError } from '../src/python.ts'
import { ScriptedDice } from '../src/rng.ts'
import { DICE_FACES, TableDataError, TableNotFoundError, loadTable, rollTable, tableResult } from '../src/tables.ts'
import { tempFolder, writeTable } from './fixtures.ts'

const DEFAULT_DATA_DIR = fileURLToPath(new URL('../../../data', import.meta.url))

function dataDir(t: TestContext): string {
  const root = join(tempFolder(t), 'data')
  mkdirSync(join(root, 'tables'), { recursive: true })
  return root
}

test('load flat table', (t) => {
  const data = dataDir(t)
  writeTable(data, 'sample', {
    name: 'sample', display_name: 'Sample', dice: 'd4', source: 'test', entries: ['a', 'b', 'c', 'd'],
  })
  const table = loadTable('sample', data)
  assert.equal(table.name, 'sample')
  assert.deepEqual(table.entries, ['a', 'b', 'c', 'd'])
  assert.equal(table.dice, 'd4')
})

test('tableResult reads the row of a total as a roll of that total does, on any dice', (t) => {
  const data = dataDir(t)
  writeTable(data, 'flat', { name: 'flat', dice: 'd4', entries: ['a', 'b', 'c', 'd'] })
  writeTable(data, 'banded', {
    name: 'banded', dice: '2d6', ranges: [{ min: 2, max: 6, result: 'low' }, { min: 7, max: 12, result: 'high' }],
  })

  assert.deepEqual([0, 2, 9].map((total) => tableResult('flat', data, total)), ['a', 'b', 'd'])
  assert.deepEqual([4, 7, 13].map((total) => tableResult('banded', data, total)), ['low', 'high', 'high'])
})

test('a table name that is a list is a missing table, and the error shows the list', (t) => {
  const data = dataDir(t)
  writeTable(data, 'sample', { name: 'sample', dice: 'd4', source: 'test', entries: ['a', 'b', 'c', 'd'] })
  assert.throws(
    () => loadTable(['sample'] as unknown as string, data),
    (e) => e instanceof TableNotFoundError && e.message.startsWith("Table not found: ['sample'] (looked in "),
  )
})

test('roll table names the rule key that the table cites', (t) => {
  const data = dataDir(t)
  writeTable(data, 'ruled', { name: 'ruled', dice: 'd2', rule: 'test.toss', entries: ['a', 'b'] })
  writeTable(data, 'unruled', { name: 'unruled', dice: 'd2', entries: ['a', 'b'] })
  assert.equal(rollTable('ruled', data, new ScriptedDice([1])).rule, 'test.toss')
  assert.ok(!('rule' in rollTable('unruled', data, new ScriptedDice([1]))))
})

test('load table non string rule raises', (t) => {
  const data = dataDir(t)
  writeTable(data, 'badrule', { name: 'badrule', dice: 'd2', rule: 7, entries: ['a', 'b'] })
  assert.throws(() => loadTable('badrule', data), { name: 'TableDataError', message: /'rule' must be a string/ })
})

test('load table with description', (t) => {
  const data = dataDir(t)
  writeTable(data, 'described', {
    name: 'described', dice: 'd4', description: 'A handy one-line summary.', entries: ['a', 'b', 'c', 'd'],
  })
  assert.equal(loadTable('described', data).description, 'A handy one-line summary.')
})

test('load table without description', (t) => {
  const data = dataDir(t)
  writeTable(data, 'undescribed', { name: 'undescribed', dice: 'd4', entries: ['a', 'b', 'c', 'd'] })
  const table = loadTable('undescribed', data)
  assert.ok(!('description' in table) || table.description === null)
})

test('load table non string description raises', (t) => {
  const data = dataDir(t)
  writeTable(data, 'baddesc', { name: 'baddesc', dice: 'd4', description: 42, entries: ['a', 'b', 'c', 'd'] })
  assert.throws(() => loadTable('baddesc', data), TableDataError)
})

test('load nested table', (t) => {
  const data = dataDir(t)
  writeTable(data, 'nested/child', { name: 'child', dice: 'd4', entries: ['w', 'x', 'y', 'z'] })
  assert.equal(loadTable('nested/child', data).name, 'child')
})

test('flat table entry count mismatch raises', (t) => {
  const data = dataDir(t)
  writeTable(data, 'bad', { name: 'bad', dice: 'd6', entries: ['only', 'three', 'entries'] })
  assert.throws(() => loadTable('bad', data), TableDataError)
})

test('ranged table loads and validates coverage', (t) => {
  const data = dataDir(t)
  writeTable(data, 'ranged', {
    name: 'ranged', dice: 'd10', ranges: [
      { min: 1, max: 3, result: 'low' }, { min: 4, max: 7, result: 'mid' }, { min: 8, max: 10, result: 'high' },
    ],
  })
  assert.equal(loadTable('ranged', data).ranges?.length, 3)
})

test('ranged table gap raises', (t) => {
  const data = dataDir(t)
  writeTable(data, 'gap', {
    name: 'gap', dice: 'd10', ranges: [{ min: 1, max: 3, result: 'low' }, { min: 5, max: 10, result: 'high' }],
  })
  assert.throws(() => loadTable('gap', data), { name: 'TableDataError', message: /ranges do not cover \[4\]/ })
})

test('ranged table overlap raises', (t) => {
  const data = dataDir(t)
  writeTable(data, 'overlap', {
    name: 'overlap', dice: 'd10', ranges: [{ min: 1, max: 5, result: 'low' }, { min: 5, max: 10, result: 'high' }],
  })
  assert.throws(() => loadTable('overlap', data), TableDataError)
})

test('table with both entries and ranges raises', (t) => {
  const data = dataDir(t)
  writeTable(data, 'both', {
    name: 'both', dice: 'd4', entries: ['a', 'b', 'c', 'd'], ranges: [{ min: 1, max: 4, result: 'x' }],
  })
  assert.throws(() => loadTable('both', data), TableDataError)
})

test('loadTable refuses a name that is absolute or has a .. segment, though the file exists', (t) => {
  const data = dataDir(t)
  const table = { name: 'outside', dice: 'd2', entries: ['a', 'b'] }
  writeFileSync(join(data, 'outside.json'), JSON.stringify(table))
  mkdirSync(join(data, 'tables', 'sub'))
  for (const name of ['../outside', 'sub/../../outside', join(data, 'outside')]) {
    assert.throws(
      () => loadTable(name, data),
      (e) => e instanceof TableNotFoundError && e.message.startsWith(`Table not found: ${name} (looked in `),
      name,
    )
  }
})

test('unknown table raises', (t) => {
  assert.throws(() => loadTable('missing', dataDir(t)), TableNotFoundError)
})

test('roll table flat returns index and result', (t) => {
  const data = dataDir(t)
  writeTable(data, 'sample', { name: 'sample', dice: 'd4', entries: ['a', 'b', 'c', 'd'] })
  const result = rollTable('sample', data, new ScriptedDice([3]))
  assert.equal(result.table, 'sample')
  assert.equal(result.dice, 'd4')
  assert.equal(result.roll, 3)
  assert.equal(result.result, 'c')
  assert.deepEqual(Object.keys(result), ['table', 'display_name', 'dice', 'rolls', 'natural', 'modifier', 'roll', 'result'])
})

test('roll table flat edge positions', (t) => {
  const data = dataDir(t)
  writeTable(data, 'sample', { name: 'sample', dice: 'd4', entries: ['a', 'b', 'c', 'd'] })
  assert.equal(rollTable('sample', data, new ScriptedDice([1])).result, 'a')
  assert.equal(rollTable('sample', data, new ScriptedDice([4])).result, 'd')
})

test('a flat table reads a total below 1 as its first entry', (t) => {
  const data = dataDir(t)
  writeTable(data, 'minus3', { name: 'x', dice: '1d6-3', entries: ['a', 'b', 'c'] })

  const rolled = rollTable('minus3', data, new ScriptedDice([1]))

  assert.deepEqual([rolled.roll, rolled.result], [-2, 'a'])
  assert.equal(rollTable('minus3', data, new ScriptedDice([3])).result, 'a')
})

test('dice faces is complete', () => {
  assert.deepEqual(new Set(Object.keys(DICE_FACES)), new Set(['d4', 'd6', 'd8', 'd10', 'd12', 'd20', 'd100']))
  for (const [key, faces] of Object.entries(DICE_FACES)) assert.equal(Number(key.slice(1)), faces)
})

test('ranged table missing result raises', (t) => {
  const data = dataDir(t)
  writeTable(data, 'noResult', { name: 'noResult', dice: 'd4', ranges: [{ min: 1, max: 4 }] })
  assert.throws(() => loadTable('noResult', data), TableDataError)
})

test('non dict json raises', (t) => {
  const data = dataDir(t)
  writeFileSync(join(data, 'tables', 'array.json'), '[1, 2, 3]')
  assert.throws(() => loadTable('array', data), TableDataError)
})

test('a value of the wrong type is an error that says what it must be', (t) => {
  const data = dataDir(t)
  for (const [text, message] of [
    ['7', 'expected a JSON object'],
    ['{"name": "wrong", "dice": 1, "entries": []}', "'dice' must be a string"],
    ['{"name": "wrong", "dice": "d2", "entries": 1}', "'entries' must be a list of 2 results"],
    ['{"name": "wrong", "dice": "d2", "ranges": [null]}', "the 'min' and 'max' of a range must be whole numbers"],
    ['{"name": "wrong", "dice": "d2", "ranges": [{"min": 1, "max": 1.5, "result": "x"}]}', "the 'min' and 'max' of a range must be whole numbers"],
    ['{"name": "wrong", "dice": "d2", "ranges": [{"min": true, "max": 2, "result": "x"}]}', "the 'min' and 'max' of a range must be whole numbers"],
  ] as const) {
    const path = join(data, 'tables', 'wrong.json')
    writeFileSync(path, text)
    assert.throws(() => loadTable('wrong', data), { name: 'TableDataError', message: `${path}: ${message}` })
  }
})

test('table missing name raises', (t) => {
  const data = dataDir(t)
  writeTable(data, 'noName', { dice: 'd4', entries: ['a', 'b', 'c', 'd'] })
  assert.throws(() => loadTable('noName', data), TableDataError)
})

test('roll table ranged returns correct result', (t) => {
  const data = dataDir(t)
  writeTable(data, 'ranged', {
    name: 'ranged', dice: 'd10', ranges: [
      { min: 1, max: 3, result: 'low' }, { min: 4, max: 7, result: 'mid' }, { min: 8, max: 10, result: 'high' },
    ],
  })
  const result = rollTable('ranged', data, new ScriptedDice([5]))
  assert.equal(result.roll, 5)
  assert.equal(result.result, 'mid')
  assert.equal(rollTable('ranged', data, new ScriptedDice([1])).result, 'low')
  assert.equal(rollTable('ranged', data, new ScriptedDice([10])).result, 'high')
})

function shippedTables(): string[] {
  const root = join(DEFAULT_DATA_DIR, 'tables')
  const walk = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) return walk(path)
    return path.endsWith('.json') ? relative(root, path).replaceAll('\\', '/').slice(0, -5) : []
  })
  return walk(root).sort()
}

test('all shipped tables load from real data', () => {
  const names = shippedTables()
  assert.ok(names.length >= 49, `expected at least 49 shipped tables, found ${names.length}`)
  for (const name of names) {
    const table = loadTable(name, DEFAULT_DATA_DIR)
    assert.ok('entries' in table || 'ranges' in table, name)
  }
})

test('all shipped tables have description', () => {
  const missing = shippedTables().filter((name) => {
    const description = loadTable(name, DEFAULT_DATA_DIR).description
    return typeof description !== 'string' || !description.trim()
  })
  assert.deepEqual(missing, [], `tables missing description: ${JSON.stringify(missing)}`)
})

test('a table file that is not UTF-8 raises UnicodeDecodeError', (t) => {
  const data = dataDir(t)
  writeFileSync(join(data, 'tables', 'latin.json'), Buffer.from('{"name": "caf\xe9"}', 'latin1'))

  assert.throws(() => loadTable('latin', data), UnicodeDecodeError)
})

test('a table file with a BOM raises TableDataError as json.loads does', (t) => {
  const data = dataDir(t)
  writeFileSync(join(data, 'tables', 'bom.json'), '\ufeff{"name": "bom", "dice": "d2", "entries": ["a", "b"]}')

  assert.throws(() => loadTable('bom', data), TableDataError)
})
