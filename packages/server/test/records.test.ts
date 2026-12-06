/**
 * Tests for `recordPaths` with vault paths that hold symlinks. The pytest tests of `records.py` open a record or
 * search, so they come with #159. `server-records.test.ts` tests the index through the snapshot.
 */
import assert from 'node:assert/strict'
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { recordPaths } from '../src/records.ts'
import { tempFolder } from './fixtures.ts'

test('recordPaths reads a .. after a symlink in the vault path as Path.resolve does', (t) => {
  const temp = realpathSync(tempFolder(t))
  mkdirSync(join(temp, 'deep', 'inner'), { recursive: true })
  mkdirSync(join(temp, 'deep', 'camp', 'vault'), { recursive: true })
  writeFileSync(join(temp, 'deep', 'camp', 'vault', 'Five.md'), '# Five\n')
  symlinkSync(join(temp, 'deep', 'inner'), join(temp, 'sl'))

  assert.deepEqual(recordPaths(`${temp}/sl/../camp/vault`, `${temp}/deep/camp/referee`), ['Five'])
})
