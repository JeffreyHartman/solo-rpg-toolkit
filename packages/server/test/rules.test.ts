/**
 * Tests for `citeCards` through `Engine.act`, `parseRules` through `Registry.addRules`, and `Registry.checkCitations`
 * through `buildRegistry`, ported from `tests/test_harness_rules.py`.
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { PluginError } from '../src/errors.ts'
import { pyDict, type PyValue } from '../src/python.ts'
import { buildRegistry, PLAYER, Registry, type CommandHandler } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { RuleSpecData } from '../src/rules.ts'
import type { Event } from '../src/state.ts'
import type { Citation, InputSpec } from '@solo-rpg/shared/protocol'
import { bareEngine, BUILTIN_PLUGINS, makeCampaign, OSE_DATA_DIR, reopen, tempFolder, testPlugin, testRules, one } from './fixtures.ts'

const TOSS: RuleSpecData = { book: 'Test Book', section: 'Tossing', pages: '7-8', file: 'test.md', heading: 'Tossing' }

const refused = (message: string) => (e: unknown) => e instanceof PluginError && e.message.includes(message)

const WREN = { name: 'Wren', grit: { value: 3, max: 5 } }

test('the fake ruleset card cites its rule with book section and pages', (t) => {
  const engine = bareEngine(t, { plugins: ['fake'], party: [WREN], dice: new ScriptedDice([4]) })

  const card = one(engine.act({ type: 'procedure', name: 'fake.push', inputs: { member: 'c1' } }))

  assert.deepEqual(card.cite, { rule: 'fake.push', book: 'Fake Rules', section: 'Pushing On', pages: '3' })
  assert.ok(!('source' in card))
})

const OPTIONAL: InputSpec = { type: 'string', label: 'Test input', default: '' }

const CITING_RULES = pyDict<RuleSpecData>([
  ['citing.toss', { book: 'Test Book', section: 'Tossing', pages: '7-8', file: 'test.md', heading: 'Tossing' }],
  ['citing.splash', { book: 'Test Book', section: 'Splashing', pages: '9', file: 'test.md', heading: 'Splashing' }],
  ['citing.built', { book: 'Solo RPG Toolkit', section: 'Built check', pages: null, about: 'A check that the toolkit builds.', uses: ['citing.toss'] }],
])

/** A card whose rule key, source and procedure name come from the command. */
const tossCard: CommandHandler = (_state, command) => {
  const inputs = command.inputs as Record<string, string>
  const card: Event = {
    type: 'mechanics', procedure: inputs.as || 'citing.toss', outcome: 'heads', dice: 'd2', rolls: [1], total: 1,
    detail: 'd2, no modifier', text: 'Tossed.',
  }
  for (const key of ['rule', 'source']) {
    if (inputs[key]) card[key] = inputs[key]
  }
  return [card]
}

/** A generator whose `toss` card takes its rule key, source and procedure name from the command. */
const citing = () => testPlugin('citing', 'module', (registry) => {
  registry.addRules(CITING_RULES)
  registry.addProcedure('citing.toss', tossCard, undefined, {
    label: 'Toss', inputs: pyDict([['rule', OPTIONAL], ['source', OPTIONAL], ['as', OPTIONAL]]),
    outcomes: [{ id: 'heads', label: 'Heads', tone: 'good' }], rule: 'citing.toss',
  })
  registry.addOutcomes('citing.unruled', [{ id: 'heads', label: 'Heads', tone: 'good' }])
})

function citingEngine(t: TestContext) {
  return reopen(makeCampaign(join(tempFolder(t), 'citing'), { plugins: ['fake', 'citing'], party: [WREN] }), undefined, { citing })
}

function toss(t: TestContext, inputs: Record<string, string> = {}): Event[] {
  return citingEngine(t).act({ type: 'procedure', name: 'citing.toss', inputs })
}

test('a card cites the rule that its procedure registered and keeps its detail', (t) => {
  const card = one(toss(t))

  assert.deepEqual(card.cite, { rule: 'citing.toss', book: 'Test Book', section: 'Tossing', pages: '7-8' })
  assert.equal(card.detail, 'd2, no modifier')
  assert.ok(!('rule' in card))
})

test('a card that names its own rule cites that rule', (t) => {
  const card = one(toss(t, { rule: 'citing.splash' }))

  assert.equal((card.cite as Citation).rule, 'citing.splash')
  assert.equal((card.cite as Citation).pages, '9')
})

