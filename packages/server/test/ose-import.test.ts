/**
 * Tests for `src/ose-import/`, ported from `tests/test_ose_import.py`, run on synthetic pdftohtml XML from
 * `ose-fakes.ts`.
 *
 * The extractor is injected, so no PDF or `pdftohtml` is involved. Where the Python test patches `RULES` or `SPECS` of
 * `cli.py`, the port passes them to `importBook` or `main`.
 */
import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { pyDict, type PyDict } from '../src/python.ts'
import { section } from '../src/rulebook.ts'
import type { RuleSpecData } from '../src/rules.ts'
import { importBook, main, OseImportError, RefusedPdfError, type Extractor, type MainDeps } from '../src/ose-import/cli.ts'
import { LayoutError, parsePdftohtml } from '../src/ose-import/layout.ts'
import { convert } from '../src/ose-import/markdown.ts'
import { BOOKLETS, RefusedBookError, recognise, SPECS, UnrecognisedBookError } from '../src/ose-import/spec.ts'
import { BANNER, booklet, bookletOf, document, FOLIO, H1, H2, H3, page, SPEC, text } from './ose-fakes.ts'
import { tempFolder } from './fixtures.ts'

const PDF = 'unused.pdf'

function md(...items: string[]): string {
  return convert(parsePdftohtml(booklet(items)), SPEC).replace(/<!-- page \d+ -->\n\n/g, '')
}

function rules(entries: [string, string, string][]): PyDict<RuleSpecData> {
  return pyDict(entries.map(([key, file, heading]) => [key, pyDict([['file', file], ['heading', heading]])]))
}

interface Run {
  code: number
  out: string
  err: string
}

async function run(argv: string[], extract: Extractor, deps: Partial<MainDeps> = {}): Promise<Run> {
  const out: string[] = []
  const err: string[] = []
  const code = await main(argv, {
    extract, env: {}, home: '/nonexistent-home', stdout: (line) => out.push(`${line}\n`), stderr: (line) => err.push(`${line}\n`), ...deps,
  })
  return { code, out: out.join(''), err: err.join('') }
}

function throwsLike(fn: () => unknown, type: new (...args: never[]) => Error, pattern: RegExp): Error {
  let caught: unknown
  assert.throws(fn, (error) => {
    caught = error
    return error instanceof type && pattern.test(error.message)
  })
  return caught as Error
}

test('heading fonts map to levels', () => {
  const out = md(
    text(30, 36, '<b>Chapter</b>', H1), text(100, 36, '<b>Section</b>', H2),
    text(140, 36, '<b>Part</b>', H3), text(180, 36, 'Body line.'),
  )
  assert.equal(out, '# Chapter\n\n## Section\n\n### Part\n\nBody line.\n')
})

test('banner font and page number are dropped', () => {
  const out = md(
    text(17, 160, '<b>Banner</b>', BANNER), text(17, 160, '<b>Banner</b>', BANNER),
    text(30, 36, 'Body.'), text(863, 602, '<b>7</b>', FOLIO),
  )
  assert.equal(out, 'Body.\n')
})

test('digit line above the page foot is kept', () => {
  assert.equal(md(text(300, 36, '12')), '12\n')
})

test('multi line heading is one heading', () => {
  const out = md(text(27, 36, '<b>Time, Weight, and </b>', H1, { height: 51 }), text(71, 36, '<b>Movement</b>', H1, { height: 51 }))
  assert.equal(out, '# Time, Weight, and Movement\n')
})

test('bold label starts a paragraph and stays bold', () => {
  const out = md(
    text(100, 36, 'First paragraph text', undefined, { width: 200 }), text(117, 36, 'continues here.'),
    text(139, 36, '<b>Size:</b>', undefined, { width: 40 }), text(139, 78, ' Label body.'),
  )
  assert.equal(out, 'First paragraph text continues here.\n\n**Size:** Label body.\n')
})

test('wider gap starts a new paragraph', () => {
  const out = md(text(100, 36, 'One.'), text(117, 36, 'Same.'), text(150, 36, 'Two.'))
  assert.equal(out, 'One. Same.\n\nTwo.\n')
})

test('split word is joined', () => {
  const out = md(text(100, 36, 'the Distanc-'), text(117, 36, 'es are short.'))
  assert.equal(out, 'the Distances are short.\n')
})

test('hyphen before a capital or a hyphenated word stays', () => {
  const out = md(text(100, 36, 'Old-'), text(117, 36, 'School and step-'), text(134, 36, 'by-step.'))
  assert.equal(out, 'Old-School and step-by-step.\n')
})

test('columns read left then right whatever the xml order', () => {
  const out = md(
    text(100, 340, 'Right top.'), text(100, 36, 'Left top.'),
    text(300, 36, 'Left low.'), text(300, 340, 'Right low.'),
  )
  assert.equal(out, 'Left top.\n\nLeft low.\n\nRight top.\n\nRight low.\n')
})

test('a split word joins across columns', () => {
  const out = md(text(700, 36, 'ends mid-'), text(100, 340, 'word here.'))
  assert.equal(out, 'ends midword here.\n')
})

