/**
 * Tests for `recordPaths` and `recordPage` of `src/records.ts`. Ported from `tests/test_harness_records.py`, with the
 * front matter and comment cuts checked against the values that the Python harness computed (`test/data/rulebook-values.json`).
 * `server-records.test.ts` tests the index, the record pages and the search through the server.
 */
import assert from 'node:assert/strict'
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { PageNotFoundError } from '../src/errors.ts'
import { recordPage, recordPaths } from '../src/records.ts'
import { RULEBOOK_VALUES, tempFolder } from './fixtures.ts'

test('recordPaths reads a .. after a symlink in the vault path as Path.resolve does', (t) => {
  const temp = realpathSync(tempFolder(t))
  mkdirSync(join(temp, 'deep', 'inner'), { recursive: true })
  mkdirSync(join(temp, 'deep', 'camp', 'vault'), { recursive: true })
  writeFileSync(join(temp, 'deep', 'camp', 'vault', 'Five.md'), '# Five\n')
  symlinkSync(join(temp, 'deep', 'inner'), join(temp, 'sl'))

  assert.deepEqual(recordPaths(`${temp}/sl/../camp/vault`, `${temp}/deep/camp/referee`), ['Five'])
})

for (const target of ['Nobody', 'NPCs/Nobody', 'Plot']) {
  test(`a missing record or one in the referee folder is not found [${target}]`, (t) => {
    const temp = tempFolder(t)
    const vault = join(temp, 'vault')
    const referee = join(temp, 'referee')
    mkdirSync(join(vault, 'NPCs'), { recursive: true })
    mkdirSync(referee)
    writeFileSync(join(referee, 'Plot.md'), 'The secret.')
    symlinkSync(join(referee, 'Plot.md'), join(vault, 'Plot.md'))

    assert.throws(() => recordPage(vault, referee, target), new PageNotFoundError(`no record '${target}'`))
  })
}

test('a record page cuts the front matter once and every comment, as the Python patterns do', (t) => {
  const temp = tempFolder(t)
  const vault = join(temp, 'vault')
  mkdirSync(vault)
  for (const [text, want] of RULEBOOK_VALUES.clean as [string, string][]) {
    writeFileSync(join(vault, 'Note.md'), text)
    assert.deepEqual(recordPage(vault, join(temp, 'referee'), 'Note'), { source: 'record', key: 'Note', name: 'Note', path: 'Note', text: want })
  }
})

test('a record that links to a file named with a final dot keeps the dot in its path, as with_suffix does', (t) => {
  const temp = tempFolder(t)
  const vault = join(temp, 'vault')
  mkdirSync(vault)
  writeFileSync(join(vault, 'Dot.'), '# Dot\n')
  symlinkSync(join(vault, 'Dot.'), join(vault, 'Dot.md'))
  const referee = join(temp, 'referee')

  assert.deepEqual(recordPaths(vault, referee), ['Dot.'])
  assert.throws(() => recordPage(vault, referee, 'Dot'), new PageNotFoundError("no record 'Dot'"))
})
