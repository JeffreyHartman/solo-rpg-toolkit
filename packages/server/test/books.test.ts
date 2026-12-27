/**
 * Tests for `BookShelf` of `src/books.ts`: the pick of each importer, its check, its import and its row on the Books
 * screen.
 *
 * The importer is the hidden `FakeImporter`, and every PDF is a small file that the test writes.
 */
import type { BookRow } from '@solo-rpg/shared/protocol'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, rmdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { BookShelf, isPdfName, parentOf } from '../src/books.ts'
import { BookError } from '../src/errors.ts'
import { FakeImporter } from '../src/plugins/fake.ts'
import { pyNormpath, type PyValue } from '../src/python.ts'
import { tempFolder, refused, fakePdf } from './fixtures.ts'

const VALUES = JSON.parse(readFileSync(new URL('data/books-values.json', import.meta.url), 'utf8')) as Record<string, [string, PyValue][]>

const none = () => {}

function shelf(temp: string, showHidden = true): BookShelf {
  return new BookShelf(new Map([['fake', new FakeImporter(join(temp, 'rules'))]]), join(temp, 'config', 'harness.json'), showHidden)
}

async function row(books: BookShelf): Promise<BookRow> {
  return (await books.rows()).find((r) => r.id === 'fake')!
}

function temp(t: TestContext): string {
  return tempFolder(t)
}

test('a pick survives a new shelf on the same config', async (t) => {
  const tmp = temp(t)
  const folder = join(tmp, 'pdfs')
  mkdirSync(folder)
  await shelf(tmp).choose('fake', [folder])

  assert.deepEqual((await row(shelf(tmp))).pick, [folder])
})

test('a hidden importer has no row unless the shelf shows hidden ones', async (t) => {
  const tmp = temp(t)
  assert.deepEqual(await shelf(tmp, false).rows(), [])
  assert.equal((await row(shelf(tmp))).title, 'Fake Rules')
})

test('a check lists found refused skipped and unrecognised pdfs and imports nothing', async (t) => {
  const tmp = temp(t)
  const folder = join(tmp, 'pdfs')
  const one = fakePdf(join(folder, 'book one.pdf'), 'fake.md')
  const other = fakePdf(join(folder, 'deeper', 'notes.pdf'))
  fakePdf(join(folder, 'tome.pdf'), 'refused')
  fakePdf(join(folder, 'sequel.pdf'), 'skipped')
  writeFileSync(join(folder, 'readme.txt'), 'not a pdf')
  const books = shelf(tmp)
  await books.choose('fake', [folder])

  await books.check('fake', none)

  const check = (await row(books)).check!
  assert.deepEqual(check.found, [{ book: 'Fake Rules', pdf: one }])
  assert.deepEqual(check.unrecognised, [other])
  assert.deepEqual(check.refused, ['tome.pdf: a fake book that this importer refuses'])
  assert.deepEqual(check.skipped, ['sequel.pdf: Fake Sequel: not supported yet: no test copy'])
  assert.deepEqual((await row(books)).status, { have: 0, total: 2, date: null, books: [] })
})

test('a check reports progress over every pdf of the pick', async (t) => {
  const tmp = temp(t)
  const folder = join(tmp, 'pdfs')
  for (let n = 0; n < 3; n++) fakePdf(join(folder, `${n}.pdf`))
  const books = shelf(tmp)
  await books.choose('fake', [folder])
  const seen: [number, number][] = []

  await books.check('fake', (done, total) => seen.push([done, total]))

  assert.deepEqual(seen, [[0, 3], [1, 3], [2, 3], [3, 3]])
})

test('a pick of single pdfs checks only those', async (t) => {
  const tmp = temp(t)
  const one = fakePdf(join(tmp, 'pdfs', 'a.pdf'), 'fake.md')
  fakePdf(join(tmp, 'pdfs', 'b.pdf'), 'fake-extra.md')
  const books = shelf(tmp)
  await books.choose('fake', [one])

  assert.deepEqual((await books.check('fake', none)).found.map((f) => f.pdf), [one])
})