test('italic and bold italic markup', () => {
  const out = md(text(100, 36, 'see <i><b>Help</b></i> and <i>text</i> now'))
  assert.equal(out, 'see ***Help*** and *text* now\n')
})

test('adjacent styled fragments merge', () => {
  const out = md(text(100, 36, '<i><b>Hired</b></i>', undefined, { width: 40 }), text(100, 80, '<i><b>Help</b></i>', undefined, { width: 40 }))
  assert.equal(out, '***Hired Help***\n')
})

test('bullet glyph becomes a list item', () => {
  const out = md(
    text(100, 36, '▶', undefined, { width: 9 }), text(100, 54, '<b>Movement:</b>', undefined, { width: 70 }), text(100, 130, ' Rules.'),
  )
  assert.equal(out, '- **Movement:** Rules.\n')
})

test('skipped pages are left out', () => {
  const xml = document(
    page(1, text(30, 36, 'Cover')), page(2, text(30, 36, 'Credits')),
    page(3, text(30, 36, 'Kept.')),
  )
  assert.equal(convert(parsePdftohtml(xml), SPEC), '<!-- page 1 -->\n\nKept.\n')
})

test('output resolves rule headings', () => {
  const out = md(text(30, 36, '<b>Ability Checks</b>', H1), text(100, 36, 'Roll.'))
  assert.equal(section(out, 'Ability Checks'), '# Ability Checks\n\nRoll.')
})

test('recognise accepts the page count and markers', () => {
  assert.equal(recognise(parsePdftohtml(booklet()), [SPEC]), SPEC)
})

test('recognise refuses a wrong page count with the reason', () => {
  throwsLike(() => recognise(parsePdftohtml(booklet([], 7)), [SPEC]), RefusedBookError, /7 pages, expected 6: another printing/)
})

test('recognise refuses missing markers with the reason', () => {
  const xml = document(page(1, text(10, 10, 'Fake Title')), ...[2, 3, 4, 5, 6].map((n) => page(n, text(10, 10, 'Other'))))
  const caught = throwsLike(() => recognise(parsePdftohtml(xml), [SPEC]), UnrecognisedBookError, /fake contents/)
  assert.ok(!(caught instanceof RefusedBookError))
})

test('recognise does not recognise a foreign cover', () => {
  const xml = document(...[1, 2, 3, 4, 5, 6].map((n) => page(n, text(10, 10, 'Other'))))
  const caught = throwsLike(() => recognise(parsePdftohtml(xml), [SPEC]), UnrecognisedBookError, /not a supported OSE booklet/)
  assert.ok(!(caught instanceof RefusedBookError))
})

test('shipped specs are distinct files', () => {
  assert.equal(new Set(SPECS.map((s) => s.file)).size, SPECS.length)
})

test('non xml is a layout error', () => {
  assert.throws(() => parsePdftohtml('not xml'), LayoutError)
})

test('import book writes the file and reports the index', async (t) => {
  const tmp = tempFolder(t)
  const index = rules([['ose.a', 'fake.md', 'Alpha'], ['ose.b', 'fake.md', 'Beta'], ['ose.c', 'other.md', 'Gamma']])
  const xml = booklet([text(30, 36, '<b>Alpha</b>', H1), text(100, 36, 'Body.')])
  const report = await importBook(PDF, tmp, () => xml, [SPEC], index)
  assert.equal(readFileSync(join(tmp, 'ose', 'fake.md'), 'utf8'), '<!-- page 1 -->\n\n# Alpha\n\nBody.\n')
  assert.deepEqual([report.found, report.missing], [['ose.a'], ['ose.b']])
})

test('import book wraps a refusal', async (t) => {
  const tmp = tempFolder(t)
  await assert.rejects(importBook(PDF, tmp, () => booklet([], 7), [SPEC]), (error) =>
    error instanceof RefusedPdfError && /unused.pdf: .*7 pages, expected 6/.test(error.message))
})

function emptyPdf(tmp: string, name = 'x.pdf'): string {
  const pdf = join(tmp, name)
  writeFileSync(pdf, '')
  return pdf
}

test('main refuses other pdfs with exit 2', async (t) => {
  const tmp = tempFolder(t)
  const result = await run([emptyPdf(tmp), '--out', join(tmp, 'lib')], () => booklet([], 7))
  assert.equal(result.code, 2)
  assert.ok(result.err.includes('not a supported OSE booklet'))
  assert.throws(() => readdirSync(join(tmp, 'lib', 'ose')))
})

test('main reports found and missing', async (t) => {
  const tmp = tempFolder(t)
  const xml = booklet([text(30, 36, '<b>Alpha</b>', H1)])
  const result = await run([emptyPdf(tmp), '--out', join(tmp, 'lib')], () => xml, {
    specs: [SPEC], rules: rules([['ose.a', 'fake.md', 'Alpha'], ['ose.b', 'fake.md', 'Beta']]),
  })
  assert.equal(result.code, 0)
  assert.ok(result.out.includes('Found 1 of 2 rule index sections'))
  assert.ok(result.err.includes('missing: ose.b'))
})