test('a card of a procedure that the toolkit builds says it has no page', (t) => {
  const card = one(toss(t, { rule: 'citing.built' }))

  assert.deepEqual(card.cite, { rule: 'citing.built', book: 'Solo RPG Toolkit', section: 'Built check', pages: null })
})

const UNCITED: [Record<string, string>, string][] = [
  [{ rule: 'test.nowhere' }, "rule 'test.nowhere', which no rule index holds"],
  [{ source: 'Test Book p. 7' }, 'free source string'],
  [{ as: 'citing.unruled' }, 'cites no rule'],
]

for (const [inputs, message] of UNCITED) {
  test(`the engine refuses a card that cannot cite a rule in an index [${message}]`, (t) => {
    const engine = citingEngine(t)
    const before = engine.state()

    assert.throws(() => engine.act({ type: 'procedure', name: 'citing.toss', inputs }), refused(message))

    assert.deepEqual(engine.state(), before)
  })
}

/** Every shipped plugin, in campaigns that the registry accepts: one ruleset each. */
const SHIPPED_CAMPAIGNS = [['ose', 'flextale'], ['fake']]

for (const plugins of SHIPPED_CAMPAIGNS) {
  test(`every key that the shipped plugins and tables cite is in a rule index[${plugins.join('-')}]`, () => {
    const registry = buildRegistry(plugins, BUILTIN_PLUGINS)
    const cited = new Map<string, unknown>(Object.entries(registry.cardRules).map(([name, key]) => [`card '${name}'`, key]))
    for (const rule of Object.values(registry.rules)) for (const key of rule.uses) cited.set(`rule '${rule.key}'`, key)
    if (plugins.includes('ose')) {
      const tables = readdirSync(OSE_DATA_DIR, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.json'))
      assert.ok(tables.length)
      for (const name of tables) {
        cited.set(`table ${name}`, (JSON.parse(readFileSync(join(OSE_DATA_DIR, name), 'utf8')) as { rule?: string }).rule ?? null)
      }
    }

    const missing = [...cited].filter(([, key]) => key !== null && !Object.hasOwn(registry.rules, key as string))

    assert.deepEqual(missing, [])
    assert.deepEqual([...new Set(Object.keys(registry.rules).map((key) => key.split('.')[0]))].sort(), [...plugins].sort())
  })
}

for (const plugins of SHIPPED_CAMPAIGNS) {
  test(`every card that the shipped plugins register outcomes for cites a rule[${plugins.join('-')}]`, () => {
    const registry = buildRegistry(plugins, BUILTIN_PLUGINS)

    assert.deepEqual(Object.keys(registry.outcomes).filter((name) => !Object.hasOwn(registry.cardRules, name)), [])
  })
}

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

const dangling = () => testPlugin('dangling', 'module', (registry) => {
  registry.addOutcomes('dangling.drip', [{ id: 'wet', label: 'Wet', tone: 'bad' }], 'test.nowhere')
})

test('the registry refuses a plugin that cites a key that no rule index holds', () => {
  assert.throws(() => buildRegistry(['dangling'], { dangling }), refused("'dangling.drip' cites rule 'test.nowhere'"))
})

test('a card cites a rule or a procedure such as constructor only when the index holds it', (t) => {
  const cards: Event[] = [
    { type: 'mechanics', procedure: 'bare.push', outcome: 'a', rule: 'constructor', text: 'x' },
    { type: 'mechanics', procedure: 'bare.constructor', outcome: 'a', text: 'x' },
  ]
  const engine = bareEngine(t, {}, (registry) => {
    registry.addRules(testRules('bare'))
    registry.addOutcomes('bare.push', [{ id: 'a', label: 'A', tone: 'good' }], 'bare.rule')
    registry.addOutcomes('bare.constructor', [{ id: 'a', label: 'A', tone: 'good' }])
    registry.addCommand('bare.card', (_state, command) => [cards[command.n as number]!], [PLAYER])
  })

  assert.throws(() => engine.act({ type: 'bare.card', n: 0 }), new PluginError("the card of 'bare.push' cites rule 'constructor', which no rule index holds"))
  assert.throws(() => engine.act({ type: 'bare.card', n: 1 }), new PluginError("the card of 'bare.constructor' cites no rule, and 'bare.constructor' registers none"))
})
