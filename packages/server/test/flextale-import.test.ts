/**
 * Tests for `importFlextale` of `flextale-import.ts`, run on fake PDF text written for these tests. Ported from
 * `tests/test_flextale_import.py`.
 *
 * The extractor is injected, so no PDF or `pdftotext` is involved.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import {
  FlextaleImportError, importFlextale, loadOverrides, main, parseOverrides, pdftotextExtractor, type Extractor,
  type Overrides,
} from '../src/flextale-import.ts'
import { defaultDataDir } from '../../../plugins/flextale/server/index.ts'
import { pyDumps, UnicodeDecodeError, type PyValue } from '../src/python.ts'
import { ScriptedDice } from '../src/rng.ts'
import { loadTable, rollTable } from '../src/tables.ts'
import { tempFolder } from './fixtures.ts'

const PDF = 'unused.pdf'

const CONTEXT_TABLE = `Some intro text before the table.

FlexTable 1: QuickStart Test Hall

      A          B         C        D                         Outcome
    1-10       1-5       1-12     1-2                    Alpha
    11-19      6-15     13-19    3-20                    Beta
      20      16-20       20       -                     Gamma:
                                                         first extra line
                                                         second extra line

                30
`

function fakeExtractor(text: { layout?: string; raw?: string } = {}): Extractor {
  return (_pdf, mode) => Promise.resolve(mode === 'layout' ? text.layout ?? '' : text.raw ?? '')
}

const rolled = (name: string, dataDir: string, value: number) => rollTable(name, dataDir, new ScriptedDice([value])).result

test('context table writes one loadable table per context', async (t) => {
  const dir = tempFolder(t)
  const result = await importFlextale(PDF, dir, fakeExtractor({ layout: CONTEXT_TABLE }))

  assert.deepEqual([...result.written].sort(), [
    'quickstart/test-hall-a',
    'quickstart/test-hall-b',
    'quickstart/test-hall-c',
    'quickstart/test-hall-d',
  ])
  for (const name of result.written) assert.equal(loadTable(name, dir).dice, 'd20')
})

test('context columns map to their own ranges', async (t) => {
  const dir = tempFolder(t)
  await importFlextale(PDF, dir, fakeExtractor({ layout: CONTEXT_TABLE }))

  assert.ok(rolled('quickstart/test-hall-b', dir, 5).startsWith('Alpha'))
  assert.ok(rolled('quickstart/test-hall-b', dir, 6).startsWith('Beta'))
  assert.ok(rolled('quickstart/test-hall-d', dir, 20).startsWith('Beta'))
})

test('continuation lines join the outcome and page numbers do not', async (t) => {
  const dir = tempFolder(t)
  await importFlextale(PDF, dir, fakeExtractor({ layout: CONTEXT_TABLE }))

  assert.equal(rolled('quickstart/test-hall-a', dir, 20), 'Gamma: first extra line second extra line')
})

const SIDEBAR = `                                                 •   Hint C: for a loud night
                                                     when nobody sleeps
`

const TWO_PAGES = `FlexTable 1: QuickStart Test Attic

      A          B         C        D                         Outcome
    1-10       1-10      1-10     1-10                   A hatbox of 12
    11-20      11-20     11-20    11-20                  Owls:
                                                         feed them, then count to 12
                                                              71
${SIDEBAR}\f${SIDEBAR}
FlexTable 2: QuickStart Test Cellar

      A          B         C        D                         Outcome
    1-10       1-10      1-10     1-10                   Turnips
          72
\f    11-19      11-19     11-19    11-19                  Jam:
                                                         three jars
                                                              73
\f      20         20        20       20                   Mice
          74
\f${SIDEBAR}`

test('a row keeps its own lines and numbers, and drops the page number and the sidebars after it', async (t) => {
  const dir = tempFolder(t)
  await importFlextale(PDF, dir, fakeExtractor({ layout: TWO_PAGES }))

  assert.equal(rolled('quickstart/test-attic-a', dir, 1), 'A hatbox of 12')
  assert.equal(rolled('quickstart/test-attic-a', dir, 20), 'Owls: feed them, then count to 12')
})

test('a table that runs over page breaks is read whole, with no page number or sidebar', async (t) => {
  const dir = tempFolder(t)
  await importFlextale(PDF, dir, fakeExtractor({ layout: TWO_PAGES }))

  assert.deepEqual([1, 11, 20].map((value) => rolled('quickstart/test-cellar-a', dir, value)), ['Turnips', 'Jam: three jars', 'Mice'])
})

function systemRow(prefix: string, ...cells: string[]): string {
  let line = prefix.padEnd(48)
  for (const [k, cell] of cells.entries()) line = line.padEnd([48, 63, 72][k]!) + cell
  return line.trimEnd()
}

const SYSTEM_TABLE = [
  'FlexTable 2: QuickStart Test Check',
  '',
  systemRow('        A            B         C         D', 'Alpha-Sys', 'Beta', 'Gamma Sys'),
  systemRow('       1-9          1-10      1-20      1-20', '10', '7', '+3 on roll'),
  systemRow('', '12', '9'),
  systemRow('', '14', '11'),
  systemRow('       10-20         -         -         -', 'Easy:'),
  systemRow('', 'Roll again with no bonus.'),
  '',
].join('\n')

test('a line with one value for each system keeps their order when it is out of line with the header', async (t) => {
  const dir = tempFolder(t)
  const shifted = SYSTEM_TABLE.replace(systemRow('       1-9          1-10      1-20      1-20', '10', '7', '+3 on roll'), '       1-9          1-10      1-20      1-20   10  7  8')
  await importFlextale(PDF, dir, fakeExtractor({ layout: shifted }))

  const low = (system: string) => rolled(`quickstart/test-check-a-${system}`, dir, 3)
  assert.deepEqual(['alpha-sys', 'beta', 'gamma-sys'].map(low), ['10 / 12 / 14', '7 / 9 / 11', '8'])
})

test('system columns become one table per system', async (t) => {
  const dir = tempFolder(t)
  const result = await importFlextale(PDF, dir, fakeExtractor({ layout: SYSTEM_TABLE }))

  assert.ok(result.written.includes('quickstart/test-check-a-alpha-sys'))
  assert.ok(result.written.includes('quickstart/test-check-a-gamma-sys'))
  const low = (system: string) => rolled(`quickstart/test-check-a-${system}`, dir, 3)
  assert.equal(low('alpha-sys'), '10 / 12 / 14')
  assert.equal(low('beta'), '7 / 9 / 11')
  assert.equal(low('gamma-sys'), '+3 on roll')
})

test('textual band applies to every system', async (t) => {
  const dir = tempFolder(t)
  await importFlextale(PDF, dir, fakeExtractor({ layout: SYSTEM_TABLE }))

  for (const system of ['alpha-sys', 'beta', 'gamma-sys']) {
    assert.equal(rolled(`quickstart/test-check-a-${system}`, dir, 15), 'Easy: Roll again with no bonus.')
  }
})

const RAW = `Table 5: Simple AI Outcomes
D20 Outcome
01-12 Act One
13-19 Act Two
20 Act Three
Simple AI Targets
Table 6: Simple AI Targeting
D20 Outcome
01-10 Near
11-20 Far
Next section heading
`

test('simple ai tables come from the raw text', async (t) => {
  const dir = tempFolder(t)
  const result = await importFlextale(PDF, dir, fakeExtractor({ raw: RAW }))

  assert.deepEqual([...result.written].sort(), ['quickstart/simple-ai-action', 'quickstart/simple-ai-target'])
  assert.equal(rolled('quickstart/simple-ai-action', dir, 13), 'Act Two')
  assert.equal(rolled('quickstart/simple-ai-target', dir, 11), 'Far')
})

test('table with a gap is skipped and reported without a file', async (t) => {
  const dir = tempFolder(t)
  const raw = 'Table 6: Simple AI Targeting\nD20 Outcome\n01-10 Near\n12-20 Far\n'

  const result = await importFlextale(PDF, dir, fakeExtractor({ layout: CONTEXT_TABLE, raw }))

  assert.ok(Object.hasOwn(result.skipped, 'quickstart/simple-ai-target'))
  assert.ok(result.skipped['quickstart/simple-ai-target']!.includes('11'))
  assert.ok(!existsSync(join(dir, 'tables', 'quickstart', 'simple-ai-target.json')))
  assert.ok(result.written.includes('quickstart/test-hall-a'))
})

test('default output dir honors xdg data home', (t) => {
  const dir = tempFolder(t)
  assert.equal(defaultDataDir({ XDG_DATA_HOME: join(dir, 'xdg') }, join(dir, 'home')), join(dir, 'xdg', 'solo-rpg-toolkit', 'flextale'))
})

test('default output dir falls back to local share', (t) => {
  const dir = tempFolder(t)
  assert.equal(defaultDataDir({}, join(dir, 'home')), join(dir, 'home', '.local', 'share', 'solo-rpg-toolkit', 'flextale'))
})

interface Run {
  code: number
  out: string
  err: string
}

async function runMain(argv: string[], extract: Extractor, home: string, env: Record<string, string> = {}): Promise<Run> {
  const out: string[] = []
  const err: string[] = []
  const code = await main(argv, {
    extract, env, home, stdout: (line) => out.push(`${line}\n`), stderr: (line) => err.push(`${line}\n`),
  })
  return { code, out: out.join(''), err: err.join('') }
}

function emptyPdf(dir: string): string {
  const pdf = join(dir, 'book.pdf')
  writeFileSync(pdf, '')
  return pdf
}

test('main writes to the output argument and exits zero', async (t) => {
  const dir = tempFolder(t)
  const out = join(dir, 'out')

  const run = await runMain([emptyPdf(dir), out], fakeExtractor({ layout: CONTEXT_TABLE }), dir)

  assert.equal(run.code, 0)
  assert.equal(loadTable('quickstart/test-hall-a', out).dice, 'd20')
  assert.ok(run.out.includes('4 tables written'))
})

test('main uses the default folder when no output is given', async (t) => {
  const dir = tempFolder(t)

  await runMain([emptyPdf(dir)], fakeExtractor({ layout: CONTEXT_TABLE }), dir, { XDG_DATA_HOME: join(dir, 'xdg') })

  assert.ok(statSync(join(dir, 'xdg', 'solo-rpg-toolkit', 'flextale', 'tables', 'quickstart')).isDirectory())
})

test('main exits one and names the table when one is skipped', async (t) => {
  const dir = tempFolder(t)
  const raw = 'Table 6: Simple AI Targeting\nD20 Outcome\n01-10 Near\n12-20 Far\n'

  const run = await runMain([emptyPdf(dir), join(dir, 'out')], fakeExtractor({ raw }), dir)

  assert.equal(run.code, 1)
  assert.ok(run.err.includes('quickstart/simple-ai-target'))
})

test('main exits two when the pdf is missing', async (t) => {
  const dir = tempFolder(t)
  const run = await runMain([join(dir, 'none.pdf'), join(dir, 'out')], fakeExtractor(), dir)

  assert.equal(run.code, 2)
  assert.ok(run.err.includes('not found'))
})

test('main refuses an output folder inside a git work tree', async (t) => {
  const dir = tempFolder(t)
  const repo = join(dir, 'repo')
  mkdirSync(join(repo, '.git'), { recursive: true })

  const run = await runMain([emptyPdf(dir), join(repo, 'data')], fakeExtractor({ layout: CONTEXT_TABLE }), dir)

  assert.equal(run.code, 2)
  assert.ok(!existsSync(join(repo, 'data')))
  assert.ok(run.err.includes('git'))
})

for (const [argv, expected] of [
  [[], 'name the FlexTale PDF'],
  [['a.pdf', 'out', 'b.pdf'], "name one PDF and one output folder: remove 'b.pdf'"],
  [['a.pdf', '--overrides'], "Option '--overrides <value>' argument missing"],
] as const) {
  test(`a wrong command line prints the usage and an error, and exits 2 [${argv.join(' ')}]`, async (t) => {
    const run = await runMain([...argv], fakeExtractor(), tempFolder(t))

    assert.deepEqual([run.code, run.out], [2, ''])
    assert.equal(run.err, `usage: solo-flextale-import [-h] [--overrides FILE] pdf [out]\nerror: ${expected}\n`)
  })
}

const GAP_RAW = 'Table 6: Simple AI Targeting\nD20 Outcome\n01-10 Near\n12-20 Far\n'
const TARGET = 'quickstart/simple-ai-target'

/** The overrides of `table` with `ops`, read from JSON as `loadOverrides` reads them. */
function fix(ops: PyValue[], table = TARGET): Overrides {
  return parseOverrides(JSON.stringify({ [table]: ops }), 'overrides.json')
}