test('main reports a missing pdf', async (t) => {
  const tmp = tempFolder(t)
  const result = await run([join(tmp, 'none.pdf'), '--out', join(tmp, 'lib')], () => '')
  assert.equal(result.code, 2)
  assert.ok(result.err.includes('PDF not found'))
})

test('main refuses a git work tree', async (t) => {
  const tmp = tempFolder(t)
  mkdirSync(join(tmp, '.git'))
  const result = await run([join(tmp, 'x.pdf'), '--out', join(tmp, 'lib')], () => '')
  assert.equal(result.code, 2)
  assert.ok(result.err.includes('git work tree'))
})

test('header font row with aligned cells becomes a pipe table', () => {
  const out = md(
    text(30, 36, '<b>Fake Table</b>', H3, { width: 120 }),
    text(60, 70, '<b>Roll</b>', H3, { width: 30 }), text(60, 200, '<b>Result</b>', H3, { width: 50 }),
    text(83, 80, '1', undefined, { width: 7 }), text(83, 200, 'Alpha', undefined, { width: 40 }),
    text(103, 80, '2', undefined, { width: 7 }), text(103, 200, 'Beta', undefined, { width: 40 }),
    text(140, 36, 'After.'),
  )
  assert.equal(out,
    '### Fake Table\n\n' +
    '| Roll | Result |\n| --- | --- |\n| 1 | Alpha |\n| 2 | Beta |\n\n' +
    'After.\n')
})

const w = (width: number) => ({ width })

test('merged fragments split into their columns', () => {
  const out = md(
    text(60, 70, '<b>Lvl</b>', H3, w(30)), text(60, 248, '<b>AB C D</b>', H3, w(102)),
    text(60, 380, '<b>1 2</b>', H3, w(60)),
    text(83, 80, '1', undefined, w(7)), text(83, 250, '19 [0] 11 12 7 8', undefined, w(190)),
    text(103, 80, '2', undefined, w(7)), text(103, 246, '17 [+2] 9', undefined, w(70)), text(103, 341, '10', undefined, w(14)),
    text(103, 380, '– 1', undefined, w(60)),
  )
  assert.equal(out,
    '| Lvl | AB | C | D | 1 | 2 |\n| --- | --- | --- | --- | --- | --- |\n' +
    '| 1 | 19 [0] | 11 | 12 | 7 | 8 |\n| 2 | 17 [+2] | 9 | 10 | – | 1 |\n')
})

test('a page wide table reads after both columns above it and before those below', () => {
  const out = md(
    text(30, 36, 'Left above.'), text(30, 340, 'Right above.'),
    text(100, 70, '<b>Roll</b>', H3, w(30)), text(100, 290, '<b>Result</b>', H3, w(50)),
    text(123, 80, '1', undefined, w(7)), text(123, 290, 'Alpha and more alpha', undefined, w(260)),
    text(200, 36, 'Left below.'), text(200, 340, 'Right below.'),
  )
  assert.equal(out,
    'Left above.\n\nRight above.\n\n' +
    '| Roll | Result |\n| --- | --- |\n| 1 | Alpha and more alpha |\n\n' +
    'Left below.\n\nRight below.\n')
})

test('side by side tables each stay in their column', () => {
  const out = md(
    text(30, 68, '<b>First</b>', H3, w(60)), text(30, 348, '<b>Second</b>', H3, w(60)),
    text(60, 73, '<b>A</b>', H3, w(9)), text(60, 128, '<b>B</b>', H3, w(9)),
    text(60, 354, '<b>C</b>', H3, w(9)), text(60, 409, '<b>D</b>', H3, w(9)),
    text(82, 73, '1', undefined, w(7)), text(82, 128, '2', undefined, w(7)),
    text(82, 354, '3', undefined, w(7)), text(82, 409, '4', undefined, w(7)),
  )
  assert.equal(out,
    '### First\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n' +
    '### Second\n\n| C | D |\n| --- | --- |\n| 3 | 4 |\n')
})

test('a footnote or a wider gap ends the table', () => {
  const out = md(
    text(60, 70, '<b>A</b>', H3, w(9)), text(60, 200, '<b>B</b>', H3, w(9)),
    text(83, 70, '1', undefined, w(7)), text(83, 200, '2', undefined, w(7)),
    text(103, 70, '3', undefined, w(7)), text(103, 200, '4', undefined, w(7)),
    text(126, 63, '* A footnote.', undefined, w(100)), text(126, 200, 'x', undefined, w(7)),
    text(300, 70, '<b>C</b>', H3, w(9)), text(300, 200, '<b>D</b>', H3, w(9)),
    text(323, 70, '5', undefined, w(7)), text(323, 200, '6', undefined, w(7)),
    text(343, 70, '7', undefined, w(7)), text(343, 200, '8', undefined, w(7)),
    text(370, 70, 'Prose after.', undefined, w(100)),
  )
  assert.ok(out.includes('| 3 | 4 |\n\n* A footnote. x\n\n'))
  assert.ok(out.endsWith('| 7 | 8 |\n\nProse after.\n'))
})