test('import writes the found books and the row shows the status and the saved report', async (t) => {
  const tmp = temp(t)
  const folder = join(tmp, 'pdfs')
  fakePdf(join(folder, 'a.pdf'), 'fake.md')
  const books = shelf(tmp)
  await books.choose('fake', [folder])
  await books.check('fake', none)

  await books.runImport('fake', none)

  assert.ok(statSync(join(tmp, 'rules', 'fake', 'fake.md')).isFile())
  const afterRestart = await row(shelf(tmp))
  assert.ok(afterRestart.status.have === 1 && afterRestart.status.date)
  const report = afterRestart.report!
  assert.equal(report.ok, true)
  assert.deepEqual(report.lines, [`Fake Rules: written to ${join(tmp, 'rules', 'fake', 'fake.md')}`])
})

test('a missing pick shows on the row and its check says so', async (t) => {
  const tmp = temp(t)
  const gone = join(tmp, 'drive', 'OSE')
  mkdirSync(gone, { recursive: true })
  const books = shelf(tmp)
  await books.choose('fake', [gone])
  rmdirSync(gone)

  assert.deepEqual((await row(books)).missing, [gone])
  await assert.rejects(books.check('fake', none), refused(BookError, /is not there/))
})

const JUNK_BOOKS: PyValue[] = [
  'junk', 5, [], null, { fake: null }, { fake: 'junk' }, { fake: [] },
  ...[false, 0, 5, '/tmp', {}, [], [5], ['/tmp', null]].map((pick) => ({ fake: { pick } })),
  { fake: { report: 5 } }, { fake: { report: { date: 5, lines: 'x', ok: true } } },
]

for (const junk of JUNK_BOOKS) {
  test(`junk in the saved books counts as not saved, and a new pick replaces it [${JSON.stringify(junk)}]`, async (t) => {
    const tmp = temp(t)
    mkdirSync(join(tmp, 'config'))
    writeFileSync(join(tmp, 'config', 'harness.json'), JSON.stringify({ books: junk, campaigns: '/campaigns' }))
    const books = shelf(tmp)

    const before = await row(books)
    assert.deepEqual([before.pick, before.missing, before.report], [null, [], null])
    await assert.rejects(books.check('fake', none), new BookError('Choose a folder or PDFs first.'))
    await books.choose('fake', [tmp])

    assert.deepEqual((await row(shelf(tmp))).pick, [tmp])
  })
}

test('the browse dialog starts at home when the saved folder is no text', async (t) => {
  const tmp = temp(t)
  mkdirSync(join(tmp, 'config'))
  writeFileSync(join(tmp, 'config', 'harness.json'), '{"browse": ["/tmp"]}')

  assert.equal(await shelf(tmp).browseStart(join(tmp, 'home')), join(tmp, 'home'))
})

test('import of a pick with no book is refused', async (t) => {
  const tmp = temp(t)
  fakePdf(join(tmp, 'pdfs', 'a.pdf'))
  const books = shelf(tmp)
  await books.choose('fake', [join(tmp, 'pdfs')])

  await assert.rejects(books.runImport('fake', none), refused(BookError, /none of these books/))
})

for (const paths of [[], ['relative/folder'], [3]] as PyValue[][]) {
  test(`a pick must be full paths [${JSON.stringify(paths)}]`, async (t) => {
    await assert.rejects(shelf(temp(t)).choose('fake', paths), BookError)
  })
}

test('a hidden importer cannot be used when hidden ones are not shown', async (t) => {
  const tmp = temp(t)
  await assert.rejects(shelf(tmp, false).choose('fake', [tmp]), new BookError("no importer 'fake'"))
})

test('the browse dialog starts in the folder of the last pick', async (t) => {
  const tmp = temp(t)
  const pdf = fakePdf(join(tmp, 'pdfs', 'a.pdf'))
  assert.equal(await shelf(tmp).browseStart(join(tmp, 'home')), join(tmp, 'home'))

  await shelf(tmp).choose('fake', [pdf])

  assert.equal(await shelf(tmp).browseStart(join(tmp, 'home')), join(tmp, 'pdfs'))
})

