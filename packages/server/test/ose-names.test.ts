/**
 * Tests for the names that `OsePlugin` registers (ADR 0016): each one carries the `ose.` prefix, OSE plugin data
 * lives under `state.ose`, and the engine settings sections key on the full names.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { loadJson } from '../src/campaign.ts'
import { buildRegistry } from '../src/registry.ts'
import { BUILTIN_PLUGINS, oseEngine } from './fixtures.ts'

test('every name that the OSE ruleset registers starts with ose.', () => {
  const registry = buildRegistry(['ose'], BUILTIN_PLUGINS)
  const names = {
    procedures: Object.keys(registry.procedures),
    commands: Object.keys(registry.commands),
    cards: Object.keys(registry.outcomes),
    'card rules': Object.keys(registry.cardRules),
    'target sources': Object.keys(registry.targetSources),
    'judgment categories': Object.keys(registry.judgmentCategories),
    'map facts': Object.keys(registry.mapFacts),
    'setting sections': registry.settings.map((s) => s.section),
    'rule keys': Object.keys(registry.rules),
    'door procedures': Object.values(registry.doorProcedures).flatMap((byName) => Object.keys(byName)),
  }

  for (const [kind, list] of Object.entries(names)) {
    assert.ok(list.length, `OSE registers no ${kind}`)
    assert.deepEqual(list.filter((name) => !name.startsWith('ose.') && name !== 'ose'), [], kind)
  }
})

test('the confirm level of an OSE procedure is kept under its full name', (t) => {
  const engine = oseEngine(t)

  engine.changeSetting('confirm', 'ose.attack', 'auto')

  assert.equal(engine.confirmLevel('ose.attack'), 'auto')
  assert.deepEqual(loadJson<Record<string, unknown>>(engine.paths.campaignSettings).confirm, { 'ose.attack': 'auto' })
})

test('the owner of the OSE judgment call category is kept under its full name', (t) => {
  const engine = oseEngine(t)

  engine.changeSetting('judgment', 'ose.rules', 'referee')

  assert.equal(engine.judgmentOwner('ose.rules'), 'referee')
  assert.deepEqual(loadJson<Record<string, unknown>>(engine.paths.campaignSettings).judgment, { 'ose.rules': 'referee' })
})

test('a judgment call names its category by label in the chat text', (t) => {
  const engine = oseEngine(t)
  const call = { type: 'judgment', category: 'ose.rules', question: 'Does the rope hold?', suggestion: 'yes', reason: 'Old rope.' }

  const [card] = engine.act(call, 'referee')
  const [answered] = engine.act({ type: 'answer_judgment', id: 'j1', answer: 'no' })
  engine.changeSetting('judgment', 'ose.rules', 'referee')
  const [decided] = engine.act(call, 'referee')

  assert.equal(card!.text, 'Judgment call (Rules the OSE book leaves open): Does the rope hold? The Referee suggests: yes.')
  assert.equal(answered!.text, 'The player answered (Rules the OSE book leaves open): Does the rope hold? Answer: no.')
  assert.equal(decided!.text, 'The Referee decided (Rules the OSE book leaves open): Does the rope hold? Answer: yes. Reason: Old rope.')
})