test('header words above one column join it and a group label becomes a caption', () => {
  const out = md(
    text(30, 36, '<b>Fake Table</b>', H3, w(120)),
    text(56, 200, '<b>Cost </b>', H3, w(30)), text(56, 300, '<b>Saves</b>', H3, w(100)),
    text(78, 70, '<b>Item</b>', H3, w(30)), text(78, 200, '<b>(gp)</b>', H3, w(30)),
    text(78, 300, '<b>D W</b>', H3, w(100)),
    text(100, 70, 'Rope', undefined, w(30)), text(100, 205, '1', undefined, w(7)), text(100, 300, '12 13', undefined, w(100)),
  )
  assert.equal(out,
    '### Fake Table\n\nSaves\n\n' +
    '| Item | Cost (gp) | D | W |\n| --- | --- | --- | --- |\n| Rope | 1 | 12 | 13 |\n')
})

test('a row with an empty first cell continues the row above', () => {
  const out = md(
    text(60, 70, '<b>Roll</b>', H3, w(30)), text(60, 200, '<b>Effect</b>', H3, w(50)),
    text(83, 75, '2', undefined, w(7)), text(83, 200, 'Rowing too', undefined, w(80)),
    text(103, 200, 'unpleasant.', undefined, w(80)),
    text(123, 75, '3', undefined, w(7)), text(123, 200, 'Calm.', undefined, w(40)),
  )
  assert.equal(out, '| Roll | Effect |\n| --- | --- |\n| 2 | Rowing too unpleasant. |\n| 3 | Calm. |\n')
})

test('a group label over tight columns is a caption', () => {
  const out = md(
    text(56, 241, '<b>Spells</b>', H3, w(34)),
    text(78, 70, '<b>Lvl</b>', H3, w(30)), text(78, 200, '<b>1 2 3 4 5</b>', H3, w(116)),
    text(100, 80, '1', undefined, w(7)), text(100, 200, '1 2 3 4 5', undefined, w(116)),
  )
  assert.ok(out.startsWith('Spells\n\n| Lvl | 1 | 2 | 3 | 4 | 5 |\n'))
})

test('titles side by side split tables whose header crosses the middle', () => {
  const out = md(
    text(238, 68, '<b>First</b>', H3, w(60)), text(238, 391, '<b>Second</b>', H3, w(60)),
    text(261, 86, '<b>A</b>', H3, w(20)), text(261, 282, '<b>Bee</b>', H3, w(45)),
    text(261, 410, '<b>C</b>', H3, w(24)), text(261, 490, '<b>D</b>', H3, w(70)),
    text(284, 92, '1', undefined, w(7)), text(284, 282, '2', undefined, w(40)),
    text(284, 418, '3', undefined, w(7)), text(284, 518, '4', undefined, w(15)),
  )
  assert.equal(out,
    '### First\n\n| A | Bee |\n| --- | --- |\n| 1 | 2 |\n\n' +
    '### Second\n\n| C | D |\n| --- | --- |\n| 3 | 4 |\n')
})

test('single header font lines side by side are headings not a table', () => {
  const out = md(
    text(400, 36, '<b>Left Title</b>', H3, w(120)), text(400, 340, '<b>Right Title</b>', H3, w(120)),
    text(422, 36, 'Left prose.', undefined, w(200)), text(422, 340, 'Right prose.', undefined, w(200)),
  )
  assert.equal(out, '### Left Title\n\nLeft prose.\n\n### Right Title\n\nRight prose.\n')
})

test('a merged fragment splits by position when its words outnumber its cells', () => {
  const out = md(
    text(261, 86, '<b>A</b>', H3, w(20)), text(261, 132, '<b>Plain Speech</b>', H3, w(106)),
    text(261, 282, '<b>Ink</b>', H3, w(45)),
    text(284, 92, '3', undefined, w(7)), text(284, 132, 'Folksy (halted phrase) Unlettered', undefined, w(200)),
  )
  assert.ok(out.endsWith('| 3 | Folksy (halted phrase) | Unlettered |\n'))
})

test('a merged fragment breaks at the space nearest the column gap', () => {
  const out = md(
    text(261, 86, '<b>A</b>', H3, w(20)), text(261, 132, '<b>Plain Speech</b>', H3, w(106)),
    text(284, 77, '13–15 Folksy + 1 secondhand', undefined, w(180)),
  )
  assert.ok(out.endsWith('| 13–15 | Folksy + 1 secondhand |\n'))
})

test('separate cells under one header fragment split that header', () => {
  const out = md(
    text(60, 80, '<b>MOD</b>', H3, w(20)), text(60, 130, '<b>Responses Top # Resolve</b>', H3, w(170)),
    text(83, 84, '3', undefined, w(7)), text(83, 140, '–1 2 5', undefined, w(150)),
    text(103, 84, '4', undefined, w(7)), text(103, 140, '+2', undefined, w(16)), text(103, 220, '7', undefined, w(7)),
    text(103, 280, '8', undefined, w(7)),
  )
  assert.equal(out,
    '| MOD | Responses | Top # | Resolve |\n| --- | --- | --- | --- |\n' +
    '| 3 | –1 | 2 | 5 |\n| 4 | +2 | 7 | 8 |\n')
})

