/**
 * Tests for `OseImporter` of `src/ose-import/importer.ts`, the OSE rows of the Books screen, on synthetic pdftohtml
 * XML. Ported from `tests/test_ose_books.py`.
 *
 * Each fake PDF is an empty file named after the spec whose XML the injected extractors return for it.
 */
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { test } from 'node:test'
import { OseImportError } from '../src/ose-import/cli.ts'
import { OseImporter, pdfinfoPages } from '../src/ose-import/importer.ts'
import { ADVANCED_MAGIC, ADVENTURES, CLASSIC_CHARACTERS, SPECS, type BookSpec } from '../src/ose-import/spec.ts'
import { tempFolder } from './fixtures.ts'
import { bookletOf, document, H1, page, text } from './ose-fakes.ts'

const BY_NAME = new Map(SPECS.map((s) => [s.file, s]))

function stem(pdf: string): string {
  return basename(pdf).replace(/\.[^.]*$/, '')
}

function fakeExtract(pdf: string): string {
  if (stem(pdf) === 'reprint') return bookletOf(ADVENTURES, [], { count: 58 })
  const spec = BY_NAME.get(`${stem(pdf)}.md`)
  return spec ? bookletOf(spec, [text(30, 36, '<b>Doors</b>', H1)]) : document(page(1, text(10, 40, 'A module')))
}

class Calls {
  full: string[] = []
  counts: string[] = []

  extract = (pdf: string): string => {
    this.full.push(basename(pdf))
    return fakeExtract(pdf)
  }

  front = (pdf: string, last: number): string => document(...pagesOf(fakeExtract(pdf)).slice(0, last))

  count = (pdf: string): number => {
    this.counts.push(basename(pdf))
    return fakeExtract(pdf).split('<page ').length - 1
  }
}

function pagesOf(xml: string): string[] {
  return xml.split('<page ').slice(1).map((p) => `<page ${p.replace('</pdf2xml>', '')}`)
}

function importer(tmp: string, calls: Calls, specs: BookSpec[] = [ADVENTURES, CLASSIC_CHARACTERS]): OseImporter {
  return new OseImporter('OSE Classic Fantasy', specs, join(tmp, 'rules'), calls.extract, calls.front, calls.count)
}

function pdfs(tmp: string, ...names: string[]): string[] {
  const folder = join(tmp, 'pdfs')
  mkdirSync(folder, { recursive: true })
  for (const name of names) writeFileSync(join(folder, name), '')
  return names.map((n) => join(folder, n))
}

const ignore = () => {}

test('detect finds the set s booklets and reads no whole pdf', async (t) => {
  const tmp = tempFolder(t)
  const calls = new Calls()
  const found = pdfs(tmp, 'adventures.pdf', 'advanced-magic.pdf', 'module.pdf', 'reprint.pdf')

  const detection = await importer(tmp, calls).detect(found, ignore)

  assert.deepEqual(detection.found.map((f) => [f.book, basename(f.pdf)]), [[ADVENTURES.name, 'adventures.pdf']])
  assert.deepEqual(detection.unrecognised.map((p) => basename(p)), ['advanced-magic.pdf', 'module.pdf'])
  assert.deepEqual(detection.refused, [`reprint.pdf: ${ADVENTURES.name}: 58 pages, expected 57: another printing?`])
  assert.deepEqual(calls.full, [])
  assert.ok(!calls.counts.includes('module.pdf'))
})

test('detect skips an unsupported tome without a count of its pages', async (t) => {
  const tmp = tempFolder(t)
  const tome = bookletOf(ADVENTURES, [], { cover: "Referee's Tome" })
  const count = () => Promise.reject(new OseImportError('pdfinfo failed'))
  const shelf = new OseImporter('OSE Advanced Fantasy', [ADVANCED_MAGIC], join(tmp, 'rules'), () => tome, () => tome, count)

  const detection = await shelf.detect(pdfs(tmp, 'tome.pdf'), ignore)

  assert.deepEqual(detection.skipped, ["tome.pdf: Advanced Referee's Tome: not supported yet: no test copy"])
  assert.deepEqual(detection.unrecognised, [])
})

