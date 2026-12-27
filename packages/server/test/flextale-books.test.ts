/**
 * Tests for `FlextaleImporter` of `flextale-books.ts`, the FlexTale QuickStart row of the Books screen, on synthetic
 * text. Ported from `tests/test_flextale_books.py`.
 *
 * The extractor is injected and each fake PDF is an empty file whose name picks the text it yields.
 */
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { test } from 'node:test'
import { FlextaleImporter } from '../src/flextale-books.ts'
import { FlextaleImportError, type Extractor } from '../src/flextale-import.ts'
import { tempFolder } from './fixtures.ts'

const table = (n: number) => `FlexTable ${n}: QuickStart Test Hall

      A          B         C        D                         Outcome
    1-10       1-5       1-12     1-2                    Alpha
    11-20      6-20     13-20    3-20                    Beta
`
const QUICKSTART = [1, 2, 3].map(table).join('\n')
const TEXTS: Record<string, string | null> = { quick: QUICKSTART, other: 'FlexTable 1: Dungeon Rooms\n 1-20 Something', broken: null }

const extract: Extractor = (pdf, mode) => {
  const text = TEXTS[basename(pdf, extname(pdf))]
  if (text === null || text === undefined) return Promise.reject(new FlextaleImportError('pdftotext failed'))
  return Promise.resolve(mode === 'layout' ? text : '')
}

function pdfs(dir: string, ...names: string[]): string[] {
  for (const name of names) writeFileSync(join(dir, name), '')
  return names.map((name) => join(dir, name))
}

test('detect finds the quickstart by its content not its name', async (t) => {
  const dir = tempFolder(t)
  const steps: [number, number][] = []
  const files = pdfs(dir, 'other.pdf', 'quick.pdf', 'broken.pdf')

  const detection = await new FlextaleImporter(join(dir, 'out'), extract).detect(files, (d, total) => steps.push([d, total]))

  assert.deepEqual(detection.found.map((f) => [f.book, basename(f.pdf)]), [['FlexTale QuickStart', 'quick.pdf']])
  assert.deepEqual(detection.unrecognised.map((p) => basename(p)), ['other.pdf', 'broken.pdf'])
  assert.deepEqual(steps, [[1, 3], [2, 3], [3, 3]])
})

test('run writes the tables and status reads them back', async (t) => {
  const dir = tempFolder(t)
  const out = join(dir, 'out')
  const importer = new FlextaleImporter(out, extract)
  assert.equal(importer.status().have, 0)

  const found = (await importer.detect(pdfs(dir, 'quick.pdf'), () => {})).found
  const report = await importer.run(found, () => {})

  assert.ok(report.ok)
  assert.ok(report.lines[0]!.includes('written to') && report.lines[0]!.includes(out))
  const status = importer.status()
  assert.deepEqual([status.have, status.total], [1, 1])
  assert.ok(status.date)
})

test('run reports a coin row with a missing amount in the words of the import command', async (t) => {
  const dir = tempFolder(t)
  const coins = QUICKSTART.replace('Test Hall', 'Treasure Low Coin').replace('Alpha', '1d4 gp / 2d4 gp / 3d4 gp')
  const importer = new FlextaleImporter(join(dir, 'out'), (_pdf, mode) => Promise.resolve(mode === 'layout' ? coins : ''))

  const report = await importer.run([{ book: 'FlexTale QuickStart', pdf: 'quick.pdf' }], () => {})

  const flagged = report.lines.find((line) => line.startsWith('quickstart/treasure-low-coin-a'))
  assert.match(flagged!, /: rows 1-10, 11-20 do not hold a coin amount for each level band; add a 'set' override to fix the result$/)
})

test('run refuses an output folder inside a git work tree', async (t) => {
  const dir = tempFolder(t)
  mkdirSync(join(dir, '.git'))
  const importer = new FlextaleImporter(join(dir, 'out'), extract)

  const report = await importer.run([(await importer.detect(pdfs(dir, 'quick.pdf'), () => {})).found[0]!], () => {})

  assert.ok(!report.ok && report.lines[0]!.includes('git work tree'))
})