test('a header that only touches the middle stays one table', () => {
  const out = md(
    text(81, 72, '<b>Level</b>', H3, w(30)), text(81, 137, '<b>XP</b>', H3, w(16)),
    text(81, 204, '<b>HD</b>', H3, w(18)), text(81, 275, '<b>THAC0</b>', H3, w(39)),
    text(81, 364, '<b>D</b>', H3, w(9)), text(81, 412, '<b>W</b>', H3, w(12)),
    text(104, 83, '1', undefined, w(7)), text(104, 142, '0', undefined, w(7)), text(104, 201, '1d4', undefined, w(22)),
    text(104, 277, '19 [0]', undefined, w(35)), text(104, 361, '13', undefined, w(14)), text(104, 411, '14', undefined, w(14)),
  )
  assert.equal(out,
    '| Level | XP | HD | THAC0 | D | W |\n| --- | --- | --- | --- | --- | --- |\n' +
    '| 1 | 0 | 1d4 | 19 [0] | 13 | 14 |\n')
})

test('a mostly empty row continues the row above', () => {
  const out = md(
    text(60, 40, '<b>Vessel</b>', H3, w(40)), text(60, 130, '<b>Cost</b>', H3, w(30)),
    text(60, 180, '<b>Usage</b>', H3, w(40)), text(60, 260, '<b>Beam</b>', H3, w(30)),
    text(60, 296, '<b>Dr</b>', H3, w(14)),
    text(83, 40, 'Wooden barge', undefined, w(70)), text(83, 130, '40', undefined, w(14)),
    text(83, 180, 'Harbour,', undefined, w(50)), text(83, 260, '31’', undefined, w(20)), text(83, 296, '3’', undefined, w(14)),
    text(103, 40, '(heavy)', undefined, w(40)), text(103, 180, 'calm pond', undefined, w(50)),
  )
  assert.ok(out.endsWith('| Wooden barge (heavy) | 40 | Harbour, calm pond | 31’ | 3’ |\n'))
})

test('columns from a merged header are evenly spaced', () => {
  const out = md(
    text(81, 71, '<b>HD</b>', H3, w(69)),
    text(81, 238, '<b>–3 –2 –1 0 1 2 3 4 5 6 7 8 9</b>', H3, w(346)),
    text(104, 84, '5', undefined, w(41)), text(104, 238, '17 16 15 14 13 12 11 10 9', undefined, w(233)),
    text(104, 492, '8', undefined, w(7)), text(104, 520, '7', undefined, w(7)), text(104, 547, '6', undefined, w(7)),
    text(104, 575, '5', undefined, w(7)),
  )
  assert.ok(out.endsWith('| 5 | 17 | 16 | 15 | 14 | 13 | 12 | 11 | 10 | 9 | 8 | 7 | 6 | 5 |\n'))
})

const TABLE_XML = booklet([
  text(30, 36, '<b>Alpha</b>', H3, w(120)),
  text(60, 70, '<b>Roll</b>', H3, w(30)), text(60, 200, '<b>Result</b>', H3, w(50)),
  text(83, 80, '1', undefined, w(7)), text(83, 200, 'Wrong', undefined, w(40)),
  text(103, 80, '2', undefined, w(7)), text(103, 200, 'Beta', undefined, w(40)),
])

function writeOverrides(library: string, data: unknown): void {
  mkdirSync(join(library, 'ose'), { recursive: true })
  writeFileSync(join(library, 'ose', 'overrides.json'), JSON.stringify(data))
}

test('an override changes a table on every import', async (t) => {
  const tmp = tempFolder(t)
  writeOverrides(tmp, { 'fake.md': [
    { heading: 'Alpha', ops: [{ op: 'cell', row: 1, column: 2, text: 'Right' }] },
  ] })
  for (let i = 0; i < 2; i++) {
    const report = await importBook(PDF, tmp, () => TABLE_XML, [SPEC])
    assert.ok(readFileSync(join(tmp, 'ose', 'fake.md'), 'utf8').includes('| 1 | Right |\n| 2 | Beta |'))
    assert.deepEqual(report.unmatched, [])
  }
})

test('override ops replace the header a row or the whole table', async (t) => {
  const tmp = tempFolder(t)
  writeOverrides(tmp, { 'fake.md': [
    { heading: 'Alpha', ops: [
      { op: 'header', cells: ['d2', 'Outcome'] },
      { op: 'row', row: 2, cells: ['2', 'Gamma'] },
    ] },
  ] })
  await importBook(PDF, tmp, () => TABLE_XML, [SPEC])
  assert.ok(readFileSync(join(tmp, 'ose', 'fake.md'), 'utf8').includes('| d2 | Outcome |\n| --- | --- |\n| 1 | Wrong |\n| 2 | Gamma |'))
  writeOverrides(tmp, { 'fake.md': [
    { heading: 'Alpha', ops: [{ op: 'replace', header: ['A', 'B', 'C'], rows: [['x', 'y', 'z']] }] },
  ] })
  await importBook(PDF, tmp, () => TABLE_XML, [SPEC])
  assert.ok(readFileSync(join(tmp, 'ose', 'fake.md'), 'utf8').includes('### Alpha\n\n| A | B | C |\n| --- | --- | --- |\n| x | y | z |\n'))
})