test('add op fills a gap so the table loads', async (t) => {
  const dir = tempFolder(t)
  const overrides = fix([{ op: 'add', min: 11, max: 11, result: 'Between' }])

  const result = await importFlextale(PDF, dir, fakeExtractor({ raw: GAP_RAW }), 23, 65, overrides)

  assert.deepEqual(Object.keys(result.skipped), [])
  assert.equal(rolled(TARGET, dir, 11), 'Between')
  assert.equal(rolled(TARGET, dir, 12), 'Far')
})

test('set op corrects an overlap and trims a result', async (t) => {
  const dir = tempFolder(t)
  const raw = 'Table 6: Simple AI Targeting\nD20 Outcome\n01-11 Near page 40\n11-20 Far\n'
  const overrides = fix([{ op: 'set', match: [1, 11], max: 10, result: 'Near' }])

  const result = await importFlextale(PDF, dir, fakeExtractor({ raw }), 23, 65, overrides)

  assert.deepEqual(Object.keys(result.skipped), [])
  assert.equal(rolled(TARGET, dir, 10), 'Near')
  assert.equal(rolled(TARGET, dir, 11), 'Far')
})

test('remove op drops a band', async (t) => {
  const dir = tempFolder(t)
  const raw = 'Table 6: Simple AI Targeting\nD20 Outcome\n01-20 Whole\n05-06 Stray\n'

  const result = await importFlextale(PDF, dir, fakeExtractor({ raw }), 23, 65, fix([{ op: 'remove', match: [5, 6] }]))

  assert.deepEqual(Object.keys(result.skipped), [])
  assert.equal(rolled(TARGET, dir, 5), 'Whole')
})

