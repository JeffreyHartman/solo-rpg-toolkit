/**
 * Tests for the creation procedure: the ruleset marks one procedure, and the engine describes its form (ADR 0009).
 * Ported from `tests/test_harness_creation.py`.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PluginError } from '../src/errors.ts'
import type { Engine } from '../src/engine.ts'
import type { RefereeEvent, ToolResultEvent } from '../src/referee/events.ts'
import { Call, ScriptedReferee } from '../src/referee/scripted.ts'
import { Registry } from '../src/registry.ts'
import { bareEngine, testPlugin } from './fixtures.ts'

const RULESET = testPlugin('rules', 'ruleset')
const MODULE = testPlugin('oracle', 'module')

test('the engine describes the creation form from the procedure inputs', (t) => {
  const form = bareEngine(t, { plugins: ['fake'], party: [] }).creationForm()

  assert.deepEqual(form, {
    procedure: 'fake.make_character',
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

  assert.throws(() => registry.setCreationProcedure(MODULE, 'make'), (e) => e instanceof PluginError && e.message.includes('ruleset'))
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

  engine.act({ type: 'procedure', name: 'fake.make_character', inputs: { character_name: 'Wren' } })

  assert.deepEqual(engine.state().party.members, [{ id: 'c1', name: 'Wren', grit: { value: 3, max: 3 }, pack: [] }])
})

async function runCreateTool(engine: Engine, args: Record<string, unknown>): Promise<ToolResultEvent> {
  const referee = new ScriptedReferee(engine, engine.paths, [[Call('mcp__engine__create_character', args)]])
  const events: RefereeEvent[] = []
  for await (const event of referee.turn('Make them.')) events.push(event)
  return events.find((e): e is ToolResultEvent => e.type === 'tool_result')!
}

test('the referee creation tool runs the procedure the ruleset marks', async (t) => {
  const engine = bareEngine(t, { plugins: ['fake'], party: [] })

  const result = await runCreateTool(engine, { inputs: { character_name: 'Wren' } })

  assert.ok(result.ok, result.error ?? undefined)
  assert.deepEqual(engine.state().party.members.map((m) => m.name), ['Wren'])
})

test('the referee creation tool is refused when the ruleset marks no procedure', async (t) => {
  const engine = bareEngine(t, { plugins: [], party: [] })

  const result = await runCreateTool(engine, { inputs: { character_name: 'Wren' } })

  assert.equal(result.ok, false)
  assert.ok(result.error!.includes('no creation procedure'))
})