test('overrides that match no table are reported', async (t) => {
  const tmp = tempFolder(t)
  writeOverrides(join(tmp, 'lib'), {
    'fake.md': [
      { heading: 'Nowhere', ops: [] },
      { heading: 'Alpha', table: 2, ops: [] },
    ],
    'other.md': [{ heading: 'Elsewhere', ops: [] }],
  })
  const report = await importBook(PDF, join(tmp, 'lib'), () => TABLE_XML, [SPEC])
  assert.deepEqual(report.unmatched, ['Nowhere', 'Alpha (table 2)'])
  const result = await run([emptyPdf(tmp), '--out', join(tmp, 'lib')], () => TABLE_XML, { specs: [SPEC] })
  assert.equal(result.code, 0)
  assert.ok(result.err.includes('fake.md: overrides that matched no table: Nowhere; Alpha (table 2)'))
})

test('a bad overrides file is an import error', async (t) => {
  const tmp = tempFolder(t)
  mkdirSync(join(tmp, 'ose'))
  writeFileSync(join(tmp, 'ose', 'overrides.json'), '{not json')
  await assert.rejects(importBook(PDF, tmp, () => TABLE_XML, [SPEC]), (error) =>
    error instanceof OseImportError && error.message.includes('overrides.json'))
  writeOverrides(tmp, { 'fake.md': [{ heading: 'Alpha', ops: [{ op: 'cell', row: 9, column: 1, text: 'x' }] }] })
  await assert.rejects(importBook(PDF, tmp, () => TABLE_XML, [SPEC]), (error) =>
    error instanceof OseImportError && error.message.includes('Alpha: no row 9'))
})

test('the title row not an upper header row splits side by side tables', () => {
  const out = md(
    text(638, 68, '<b>First</b>', H3, w(112)), text(638, 390, '<b>Second</b>', H3, w(149)),
    text(661, 257, '<b>Retainers</b>', H3, w(55)), text(661, 406, '<b>Prime </b>', H3, w(37)),
    text(678, 83, '<b>A</b>', H3, w(25)), text(678, 135, '<b>Bee</b>', H3, w(197)),
    text(678, 396, '<b>Requisite</b>', H3, w(53)), text(678, 492, '<b>D</b>', H3, w(68)),
    text(701, 92, '1', undefined, w(7)), text(701, 169, '2', undefined, w(15)),
    text(701, 412, '3', undefined, w(22)), text(701, 510, '4', undefined, w(34)),
  )
  assert.ok(out.includes('### Second\n\n| Prime Requisite | D |\n| --- | --- |\n| 3 | 4 |\n'))
})

test('convert marks each book page before its first block', () => {
  const xml = document(
    page(1), page(2), page(3, text(30, 36, '<b>Alpha</b>', H1)),
    page(4, text(30, 36, '<b>Beta</b>', H1)),
  )
  assert.equal(convert(parsePdftohtml(xml), SPEC), '<!-- page 1 -->\n\n# Alpha\n\n<!-- page 2 -->\n\n# Beta\n')
})

test('a repeated heading resolves by the rule page after import', async (t) => {
  const tmp = tempFolder(t)
  const xml = document(
    page(1, text(10, 40, 'Fake Title')), page(2, text(10, 40, 'Fake Contents')),
    page(3, text(30, 36, '<b>Wander</b>', H1), text(100, 36, 'Early.')),
    page(4, text(30, 36, '<b>Wander</b>', H1), text(100, 36, 'Cited.')),
    page(5), page(6),
  )
  await importBook(PDF, tmp, () => xml, [SPEC])
  assert.equal(section(readFileSync(join(tmp, 'ose', 'fake.md'), 'utf8'), 'Wander', '2'), '# Wander\n\nCited.')
})

for (const spec of SPECS) {
  test(`every shipped booklet is recognised from its page count and front text [${spec.file}]`, () => {
    assert.equal(recognise(parsePdftohtml(bookletOf(spec))), spec)
  })
}

test('the shipped booklets are the nine that the owner has', () => {
  assert.deepEqual(BOOKLETS.map((s) => s.file).sort(), [
    'advanced-characters.md', 'advanced-magic.md', 'advanced-monsters.md', 'advanced-treasures.md',
    'adventures.md', 'characters.md', 'magic.md', 'monsters.md', 'treasures.md',
  ])
})

test('advanced booklets write their own file names beside the classic ones', async (t) => {
  const tmp = tempFolder(t)
  for (const name of ['characters.md', 'advanced-characters.md']) {
    const spec = SPECS.find((s) => s.file === name)!
    await importBook(PDF, tmp, () => bookletOf(spec), SPECS)
  }
  assert.deepEqual(readdirSync(join(tmp, 'ose')).sort(), ['advanced-characters.md', 'characters.md'])
})

for (const spec of SPECS) {
  test(`a booklet with another page count is refused with the reason [${spec.file}]`, () => {
    const count = spec.pageCount + 1
    throwsLike(() => recognise(parsePdftohtml(bookletOf(spec, [], { count }))), RefusedBookError,
      new RegExp(`${count} pages, expected ${spec.pageCount}: another printing`))
  })
}