test('replace op swaps all bands and can create a missing table', async (t) => {
  const dir = tempFolder(t)
  const overrides = fix([{ op: 'replace', ranges: [{ min: 1, max: 20, result: 'Only' }] }], 'quickstart/never-parsed')

  const result = await importFlextale(PDF, dir, fakeExtractor(), 23, 65, overrides)

  assert.deepEqual(result.written, ['quickstart/never-parsed'])
  assert.equal(rolled('quickstart/never-parsed', dir, 7), 'Only')
})

test('override that leaves a table broken still reports it skipped', async (t) => {
  const dir = tempFolder(t)
  const overrides = fix([{ op: 'add', min: 11, max: 11, result: 'x' }, { op: 'add', min: 12, max: 12, result: 'y' }])

  const result = await importFlextale(PDF, dir, fakeExtractor({ raw: GAP_RAW }), 23, 65, overrides)

  assert.ok(Object.hasOwn(result.skipped, TARGET))
})

test('set that matches no band raises', async (t) => {
  const dir = tempFolder(t)
  await assert.rejects(
    importFlextale(PDF, dir, fakeExtractor({ raw: GAP_RAW }), 23, 65, fix([{ op: 'set', match: [3, 4], result: 'x' }])),
    (error) => error instanceof FlextaleImportError && error.message.includes('no band 3-4'),
  )
})

