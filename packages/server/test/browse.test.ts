/**
 * Tests for `listFolder` of `src/browse.ts`: the folder listing of the Books screen's browse dialog, which sends names
 * only. Ported from `tests/test_harness_browse.py`, with the name order checked against `test/data/books_values.py`.
 */
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { byCasefold, listFolder } from '../src/browse.ts'
import { BookError } from '../src/errors.ts'
import { tempFolder } from './fixtures.ts'

const VALUES = JSON.parse(readFileSync(new URL('data/books-values.json', import.meta.url), 'utf8')) as { sorted: [string[], string[]][] }

const refused = (pattern: RegExp) => (error: Error) => error instanceof BookError && pattern.test(error.message)

test('a listing names folders and pdfs only in name order', async (t) => {
  const tmp = tempFolder(t)
  mkdirSync(join(tmp, 'Zeta'))
  mkdirSync(join(tmp, 'alpha'))
  mkdirSync(join(tmp, '.hidden'))
  writeFileSync(join(tmp, 'Book.PDF'), '%PDF secret text')
  writeFileSync(join(tmp, 'notes.txt'), 'secret')
  writeFileSync(join(tmp, '.cache.pdf'), 'x')

  const listing = await listFolder(tmp, tmp)

  assert.deepEqual(listing, { path: tmp, parent: dirname(tmp), folders: ['alpha', 'Zeta'], pdfs: ['Book.PDF'], truncated: false })
})

test('a listing sends no file content', async (t) => {
  const tmp = tempFolder(t)
  writeFileSync(join(tmp, 'a.pdf'), 'SECRET-CONTENT')

  assert.ok(!JSON.stringify(await listFolder(tmp, tmp)).includes('SECRET-CONTENT'))
})

test('an empty path or a tilde lists home', async (t) => {
  const tmp = tempFolder(t)
  mkdirSync(join(tmp, 'Books'))

  assert.equal((await listFolder('', tmp)).path, tmp)
  assert.equal((await listFolder('~/Books', tmp)).path, join(tmp, 'Books'))
})

test('the root folder has no parent', async (t) => {
  assert.equal((await listFolder('/', tempFolder(t))).parent, null)
})

const NO_FOLDERS: [(tmp: string) => void, string][] = [
  [() => {}, 'missing'],
  [(tmp) => writeFileSync(join(tmp, 'a.pdf'), 'x'), 'a.pdf'],
  [(tmp) => writeFileSync(join(tmp, 'notes.txt'), 'x'), 'notes.txt'],
]

for (const [make, path] of NO_FOLDERS) {
  test(`a path that is no folder is refused [${path}]`, async (t) => {
    const tmp = tempFolder(t)
    make(tmp)

    await assert.rejects(listFolder(join(tmp, path), tmp), new BookError(`No folder at ${join(tmp, path)}.`))
  })
}

test('a relative path is refused', async (t) => {
  await assert.rejects(listFolder('some/folder', tempFolder(t)), refused(/full path/))
})

test('an unreadable folder is refused', { skip: process.geteuid?.() === 0 ? 'root reads every folder' : false }, async (t) => {
  const tmp = tempFolder(t)
  const locked = join(tmp, 'locked')
  mkdirSync(locked)
  chmodSync(locked, 0)
  try {
    await assert.rejects(listFolder(locked, tmp), {
      name: 'BookError', message: `Cannot read ${locked}: EACCES: permission denied, opendir '${locked}'.`,
    })
  } finally {
    chmodSync(locked, 0o755)
  }
})

test('a symlink to a folder lists as a folder and a broken one is left out', async (t) => {
  const tmp = tempFolder(t)
  mkdirSync(join(tmp, 'real'))
  symlinkSync(join(tmp, 'real'), join(tmp, 'link'))
  symlinkSync(join(tmp, 'nowhere.pdf'), join(tmp, 'dead.pdf'))

  const listing = await listFolder(tmp, tmp)

  assert.deepEqual(listing.folders, ['link', 'real'])
  assert.deepEqual(listing.pdfs, [])
})

test('a very large folder is cut at the limit', async (t) => {
  const tmp = tempFolder(t)
  for (let n = 0; n < 12; n++) writeFileSync(join(tmp, `${String(n).padStart(2, '0')}.pdf`), 'x')

  const listing = await listFolder(tmp, tmp, 5)

  assert.equal(listing.pdfs.length, 5)
  assert.equal(listing.truncated, true)
})

test('dot dot in a path is resolved before the listing', async (t) => {
  const tmp = tempFolder(t)
  mkdirSync(join(tmp, 'a'))

  assert.equal((await listFolder(`${tmp}/a/..`, tmp)).path, tmp)
})

test('byCasefold sorts names as sorted with the casefold key does', () => {
  for (const [names, want] of VALUES.sorted) assert.deepEqual(byCasefold(names), want)
})

test('a symlink to a pdf lists as a pdf and a path with a nul byte is no folder', async (t) => {
  const tmp = tempFolder(t)
  writeFileSync(join(tmp, 'real.pdf'), 'x')
  symlinkSync(join(tmp, 'real.pdf'), join(tmp, 'link.pdf'))

  assert.deepEqual((await listFolder(tmp, tmp)).pdfs, ['link.pdf', 'real.pdf'])
  await assert.rejects(listFolder(`${tmp}/a\0b`, tmp), new BookError(`No folder at ${tmp}/a\0b.`))
})