test('a cover title alone does not make a booklet', () => {
  const xml = document(page(1, text(10, 40, 'Adventures')), ...Array.from({ length: 56 }, (_, i) => page(i + 2, text(10, 10, 'Other'))))
  const caught = throwsLike(() => recognise(parsePdftohtml(xml)), UnrecognisedBookError, /the first pages lack/)
  assert.ok(!(caught instanceof RefusedBookError))
})

function folderOf(tmp: string, names: string[]): string {
  for (const name of names) {
    const path = join(tmp, 'books', name)
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, '')
  }
  return join(tmp, 'books')
}

function byName(specFiles: string[], extra: Record<string, string> = {}): Extractor {
  const docs = new Map(SPECS.filter((s) => specFiles.includes(s.file)).map((s) => [`${s.file}.pdf`, bookletOf(s)]))
  for (const [name, xml] of Object.entries(extra)) docs.set(name, xml)
  return (pdf) => docs.get(pdf.split('/').at(-1)!) ?? document(page(1, text(10, 10, 'Elsewhere')))
}

test('a folder is searched with its subfolders and each booklet is written', async (t) => {
  const tmp = tempFolder(t)
  const folder = folderOf(tmp, ['adventures.md.pdf', 'sub/deeper/magic.md.pdf', 'sub/notes.txt'])
  const result = await run([folder, '--out', join(tmp, 'lib')], byName(['adventures.md', 'magic.md']), { rules: pyDict() })
  assert.equal(result.code, 0)
  assert.deepEqual(readdirSync(join(tmp, 'lib', 'ose')).sort(), ['adventures.md', 'magic.md'])
})

test('a folder lists the skipped, the refused and the unrecognised pdfs and still succeeds', async (t) => {
  const tmp = tempFolder(t)
  const folder = folderOf(tmp, ['adventures.md.pdf', 'tome.pdf', 'reprint.pdf', 'Dark Sun.pdf', 'other/Crawler.PDF'])
  const tome = bookletOf(SPECS[0]!, [], { count: 300, cover: 'Referee’s Tome' })
  const reprint = bookletOf(SPECS[0]!, [], { count: 58 })
  const extract = byName(['adventures.md'], { 'tome.pdf': tome, 'reprint.pdf': reprint })
  const result = await run([folder, '--out', join(tmp, 'lib')], extract, { rules: pyDict() })
  assert.equal(result.code, 0)
  assert.ok(result.out.includes("skipped: tome.pdf: Advanced Referee's Tome: not supported yet: no test copy\n"))
  assert.ok(result.out.includes('refused: reprint.pdf: '))
  assert.ok(result.out.includes('not recognised:'))
  assert.ok(result.out.includes(join(folder, 'Dark Sun.pdf')) && result.out.includes(join(folder, 'other', 'Crawler.PDF')))
  assert.ok(!result.out.split('not recognised:')[1]!.includes('adventures.md.pdf'))
})

test('a named pdf that is not a booklet is an error', async (t) => {
  const tmp = tempFolder(t)
  const result = await run([emptyPdf(tmp), '--out', join(tmp, 'lib')], () => document(page(1, text(10, 10, 'Elsewhere'))))
  assert.equal(result.code, 2)
  assert.ok(result.err.includes('not a supported OSE booklet'))
})

test('a folder with no pdf is an error', async (t) => {
  const tmp = tempFolder(t)
  mkdirSync(join(tmp, 'empty'))
  const result = await run([join(tmp, 'empty'), '--out', join(tmp, 'lib')], () => '')
  assert.equal(result.code, 2)
  assert.ok(result.err.includes('no PDF found'))
})

test('the report counts the index over all written files and says when all resolve', async (t) => {
  const tmp = tempFolder(t)
  const folder = folderOf(tmp, ['adventures.md.pdf', 'magic.md.pdf'])
  const docs = new Map([
    ['adventures.md.pdf', bookletOf(SPECS[0]!, [text(30, 36, '<b>Alpha</b>', H1)])],
    ['magic.md.pdf', bookletOf(SPECS[2]!, [text(30, 36, '<b>Beta</b>', H1)])],
  ])
  const result = await run([folder, '--out', join(tmp, 'lib')], (pdf) => docs.get(pdf.split('/').at(-1)!)!, {
    rules: rules([['ose.a', 'adventures.md', 'Alpha'], ['ose.b', 'magic.md', 'Beta']]),
  })
  assert.ok(result.out.includes('All 2 rule index sections resolve, in 2 files.'))
})

test('the report names a section that is missing or whose file was not written', async (t) => {
  const tmp = tempFolder(t)
  const folder = folderOf(tmp, ['adventures.md.pdf', 'magic.md.pdf'])
  const docs = new Map([
    ['adventures.md.pdf', bookletOf(SPECS[0]!, [text(30, 36, '<b>Alpha</b>', H1)])],
    ['magic.md.pdf', bookletOf(SPECS[2]!)],
  ])
  const result = await run([folder, '--out', join(tmp, 'lib')], (pdf) => docs.get(pdf.split('/').at(-1)!)!, {
    rules: rules([['ose.a', 'adventures.md', 'Alpha'], ['ose.b', 'magic.md', 'Beta'], ['ose.c', 'monsters.md', 'Gamma']]),
  })
  assert.ok(result.out.includes('Found 1 of 3 rule index sections in 2 files; missing: ose.b, ose.c'))
})