test('override for a table the import did not produce raises', async (t) => {
  const dir = tempFolder(t)
  const overrides = fix([{ op: 'add', min: 1, max: 1, result: 'x' }], 'quickstart/nope')
  await assert.rejects(
    importFlextale(PDF, dir, fakeExtractor({ raw: GAP_RAW }), 23, 65, overrides),
    (error) => error instanceof FlextaleImportError && error.message.includes('quickstart/nope'),
  )
})

test('unknown op raises', async (t) => {
  const dir = tempFolder(t)
  await assert.rejects(
    importFlextale(PDF, dir, fakeExtractor({ raw: GAP_RAW }), 23, 65, fix([{ op: 'frob' }])),
    (error) => error instanceof FlextaleImportError && error.message.includes('unknown op'),
  )
})

test('load overrides rejects bad json and wrong shape', (t) => {
  const bad = join(tempFolder(t), 'o.json')
  writeFileSync(bad, '{nope')
  assert.throws(() => loadOverrides(bad), (error) => error instanceof FlextaleImportError && error.message.includes('not valid JSON'))
  writeFileSync(bad, '[]')
  assert.throws(() => loadOverrides(bad), (error) => error instanceof FlextaleImportError && error.message.includes('object'))
})

async function runWithOverrides(t: TestContext, extra: string[], overridesText?: string): Promise<Run & { outDir: string; dir: string }> {
  const dir = tempFolder(t)
  const pdf = emptyPdf(dir)
  const outDir = join(dir, 'out')
  if (overridesText !== undefined) {
    mkdirSync(outDir)
    writeFileSync(join(outDir, 'overrides.json'), overridesText)
  }
  return { ...(await runMain([pdf, outDir, ...extra], fakeExtractor({ raw: GAP_RAW }), dir)), outDir, dir }
}

