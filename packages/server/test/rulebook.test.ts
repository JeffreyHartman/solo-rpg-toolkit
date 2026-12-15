/**
 * Tests for `Engine.rulePage` and `section` of `src/rulebook.ts`: the section of a rule's text that the rules library
 * holds (ADR 0008). Ported from `tests/test_harness_rulebook.py`, with `section` also checked against the values that
 * the Python harness computed (`test/data/rulebook-values.json`).
 *
 * Every rule file here is synthetic text that the test writes.
 */
import assert from 'node:assert/strict'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { PageNotFoundError } from '../src/errors.ts'
import { pyDict } from '../src/python.ts'
import type { PluginFactory } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import { section } from '../src/rulebook.ts'
import type { RuleSpecData } from '../src/rules.ts'
import { makeCampaign, reopen, RULEBOOK_VALUES, tempFolder, testPlugin } from './fixtures.ts'

const SECTIONS = RULEBOOK_VALUES.sections as [string, string, string | null, string | null][]

for (const [i, [text, heading, pages, want]] of SECTIONS.entries()) {
  test(`section finds the text that Python finds [${i}]`, () => {
    assert.equal(section(text, heading, pages), want, JSON.stringify([text, heading, pages]))
  })
}

const FAKE_BOOK = `# Fake Rules

Front matter of the fake book.

## Pushing On

A synthetic rule: roll a d6 to keep going.

### Pushing Hard

A sub-rule that belongs to Pushing On.

## Resting

A section that the citation does not name.
`

const NO_TEXT = 'No local text. See the book.'

