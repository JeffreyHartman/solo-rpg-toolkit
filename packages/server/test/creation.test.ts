/**
 * Tests for the creation procedure: the ruleset marks one procedure, and the engine describes its form (ADR 0009).
 * Ported from `tests/test_harness_creation.py`. The tests of the Referee's `create_character` tool come with #154.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PluginError } from '../src/errors.ts'
import { Registry } from '../src/registry.ts'
import { bareEngine, testPlugin } from './fixtures.ts'

const RULESET = testPlugin('rules', 'ruleset')
const GENERATOR = testPlugin('oracle', 'generator')

test('the engine describes the creation form from the procedure inputs', (t) => {
  const form = bareEngine(t, { plugins: ['fake'], party: [] }).creationForm()

  assert.deepEqual(form, {
    procedure: 'make_character',
    label: 'Make a character',
    inputs: [{ name: 'character_name', type: 'string', label: 'Name', required: true }],
  })
})

test('a campaign with no creation procedure has no creation form', (t) => {
  assert.equal(bareEngine(t, { plugins: [], party: [] }).creationForm(), null)
})

test('only the ruleset marks a creation procedure and only once', () => {
  const registry = new Registry()
  registry.addProcedure('make', () => [])

  assert.throws(() => registry.setCreationProcedure(GENERATOR, 'make'), (e) => e instanceof PluginError && e.message.includes('ruleset'))
  registry.setCreationProcedure(RULESET, 'make')
  assert.throws(() => registry.setCreationProcedure(RULESET, 'make'), PluginError)
})

test('the creation procedure must be registered', () => {
  assert.throws(
    () => new Registry().setCreationProcedure(RULESET, 'make'),
    (e) => e instanceof PluginError && e.message.includes('no procedure'),
  )
})

test('the fake creation procedure adds a member with its track', (t) => {
  const engine = bareEngine(t, { plugins: ['fake'], party: [] })

  engine.act({ type: 'procedure', name: 'make_character', inputs: { character_name: 'Wren' } })

  assert.deepEqual(engine.state().party.members, [{ name: 'Wren', grit: { value: 3, max: 3 }, pack: [] }])
})
