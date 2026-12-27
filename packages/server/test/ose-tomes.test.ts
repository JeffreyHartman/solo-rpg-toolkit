/**
 * Tests for the OSE tomes (#117): recognition of the Advanced Player's Tome and the Classic Fantasy Rules Tome, their
 * import as their own files, the lookup of a rule in a tome when its booklet is not imported, and the tome citation.
 *
 * Every PDF here is synthetic pdftohtml XML from `ose-fakes.ts`.
 */
import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { importBook, main } from '../src/ose-import/cli.ts'
import { OseImporter, TOMES_ROW } from '../src/ose-import/importer.ts'
import { ScriptedDice } from '../src/rng.ts'
import { parsePdftohtml } from '../src/ose-import/layout.ts'
import { ADVENTURES as ADVENTURES_SPEC, CLASSIC_RULES_TOME, PLAYERS_TOME, recognise, RefusedBookError, UnsupportedBookError } from '../src/ose-import/spec.ts'
import { makeCampaign, reopen, tempFolder, refused } from './fixtures.ts'
import { bookletOf, document, H1, H2, text, tomeOf } from './ose-fakes.ts'

const RULES_TOME = 'Old-School Essentials Classic Fantasy: Rules Tome'
const PLAYERS = "Old-School Essentials Advanced Fantasy: Player's Tome"
const ADVENTURES = 'Old-School Essentials Classic Fantasy: Adventures'

/** Synthetic text in the layout of the Adventuring part of a tome or the Adventures booklet, starting on `first`. */
function adventuring(first: number, tag: string): string {
  return [
    `<!-- page ${first} -->`, '# Hazards and Challenges', '## Wandering Monsters', `Hazard wanderers of ${tag}.`,
    `<!-- page ${first + 1} -->`, '# Dungeon Adventuring', '## Doors', `Doors of ${tag}.`,
    `<!-- page ${first + 2} -->`, '## Wandering Monsters', `Dungeon wanderers of ${tag}.`, '## Searching', `Searching of ${tag}.`,
    `<!-- page ${first + 3} -->`, '# Encounters', '## Initiative', `Encounter initiative of ${tag}.`,
    `<!-- page ${first + 4} -->`, '# Combat', '## Initiative', `Combat initiative of ${tag},`,
    `<!-- page ${first + 5} -->`, `which goes on to the next page of ${tag}.`, '## Attack Rolls', `Attacks of ${tag}.`,
  ].join('\n\n') + '\n'
}

function engineWithTomes(t: TestContext, files: Record<string, string>): Engine {
  const temp = tempFolder(t)
  const library = join(temp, 'rules')
  mkdirSync(join(library, 'ose'), { recursive: true })
  for (const [name, text] of Object.entries(files)) writeFileSync(join(library, 'ose', name), text)
  return reopen(makeCampaign(join(temp, 'c'), { plugins: ['ose'] }), new ScriptedDice([]), {}, library)
}

for (const spec of [PLAYERS_TOME, CLASSIC_RULES_TOME]) {
  test(`a tome is recognised from its cover, its contents and its page count [${spec.file}]`, () => {
    assert.equal(recognise(parsePdftohtml(bookletOf(spec))), spec)
  })

  test(`a tome with another page count is refused as another printing [${spec.file}]`, () => {
    const count = spec.pageCount + 1
    assert.throws(() => recognise(parsePdftohtml(bookletOf(spec, [], { count }))),
      refused(RefusedBookError, `${count} pages, expected ${spec.pageCount}: another printing`))
  })
}

test('the two tomes write their own files', () => {
  assert.deepEqual([PLAYERS_TOME.file, CLASSIC_RULES_TOME.file], ['players-tome.md', 'rules-tome.md'])
})

for (const cover of ['Referee’s Tome A D V A N C E D', "Referee's Tome"]) {
  test(`the Referee's Tome is skipped as not supported yet [${cover}]`, () => {
    const xml = bookletOf(PLAYERS_TOME, [], { count: 300, cover })
    assert.throws(() => recognise(parsePdftohtml(xml)), (error) =>
      error instanceof UnsupportedBookError && error.message === "Advanced Referee's Tome: not supported yet: no test copy")
  })
}

test('with only the Rules Tome imported a rule shows the tome text, title and page', (t) => {
  const page = engineWithTomes(t, { 'rules-tome.md': adventuring(119, 'the rules tome') }).rulePage('ose.doors')

  assert.equal(page.text, '## Doors\n\nDoors of the rules tome.')
  assert.deepEqual([page.book, page.section, page.pages], [RULES_TOME, 'Doors', '120'])
})