const FIX_TEXT = pyDumps(fix([{ op: 'add', min: 11, max: 11, result: 'Between' }]).tables)

test('main applies overrides json from the output folder', async (t) => {
  const run = await runWithOverrides(t, [], FIX_TEXT)

  assert.equal(run.code, 0)
  assert.equal(rolled(TARGET, run.outDir, 11), 'Between')
})

test('main overrides flag names a file elsewhere', async (t) => {
  const elsewhere = join(tempFolder(t), 'mine.json')
  writeFileSync(elsewhere, FIX_TEXT)

  const run = await runWithOverrides(t, ['--overrides', elsewhere])

  assert.equal(run.code, 0)
})

test('main exits two when the named overrides file is missing', async (t) => {
  const run = await runWithOverrides(t, ['--overrides', join(tempFolder(t), 'none.json')])

  assert.equal(run.code, 2)
  assert.ok(run.err.includes('none.json'))
})

test('main exits two on a bad override op', async (t) => {
  const run = await runWithOverrides(t, [], pyDumps(fix([{ op: 'frob' }]).tables))

  assert.equal(run.code, 2)
  assert.ok(run.err.includes('unknown op'))
})

const MALFORMED: [string, string][] = [
  ['[{"op": "replace", "ranges": [5]}]', 'band 5 is not an object'],
  ['[{"op": "replace", "ranges": 5}]', "'ranges' must be a list"],
  ['[{"op": "replace", "ranges": [{"min": 1, "result": "x"}]}]', `band {"min":1,"result":"x"} has no "max"`],
  ['[{"op": "add", "min": 1, "max": "x", "result": "x"}]', "'max' must be a whole number, not \"x\""],
]

for (const [ops, message] of MALFORMED) {
  test(`main exits two on a malformed override [${ops}]`, async (t) => {
    const run = await runWithOverrides(t, [], `{"${TARGET}": ${ops}}`)

    assert.deepEqual([run.code, run.err.trim()], [2, `error: override for ${TARGET}: ${message}`])
  })
}

test('main exits two on an overrides file that is not UTF-8', async (t) => {
  const file = join(tempFolder(t), 'mine.json')
  writeFileSync(file, Buffer.from([0x7b, 0xff, 0x7d]))

  const run = await runWithOverrides(t, ['--overrides', file])

  assert.deepEqual([run.code, run.err.trim()], [2, `error: cannot read overrides file ${file}: it is not UTF-8 text`])
})

const COIN_LAYOUT = `FlexTable 3: QuickStart Treasure Low Coin

      A          B         C        D       OSR
    1-10       1-20      1-20     1-20      1d4 gp / 2d4 gp / 3d4 gp
    11-20        -         -        -       1d6 gp / 2d6 gp / 3d6 gp / 4d6 x 2 gp
`
const COIN_TABLE = 'quickstart/treasure-low-coin-a-osr'

function coinImport(dir: string, overrides: Overrides | null = null) {
  return importFlextale(PDF, dir, fakeExtractor({ layout: COIN_LAYOUT }), 23, 65, overrides)
}