test('the browse dialog starts at home when the last pick is gone', async (t) => {
  const tmp = temp(t)
  const folder = join(tmp, 'pdfs')
  mkdirSync(folder)
  await shelf(tmp).choose('fake', [folder])
  rmdirSync(folder)

  assert.equal(await shelf(tmp).browseStart(join(tmp, 'home')), join(tmp, 'home'))
})

const MAKERS: [string, (tmp: string) => string][] = [
  ['missing', (tmp) => join(tmp, 'missing')],
  ['notes.txt', (tmp) => {
    writeFileSync(join(tmp, 'notes.txt'), 'x')
    return join(tmp, 'notes.txt')
  }],
]

for (const [name, make] of MAKERS) {
  test(`a pick must be folders or pdfs that exist [${name}]`, async (t) => {
    const tmp = temp(t)
    await assert.rejects(shelf(tmp).choose('fake', [make(tmp)]), refused(BookError, /folders or PDFs/))
    assert.equal((await row(shelf(tmp))).pick, null)
  })
}

test('the saved report carries the date of the import', async (t) => {
  const tmp = temp(t)
  const folder = join(tmp, 'pdfs')
  fakePdf(join(folder, 'a.pdf'), 'fake.md')
  const books = new BookShelf(
    new Map([['fake', new FakeImporter(join(tmp, 'rules'))]]), join(tmp, 'config', 'harness.json'), true,
    () => new Date(2026, 0, 2),
  )
  await books.choose('fake', [folder])

  await books.runImport('fake', none)

  assert.equal((await row(books)).report!.date, '2026-01-02')
})

test('a symlink loop in a picked folder does not hang the check', async (t) => {
  const tmp = temp(t)
  const folder = join(tmp, 'pdfs')
  fakePdf(join(folder, 'a.pdf'), 'fake.md')
  symlinkSync(folder, join(folder, 'loop'))
  const books = shelf(tmp)
  await books.choose('fake', [folder])

  assert.equal((await books.check('fake', none)).found.length, 1)
})

test('isPdfName takes no hidden file, parentOf a bare name is the current folder, and pyNormpath resolves each . and .. part', () => {
  for (const [name, want] of VALUES.pdf_names!) assert.equal(isPdfName(name), want, name)
  for (const [path, want] of VALUES.parents!) assert.equal(parentOf(path), want, path)
  for (const [path, want] of VALUES.normpath!) assert.equal(pyNormpath(path), want, path)
})

test('a pick walks files before subfolders, each by code point, and skips hidden folders and folder links', async (t) => {
  const tmp = temp(t)
  const folder = join(tmp, 'pdfs')
  const want = [
    fakePdf(join(folder, 'B.pdf')), fakePdf(join(folder, 'a.PDF')), fakePdf(join(folder, 'A', 'z.pdf')),
    fakePdf(join(folder, 'A', 'Z', 'y.pdf')), fakePdf(join(folder, 'b', 'x.pdf')),
  ]
  fakePdf(join(folder, '.hidden', 'h.pdf'))
  fakePdf(join(folder, '.dot.pdf'))
  mkdirSync(join(tmp, 'elsewhere'))
  fakePdf(join(tmp, 'elsewhere', 'out.pdf'))
  symlinkSync(join(tmp, 'elsewhere'), join(folder, 'link'))
  const books = shelf(tmp)
  await books.choose('fake', [folder])

  const check = await books.check('fake', none)

  assert.deepEqual(check.unrecognised, want)
  assert.equal(existsSync(join(tmp, 'rules')), false)
})

test('a check walks the pick without holding the event loop', async (t) => {
  const tmp = temp(t)
  const folder = join(tmp, 'pdfs')
  for (let n = 0; n < 5; n++) fakePdf(join(folder, `d${n}`, `${n}.pdf`))
  const books = shelf(tmp)
  await books.choose('fake', [folder])
  let ticked = false
  setImmediate(() => (ticked = true))
  const tickedWhenWalked: boolean[] = []

  await books.check('fake', (done) => {
    if (done === 0) tickedWhenWalked.push(ticked)
  })

  assert.deepEqual(tickedWhenWalked, [true])
})