test("with only the Player's Tome imported a rule shows the Player's Tome text", (t) => {
  const page = engineWithTomes(t, { 'players-tome.md': adventuring(220, 'the players tome') }).rulePage('ose.searching')

  assert.equal(page.text, "## Searching\n\nSearching of the players tome.")
  assert.deepEqual([page.book, page.pages], [PLAYERS, '222'])
})

test('with the booklet and a tome both imported the panel uses the booklet text', (t) => {
  const engine = engineWithTomes(t, { 'adventures.md': adventuring(11, 'the booklet'), 'rules-tome.md': adventuring(117, 'the rules tome') })

  const page = engine.rulePage('ose.doors')

  assert.equal(page.text, '## Doors\n\nDoors of the booklet.')
  assert.deepEqual([page.book, page.pages], [ADVENTURES, '12'])
})

test('a section that runs onto the next page cites both tome pages', (t) => {
  const page = engineWithTomes(t, { 'rules-tome.md': adventuring(128, 'the rules tome') }).rulePage('ose.initiative')

  assert.deepEqual([page.book, page.pages], [RULES_TOME, '132-133'])
})

const REPEATED: [key: string, wanted: string][] = [
  ['ose.wandering_monsters', 'Dungeon wanderers'],
  ['ose.initiative', 'Combat initiative'],
]
const SOURCES: [file: string, first: number][] = [['adventures.md', 11], ['rules-tome.md', 117], ['players-tome.md', 221]]

for (const [key, wanted] of REPEATED) {
  for (const [file, first] of SOURCES) {
    test(`a repeated heading opens the cited section [${key} from ${file}]`, (t) => {
      const page = engineWithTomes(t, { [file]: adventuring(first, file) }).rulePage(key)

      assert.ok(page.text!.includes(`${wanted} of ${file}`), page.text!)
    })
  }
}

test("the Player's Tome gives Creating a Character from its basic method", (t) => {
  const text = '<!-- page 16 -->\n\n# Creating a Character: Basic Method\n\nRoll 3d6 for each score.\n\n<!-- page 18 -->\n\n# Creating a Character: Advanced Method\n\nOther text.\n'

  const page = engineWithTomes(t, { 'players-tome.md': text }).rulePage('ose.creating_a_character')

  assert.equal(page.text, '# Creating a Character: Basic Method\n\nRoll 3d6 for each score.')
  assert.deepEqual([page.book, page.section, page.pages], [PLAYERS, 'Creating a Character', '16'])
})

/** The Dungeon Adventuring part of a tome page: three of the sections that the rule index cites. */
const DUNGEON = [
  text(30, 36, '<b>Dungeon Adventuring</b>', H1), text(100, 36, '<b>Doors</b>', H2), text(130, 36, 'Synthetic doors.'),
  text(160, 36, '<b>Wandering Monsters</b>', H2), text(190, 36, 'Synthetic wanderers.'),
  text(220, 36, '<b>Searching</b>', H2), text(250, 36, 'Synthetic searching.'),
]
const ELSEWHERE = [
  'ose.creating_a_character', 'ose.thief_skills', 'ose.buying_equipment', 'ose.gaining_levels', 'ose.ability_checks', 'ose.damage', 'ose.natural_healing',
  'ose.saving_throws', 'ose.encounters', 'ose.surprise', 'ose.encounter_distance', 'ose.monster_reactions', 'ose.evasion', 'ose.initiative',
  'ose.attack_rolls', 'ose.ascending_ac',
]
/** The rule that only the Rules Tome holds. */
const RULES_TOME_ONLY = 'ose.awarding_xp'

for (const [spec, elsewhere] of [[PLAYERS_TOME, ELSEWHERE], [CLASSIC_RULES_TOME, [...ELSEWHERE, RULES_TOME_ONLY]]] as const) {
  test(`a tome import writes its own file and reports the sections it holds and lacks [${spec.file}]`, async (t) => {
    const tmp = tempFolder(t)

    const report = await importBook('tome.pdf', tmp, () => tomeOf(spec, DUNGEON))

    assert.deepEqual(readdirSync(join(tmp, 'ose')), [spec.file])
    assert.ok(readFileSync(join(tmp, 'ose', spec.file), 'utf8').startsWith('<!-- page 12 -->\n\n# Dungeon Adventuring'))
    assert.deepEqual(report.found, ['ose.doors', 'ose.searching', 'ose.wandering_monsters'])
    assert.deepEqual(report.missing, elsewhere)
  })
}

