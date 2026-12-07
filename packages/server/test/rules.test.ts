/**
 * Tests for `parseRules` through `Registry.addRules`, and `Registry.checkCitations` through `buildRegistry`, ported
 * from `tests/test_harness_rules.py`.
 *
 * The card citation tests come with #154 and #159, and the tests of the shipped plugins' citations with #155 and #157.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PluginError } from '../src/errors.ts'
import { pyDict, type PyValue } from '../src/python.ts'
import { buildRegistry, Registry } from '../src/registry.ts'
import type { RuleSpecData } from '../src/rules.ts'
import type { Event } from '../src/state.ts'
import { bareEngine, TEST_RULES, testPlugin } from './fixtures.ts'

const TOSS: RuleSpecData = { book: 'Test Book', section: 'Tossing', pages: '7-8', file: 'test.md', heading: 'Tossing' }

const refused = (message: string) => (e: unknown) => e instanceof PluginError && e.message.includes(message)

const BAD_SPECS: [string, Record<string, PyValue>, string][] = [
  ['spec0-unknown keys', { book: 'B', section: 'S', pages: '1', file: 'b.md', heading: 'S', text: 'words' }, 'unknown keys'],
  ['spec1-needs a book', { section: 'S', pages: '1', file: 'b.md', heading: 'S' }, 'needs a book'],
  ['spec2-file and the heading', { book: 'B', section: 'S', pages: '1' }, 'file and the heading'],
  ['spec3-about text', { book: 'B', section: 'S', pages: null }, 'about text'],
  ['spec4-pages must be a string', { book: 'B', section: 'S', pages: 12, file: 'b.md', heading: 'S' }, 'pages must be a string'],
]

for (const [id, spec, message] of BAD_SPECS) {
  test(`a rule index refuses a spec with book text or without a place to find the rule [${id}]`, () => {
    assert.throws(() => new Registry().addRules(pyDict([['test.bad', spec]])), refused(message))
  })
}

test('a rule index refuses a key twice', () => {
  const registry = new Registry()
  registry.addRules(pyDict([['test.toss', TOSS]]))

  assert.throws(() => registry.addRules(pyDict([['test.toss', TOSS]])), refused('already in the rule index'))
})

const dangling = () => testPlugin('dangling', 'generator', (registry) => {
  registry.addOutcomes('drip', [{ id: 'wet', label: 'Wet', tone: 'bad' }], 'test.nowhere')
})

test('the registry refuses a plugin that cites a key that no rule index holds', () => {
  assert.throws(() => buildRegistry(['dangling'], { dangling }), refused("'drip' cites rule 'test.nowhere'"))
})

test('a card cites a rule or a procedure such as constructor only when the index holds it', (t) => {
  const cards: Event[] = [
    { type: 'mechanics', procedure: 'push', outcome: 'a', rule: 'constructor', text: 'x' },
    { type: 'mechanics', procedure: 'constructor', outcome: 'a', text: 'x' },
  ]
  const engine = bareEngine(t, {}, (registry) => {
    registry.addRules(TEST_RULES)
    registry.addOutcomes('push', [{ id: 'a', label: 'A', tone: 'good' }], 'test.rule')
    registry.addOutcomes('constructor', [{ id: 'a', label: 'A', tone: 'good' }])
    registry.addCommand('card', (_state, command) => [cards[command.n as number]!])
  })

  assert.throws(() => engine.act({ type: 'card', n: 0 }), new PluginError("the card of 'push' cites rule 'constructor', which no rule index holds"))
  assert.throws(() => engine.act({ type: 'card', n: 1 }), new PluginError("the card of 'constructor' cites no rule, and 'constructor' registers none"))
})