test('a coin row with no amount for some level band is kept and flagged', async (t) => {
  const result = await coinImport(tempFolder(t))

  assert.ok(result.written.includes(COIN_TABLE))
  assert.deepEqual(result.flagged[COIN_TABLE], ['1-10'])
})

test('a coin row with an amount for each level band is not flagged', async (t) => {
  const ok = '1d4 gp / 2d4 gp / 3d4 gp / 4d4 gp'
  const overrides = fix([{ op: 'set', match: [1, 10], result: ok }], COIN_TABLE)

  assert.ok(!Object.hasOwn((await coinImport(tempFolder(t), overrides)).flagged, COIN_TABLE))
})

test('a coin row that every treasure table can hold needs no amount', async (t) => {
  const special = ['Contact Poison: reroll', 'No treasure', 'Additional Treasure: reroll twice', 'Favorable Treasure: reroll twice']
  for (const result of special) {
    const overrides = fix([{ op: 'set', match: [1, 10], result }], COIN_TABLE)

    assert.ok(!Object.hasOwn((await coinImport(tempFolder(t), overrides)).flagged, COIN_TABLE), result)
  }
})

test('main warns about a flagged coin row but exits zero', async (t) => {
  const dir = tempFolder(t)

  const run = await runMain([emptyPdf(dir), join(dir, 'out')], fakeExtractor({ layout: COIN_LAYOUT }), dir)

  assert.equal(run.code, 0)
  assert.equal(run.err.split('\n')[0], `warning ${COIN_TABLE}: rows 1-10 do not hold a coin amount for each level band; add a 'set' override to fix the result`)
})

test('main skips a table whose override gives a float max, as Python does', async (t) => {
  const text = `{"${TARGET}": [{"op": "add", "min": 11, "max": 11.0, "result": "Between"}]}`

  const run = await runWithOverrides(t, [], text)

  assert.equal(run.code, 1)
  assert.ok(run.err.includes(`skipped ${TARGET}: `))
  assert.ok(run.err.includes('range min/max must be ints'))
})

test('a float in a match or an op prints as Python prints it', async (t) => {
  const dir = tempFolder(t)
  const unmatched = parseOverrides(`{"${TARGET}": [{"op": "set", "match": [3.0, 4], "result": "x"}]}`, 'o.json')
  await assert.rejects(
    importFlextale(PDF, dir, fakeExtractor({ raw: GAP_RAW }), 23, 65, unmatched),
    (error) => error instanceof FlextaleImportError && error.message.endsWith('no band 3.0-4 to match'),
  )
  const unknown = parseOverrides(`{"${TARGET}": [{"op": 1.0}]}`, 'o.json')
  await assert.rejects(
    importFlextale(PDF, dir, fakeExtractor({ raw: GAP_RAW }), 23, 65, unknown),
    (error) => error instanceof FlextaleImportError && error.message.endsWith('unknown op 1.0'),
  )
})

/** A fake `pdftotext` in a temp folder that prints `bytes` to standard output or, with `code`, to standard error. */
function fakeTool(t: TestContext, bytes: string, code = 0): string {
  const tool = join(tempFolder(t), 'pdftotext')
  const stream = code ? '>&2' : ''
  writeFileSync(tool, `#!/bin/sh\nprintf '${bytes}' ${stream}\nexit ${code}\n`, { mode: 0o755 })
  return tool
}

test('pdftotext output that is not UTF-8 rejects with a UnicodeDecodeError', async (t) => {
  const extract = pdftotextExtractor(fakeTool(t, '\\377\\376'))

  await assert.rejects(extract(PDF, 'layout', 1, 2), UnicodeDecodeError)
})

test('pdftotext errors that are not UTF-8 reject with a UnicodeDecodeError', async (t) => {
  const extract = pdftotextExtractor(fakeTool(t, '\\377\\376', 1))

  await assert.rejects(extract(PDF, 'layout', 1, 2), UnicodeDecodeError)
})

test('pdftotext output reads with universal newlines', async (t) => {
  const extract = pdftotextExtractor(fakeTool(t, 'a\\r\\nb\\rc'))

  assert.equal(await extract(PDF, 'layout', 1, 2), 'a\nb\nc')
})