function writeLibrary(root: string, files: Record<string, string>): string {
  mkdirSync(root, { recursive: true })
  for (const [name, text] of Object.entries(files)) {
    const path = join(root, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  return root
}

function engineWith(temp: string, rulesDir: string | null, plugins = ['fake'], factories: Record<string, PluginFactory> = {}): Engine {
  const root = makeCampaign(join(temp, 'c'), { plugins, party: [{ name: 'Wren' }] })
  return reopen(root, new ScriptedDice([]), factories, rulesDir)
}

test('a rule page holds only the section that the rule names', (t) => {
  const temp = tempFolder(t)
  const library = writeLibrary(join(temp, 'rules'), { 'fake/fake.md': FAKE_BOOK })

  const page = engineWith(temp, library).rulePage('fake.push')

  assert.equal(
    page.text,
    '## Pushing On\n\nA synthetic rule: roll a d6 to keep going.\n\n### Pushing Hard\n\nA sub-rule that belongs to Pushing On.',
  )
  assert.deepEqual([page.source, page.key, page.book, page.section, page.pages], ['rule', 'fake.push', 'Fake Rules', 'Pushing On', '3'])
  assert.ok(!('message' in page))
})

test('a heading inside a code fence does not start or end the section', (t) => {
  const temp = tempFolder(t)
  const text = '```\n## Pushing On\n```\n\n## Pushing On\n\n```\n## Not a heading\n```\nStill the rule.\n\n## Next\n'
  const library = writeLibrary(join(temp, 'rules'), { 'fake/fake.md': text })

  const page = engineWith(temp, library).rulePage('fake.push')

  assert.equal(page.text, '## Pushing On\n\n```\n## Not a heading\n```\nStill the rule.')
})

const NO_TEXT_LIBRARIES: [string, Record<string, string>][] = [
  ['empty library', {}],
  ['file missing', { 'fake/other.md': FAKE_BOOK }],
  ['heading missing', { 'fake/fake.md': '# Fake Rules\n\n## Resting\n\nNo pushing here.\n' }],
  ['file outside the plugin folder', { 'fake.md': FAKE_BOOK }],
]

for (const [id, files] of NO_TEXT_LIBRARIES) {
  test(`with no local text the page names the book section and pages with the message [${id}]`, (t) => {
    const temp = tempFolder(t)
    const library = writeLibrary(join(temp, 'rules'), files)

    const page = engineWith(temp, library).rulePage('fake.push')

    assert.equal(page.text, null)
    assert.equal(page.message, NO_TEXT)
    assert.deepEqual([page.book, page.section, page.pages], ['Fake Rules', 'Pushing On', '3'])
  })
}

test('with no rules library at all every book rule has no local text', (t) => {
  const page = engineWith(tempFolder(t), null).rulePage('fake.push')

  assert.equal(page.text, null)
  assert.equal(page.message, NO_TEXT)
})

test('a page with no local text names the folder where the plugin text goes', (t) => {
  const temp = tempFolder(t)
  const library = writeLibrary(join(temp, 'rules'), {})

  const page = engineWith(temp, library).rulePage('fake.push')

  assert.equal(page.folder, join(library, 'fake'))
})

test('a page with local text has no folder', (t) => {
  const temp = tempFolder(t)
  const library = writeLibrary(join(temp, 'rules'), { 'fake/fake.md': FAKE_BOOK })

  assert.ok(!('folder' in engineWith(temp, library).rulePage('fake.push')))
})

/** A generator whose rule files point out of its folder in the rules library. */
function escapingPlugin(absolute: string): PluginFactory {
  const rule: RuleSpecData = { book: 'Test Book', section: 'Secret', pages: '1', heading: 'Secret' }
  return () => testPlugin('escaping', 'module', (registry) => {
    registry.addRules(pyDict([
      ['escaping.up', pyDict(Object.entries({ ...rule, file: '../fake/fake.md' }))],
      ['escaping.out', pyDict(Object.entries({ ...rule, file: '../../secret.md' }))],
      ['escaping.absolute', pyDict(Object.entries({ ...rule, file: absolute }))],
    ]))
  })
}

for (const key of ['escaping.up', 'escaping.out', 'escaping.absolute']) {
  test(`a rule file outside the plugin folder of the library is never read [${key}]`, (t) => {
    const temp = tempFolder(t)
    const library = writeLibrary(join(temp, 'rules'), { 'fake/fake.md': "## Secret\n\nAnother plugin's text.\n" })
    writeFileSync(join(temp, 'secret.md'), "# Secret\n\nThe Referee's plans.\n")
    const engine = engineWith(temp, library, ['fake', 'escaping'], { escaping: escapingPlugin(join(temp, 'secret.md')) })

    const page = engine.rulePage(key)

    assert.equal(page.text, null)
    assert.equal(page.message, NO_TEXT)
  })
}

test('a rule file that links out of the library is never read', (t) => {
  const temp = tempFolder(t)
  writeFileSync(join(temp, 'secret.md'), "## Pushing On\n\nThe Referee's plans.\n")
  const library = writeLibrary(join(temp, 'rules'), {})
  mkdirSync(join(library, 'fake'))
  symlinkSync(join(temp, 'secret.md'), join(library, 'fake', 'fake.md'))

  const page = engineWith(temp, library).rulePage('fake.push')

  assert.equal(page.text, null)
})

/** A module whose rule `bundled.push` reads its text from its own folder `textDir` (ADR 0020). */
function bundledPlugin(textDir: string): PluginFactory {
  const rule: RuleSpecData = { book: 'Open Book', section: 'Pushing On', pages: '3', file: 'open.md', heading: 'Pushing On' }
  return () => testPlugin('bundled', 'module', (registry) => {
    registry.addRules(pyDict([['bundled.push', pyDict(Object.entries(rule))]]), textDir)
  })
}

test('a rule with bundled text reads it from the plugin folder, with no rules library', (t) => {
  const temp = tempFolder(t)
  const text = writeLibrary(join(temp, 'plugin-text'), { 'open.md': '# Open Book\n\n## Pushing On\n\nShipped text.\n' })

  const page = engineWith(temp, null, ['fake', 'bundled'], { bundled: bundledPlugin(text) }).rulePage('bundled.push')

  assert.equal(page.text, '## Pushing On\n\nShipped text.')
})

test('a rule with bundled text ignores the rules library, and names no library folder when its text is missing', (t) => {
  const temp = tempFolder(t)
  const text = writeLibrary(join(temp, 'plugin-text'), {})
  const library = writeLibrary(join(temp, 'rules'), { 'bundled/open.md': '## Pushing On\n\nA local copy.\n' })

  const page = engineWith(temp, library, ['fake', 'bundled'], { bundled: bundledPlugin(text) }).rulePage('bundled.push')

  assert.equal(page.text, null)
  assert.equal(page.message, NO_TEXT)
  assert.ok(!('folder' in page))
})

test('a toolkit procedure shows its about text and the book rules that it uses', (t) => {
  const engine = engineWith(tempFolder(t), null, ['ose'])

  const page = engine.rulePage('ose.wandering_check')

  assert.equal(page.pages, null)
  assert.ok(page.text!.startsWith('Every few dungeon turns'))
  assert.deepEqual(page.uses, [{
    rule: 'ose.wandering_monsters', book: engine.rulePage('ose.wandering_monsters').book, section: 'Wandering Monsters', pages: '13',
  }])
  assert.ok(!('message' in page))
})

test('an unknown rule key is refused', (t) => {
  assert.throws(
    () => engineWith(tempFolder(t), null).rulePage('fake.nothing'),
    (e: unknown) => e instanceof PageNotFoundError && e.message.includes("no rule 'fake.nothing'"),
  )
})

const REPEATED = `# Hazards

## Wandering Monsters

Early text.

<!-- page 13 -->

## Wandering Monsters

Cited text.

## Next

Other.
`

test('a repeated heading resolves to the one on the cited page', () => {
  assert.equal(section(REPEATED, 'Wandering Monsters', '13'), '## Wandering Monsters\n\nCited text.')
})

test('a page range matches any page in it', () => {
  assert.equal(section(REPEATED, 'Wandering Monsters', '12-14'), '## Wandering Monsters\n\nCited text.')
})

test('a cited page with no such heading falls back to the first match', () => {
  assert.equal(section(REPEATED, 'Wandering Monsters', '40'), '## Wandering Monsters\n\nEarly text.')
})

test('text with no page markers resolves to the first match', () => {
  const plain = REPEATED.replace('<!-- page 13 -->\n\n', '')
  assert.equal(section(plain, 'Wandering Monsters', '13'), '## Wandering Monsters\n\nEarly text.')
})

test('page markers are not part of the section text', () => {
  assert.notEqual(section(REPEATED, 'Hazards'), null)
  assert.ok(!section(REPEATED, 'Hazards')!.includes('<!--'))
})