test('run writes each booklet and reports its rule index sections', async (t) => {
  const tmp = tempFolder(t)
  const shelfImporter = importer(tmp, new Calls())
  const detection = await shelfImporter.detect(pdfs(tmp, 'adventures.pdf'), ignore)

  const report = await shelfImporter.run(detection.found, ignore)

  assert.ok(existsSync(join(tmp, 'rules', 'ose', 'adventures.md')))
  assert.ok(report.lines[0]!.startsWith(`${ADVENTURES.name}: found 1 of 16 rule index sections`))
  assert.equal(report.ok, false)
})

test('status counts the set s files in the rules library', (t) => {
  const tmp = tempFolder(t)
  const shelfImporter = importer(tmp, new Calls())
  assert.equal(shelfImporter.status().have, 0)

  mkdirSync(join(tmp, 'rules', 'ose'), { recursive: true })
  writeFileSync(join(tmp, 'rules', 'ose', 'characters.md'), '# x')
  writeFileSync(join(tmp, 'rules', 'ose', ADVANCED_MAGIC.file), '# x')

  const status = shelfImporter.status()
  assert.deepEqual([status.have, status.total], [1, 2])
  assert.notEqual(status.date, null)
})

test('run refuses a rules library inside a git work tree', async (t) => {
  const tmp = tempFolder(t)
  mkdirSync(join(tmp, '.git'))
  const shelfImporter = importer(tmp, new Calls())
  const detection = await shelfImporter.detect(pdfs(tmp, 'adventures.pdf'), ignore)

  const report = await shelfImporter.run(detection.found, ignore)

  assert.ok(report.ok === false && report.lines[0]!.includes('git work tree'))
  assert.ok(!existsSync(join(tmp, 'rules')))
})

test('run reports overrides that matched no table', async (t) => {
  const tmp = tempFolder(t)
  mkdirSync(join(tmp, 'rules', 'ose'), { recursive: true })
  writeFileSync(join(tmp, 'rules', 'ose', 'overrides.json'), '{"adventures.md": [{"heading": "Nowhere", "ops": []}]}')
  const shelfImporter = importer(tmp, new Calls())
  const detection = await shelfImporter.detect(pdfs(tmp, 'adventures.pdf'), ignore)

  const report = await shelfImporter.run(detection.found, ignore)

  assert.ok(report.lines.includes(`${ADVENTURES.name}: overrides that matched no table: Nowhere`))
  assert.equal(report.ok, false)
})

test('run reports an overrides key that names no booklet', async (t) => {
  const tmp = tempFolder(t)
  mkdirSync(join(tmp, 'rules', 'ose'), { recursive: true })
  writeFileSync(join(tmp, 'rules', 'ose', 'overrides.json'), '{"adventures.md": [], "advnetures.md": []}')
  const shelfImporter = importer(tmp, new Calls())
  const detection = await shelfImporter.detect(pdfs(tmp, 'adventures.pdf'), ignore)

  const report = await shelfImporter.run(detection.found, ignore)

  assert.ok(report.lines.includes('overrides for advnetures.md match no booklet file'))
  assert.equal(report.ok, false)
})

/** Writes a fake `pdfinfo` that prints `output` alone, and returns its path. */
function fakePdfinfo(tmp: string, output: string): string {
  const binDir = join(tmp, 'bin')
  mkdirSync(binDir)
  const tool = join(binDir, 'pdfinfo')
  writeFileSync(tool, `#!/bin/sh\nprintf '%s' '${output}'\n`)
  chmodSync(tool, 0o755)
  return tool
}

test('pdfinfo pages reads the page count', async (t) => {
  const tmp = tempFolder(t)
  const tool = fakePdfinfo(tmp, 'Title: x\nPages:          36\n')

  assert.equal(await pdfinfoPages(join(tmp, 'a.pdf'), tool), 36)
})

test('pdfinfo pages with no page count is an import error', async (t) => {
  const tmp = tempFolder(t)
  const tool = fakePdfinfo(tmp, 'Title: x\nPages:\n')

  await assert.rejects(pdfinfoPages(join(tmp, 'a.pdf'), tool), (error) => error instanceof OseImportError && /no page count/.test(error.message))
})

test('pdfinfo pages without pdfinfo says to install poppler', async (t) => {
  const tmp = tempFolder(t)

  await assert.rejects(pdfinfoPages(join(tmp, 'a.pdf'), join(tmp, 'no-such-pdfinfo')), (error) => error instanceof OseImportError && /install poppler/.test(error.message))
})