test('a word split inside bold or italic text is joined', () => {
  const out = md(text(100, 36, 'see <i><b>eva-</b></i>'), text(117, 36, '<i><b>sion</b></i> now'))
  assert.equal(out, 'see ***evasion*** now\n')
})

for (const [file, lastIntroPage] of [['characters.md', 9], ['advanced-characters.md', 7]] as const) {
  test(`a long introduction is skipped [${file}-${lastIntroPage}]`, () => {
    const spec = SPECS.find((s) => s.file === file)!
    for (let n = 1; n <= lastIntroPage; n++) assert.ok(spec.skipPages.has(n), String(n))
    assert.ok(!spec.skipPages.has(lastIntroPage + 1))
  })
}

for (const xml of [
  '<pdf2xml><page number="x" width="1" height="1"></page></pdf2xml>',
  '<pdf2xml><fontspec id="0" size="big" family="F"/></pdf2xml>',
]) {
  test(`a bad number in the xml is a layout error [${xml}]`, () => {
    assert.throws(() => parsePdftohtml(xml), LayoutError)
  })
}

test('an override file key that names no booklet is reported', async (t: TestContext) => {
  const tmp = tempFolder(t)
  writeOverrides(join(tmp, 'lib'), { 'fake.md': [], 'charcters.md': [{ heading: 'Alpha', ops: [] }] })
  const result = await run([emptyPdf(tmp), '--out', join(tmp, 'lib')], () => TABLE_XML, { specs: [SPEC] })
  assert.equal(result.code, 0)
  assert.ok(result.err.includes('overrides for charcters.md match no booklet file'))
})

// The tests below have no pytest original. Their expected values are what Python's `parse_pdftohtml` gives.

test('a leading byte order mark is read as python reads it', () => {
  const [first] = parsePdftohtml('﻿<pdf2xml><page number="1"><text>x</text></page></pdf2xml>')
  assert.equal(first!.text, 'x')
})

for (const [xml, message] of [
  ['', 'no element found: line 1, column 0'],
  ['  \n  ', 'no element found: line 2, column 2'],
  ['  junk', 'syntax error: line 1, column 2'],
  ['<a/>', 'root element is not pdf2xml'],
  ['<pdf2xml><page><text>a\u0001</text></page></pdf2xml>', 'not well-formed (invalid token): line 1, column 22'],
  ['<pdf2xml><page><text>&#0;</text></page></pdf2xml>', 'reference to invalid character number: line 1, column 21'],
  ['<pdf2xml><page number="1.5"/></pdf2xml>', "invalid literal for int() with base 10: '1.5'"],
] as const) {
  test(`the layout error gives the message of python [${JSON.stringify(xml)}]`, () => {
    assert.throws(() => parsePdftohtml(xml), (error) => error instanceof LayoutError && error.message === `not pdftohtml XML: ${message}`)
  })
}

test('a bad overrides file gives the json error of python', async (t) => {
  const tmp = tempFolder(t)
  mkdirSync(join(tmp, 'ose'))
  writeFileSync(join(tmp, 'ose', 'overrides.json'), '{"fake.md": [\n  {"heading": "Alpha"}\n  {"heading": "Beta"}\n]}')
  await assert.rejects(importBook(PDF, tmp, () => TABLE_XML, [SPEC]), (error) => error instanceof OseImportError &&
    error.message === `cannot read ${join(tmp, 'ose', 'overrides.json')}: Expecting ',' delimiter: line 3 column 3 (char 39)`)
})

test('an override number written as a float is no row and prints as python prints it', async (t) => {
  const tmp = tempFolder(t)
  mkdirSync(join(tmp, 'ose'))
  writeFileSync(join(tmp, 'ose', 'overrides.json'), '{"fake.md": [{"heading": "Alpha", "ops": [{"op": "cell", "row": 1.0, "column": 1, "text": "x"}]}]}')
  await assert.rejects(importBook(PDF, tmp, () => TABLE_XML, [SPEC]), (error) =>
    error instanceof OseImportError && error.message === 'override for Alpha: no row 1.0')
})

test('a wrong command line prints the usage and an error, and exits 2', async () => {
  for (const [argv, expected] of [[[], 'name a PDF, or a folder that holds PDFs'], [['x.pdf', '--out'], "Option '--out <value>' argument missing"]] as const) {
    const result = await run([...argv], byName([]))
    assert.equal(result.code, 2)
    assert.equal(result.err, `usage: solo-ose-import [-h] [--out DIR] path [path ...]\nerror: ${expected}\n`)
  }
})

test('-h prints the help and exits 0', async () => {
  const result = await run(['-h'], byName([]))
  assert.deepEqual([result.code, result.err], [0, ''])
  assert.match(result.out, /^usage: solo-ose-import \[-h\] \[--out DIR\] path \[path \.\.\.\]\n\nWrite the rules library/)
})