test('the command counts each rule once when a booklet and a tome both hold it', async (t) => {
  const tmp = tempFolder(t)
  mkdirSync(join(tmp, 'books'))
  const docs: Record<string, string> = { 'adventures.pdf': bookletOf(ADVENTURES_SPEC, DUNGEON), 'tome.pdf': tomeOf(CLASSIC_RULES_TOME, DUNGEON) }
  for (const name of Object.keys(docs)) writeFileSync(join(tmp, 'books', name), '')
  const out: string[] = []

  const code = await main([join(tmp, 'books'), '--out', join(tmp, 'lib')], {
    extract: (pdf) => docs[pdf.split('/').at(-1)!]!, env: {}, home: '/nonexistent-home', stdout: (line) => out.push(line), stderr: () => {},
  })

  assert.equal(code, 0)
  assert.ok(out.includes('rules-tome.md: Found 3 of 20 rule index sections, written to ' + join(tmp, 'lib', 'ose', 'rules-tome.md')), out.join('\n'))
  assert.equal(out.at(-1), `Found 3 of 20 rule index sections in 2 files; missing: ${[...ELSEWHERE, RULES_TOME_ONLY].join(', ')}`)
})

/** The tomes row of the Books screen over fake PDFs, each an empty file whose name picks its synthetic XML. */
function tomesRow(tmp: string): { row: OseImporter; pdfs: string[] } {
  const docs: Record<string, string> = {
    'players.pdf': tomeOf(PLAYERS_TOME, DUNGEON),
    'rules.pdf': tomeOf(CLASSIC_RULES_TOME, DUNGEON),
    'referee.pdf': bookletOf(PLAYERS_TOME, [], { count: 300, cover: 'Referee’s Tome A D V A N C E D' }),
    'adventures.pdf': bookletOf(ADVENTURES_SPEC),
  }
  const xml = (pdf: string): string => docs[pdf.split('/').at(-1)!]!
  const pages = (pdf: string): string[] => xml(pdf).split('<page ').slice(1).map((p) => `<page ${p.replace('</pdf2xml>', '')}`)
  mkdirSync(join(tmp, 'pdfs'))
  for (const name of Object.keys(docs)) writeFileSync(join(tmp, 'pdfs', name), '')
  const row = new OseImporter(TOMES_ROW, [CLASSIC_RULES_TOME, PLAYERS_TOME], join(tmp, 'rules'), xml,
    (pdf, last) => document(...pages(pdf).slice(0, last)), (pdf) => pages(pdf).length)
  return { row, pdfs: Object.keys(docs).map((name) => join(tmp, 'pdfs', name)) }
}

const ignore = (): void => {}

test("the tomes row finds both tomes and lists the Referee's Tome as skipped, not refused", async (t) => {
  const { row, pdfs } = tomesRow(tempFolder(t))

  const detection = await row.detect(pdfs, ignore)

  assert.deepEqual(detection.found.map((f) => f.book), [PLAYERS, RULES_TOME])
  assert.deepEqual(detection.skipped, ["referee.pdf: Advanced Referee's Tome: not supported yet: no test copy"])
  assert.deepEqual(detection.refused, [])
  assert.deepEqual(detection.unrecognised.map((pdf) => pdf.split('/').at(-1)), ['adventures.pdf'])
})

test('the tomes row imports a tome and reports its sections', async (t) => {
  const { row, pdfs } = tomesRow(tempFolder(t))
  const detection = await row.detect([pdfs[0]!], ignore)

  const report = await row.run(detection.found, ignore)

  assert.ok(report.lines[0]!.startsWith(`${PLAYERS}: found 3 of 19 rule index sections, written to `), report.lines[0])
  assert.ok(report.lines[0]!.endsWith(`; missing: ${ELSEWHERE.join(', ')}`))
})

test('the tomes row says which tomes the player has', async (t) => {
  const { row, pdfs } = tomesRow(tempFolder(t))
  assert.deepEqual(row.status().books, [])

  await row.run((await row.detect([pdfs[0]!], ignore)).found, ignore)

  assert.deepEqual([row.status().have, row.status().total, row.status().books], [1, 2, [PLAYERS]])
})
