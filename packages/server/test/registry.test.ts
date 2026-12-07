/** Tests for `Registry.addMapFact`: two plugins may declare one map fact only with equal defaults. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PluginError } from '../src/errors.ts'
import { Registry } from '../src/registry.ts'
import { testPlugin } from './fixtures.ts'

test('two plugins declare one map fact with equal list defaults', () => {
  const registry = new Registry()
  registry.addMapFact(testPlugin('a', 'module'), 'exits', ['north'])
  registry.addMapFact(testPlugin('b', 'module'), 'exits', ['north'])

  assert.equal(registry.mapFacts.exits!.plugin, 'a')
})

test('two plugins cannot declare one map fact with different defaults', () => {
  const registry = new Registry()
  registry.addMapFact(testPlugin('a', 'module'), 'softness', 3)

  assert.throws(
    () => registry.addMapFact(testPlugin('b', 'module'), 'softness', 4),
    new PluginError("map fact 'softness' is declared by 'a' with default 3, and by 'b' with default 4"),
  )
})
