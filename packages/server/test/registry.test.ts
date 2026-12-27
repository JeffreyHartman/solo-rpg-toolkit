/**
 * Tests for `Registry` lookups by a name: a name such as `constructor` reads only what a plugin registered.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { IllegalActionError, PluginError } from '../src/errors.ts'
import { pyDict, pyGet, pyRepr, pyStr } from '../src/python.ts'
import { buildRegistry, PLAYER, Registry, type Plugin } from '../src/registry.ts'
import { join } from 'node:path'
import { bareEngine, makeCampaign, reopen, tempFolder, testPlugin } from './fixtures.ts'

test('a map fact, a roll, a procedure and an event named constructor read only what a plugin registered', (t) => {
  const facts = new Registry()
  facts.addMapFact(testPlugin('a', 'module'), 'constructor', 1)
  assert.equal(pyGet(facts.mapFacts, 'constructor')!.default, 1)

  const engine = bareEngine(t, {}, (registry, plugin) => {
    registry.addMapFact(plugin, 'bare.depth', 2)
    registry.addEvent('bare.fact', 'broadcast', 'The value of a map fact.')
    registry.addEvent('bare.struck', 'broadcast', 'A strike at a target number.')
    registry.addCommand('bare.fact', (state, command, ctx) => [{ type: 'bare.fact', text: pyStr(ctx.fact(state, command.key as string)) }], [PLAYER])
    registry.addProcedure('bare.strike', (_state, command) => [{ type: 'bare.struck', text: `Target ${(command.target as { value: number }).value}.` }], 'auto', { target: true })
    registry.addCommand('bare.shout', () => [{ type: 'constructor', text: 'Shout.' }], [PLAYER])
  })

  assert.throws(() => engine.act({ type: 'bare.fact', key: 'constructor' }), new PluginError("no plugin declares the map fact 'constructor'"))
  assert.equal(engine.act({ type: 'bare.fact', key: 'bare.depth' })[0]!.text, '2')
  assert.throws(() => engine.act({ type: 'procedure', name: 'constructor', inputs: { target: 4 } }), { name: 'UnknownCommandError' })
  assert.equal(engine.act({ type: 'procedure', name: 'bare.strike', inputs: { target: 4 } })[0]!.text, 'Target 4.')
  assert.throws(() => engine.act({ type: 'bare.shout' }), new PluginError("the event 'constructor' is not declared by the engine or by a plugin of the campaign"))

  const rolling = (): Plugin => testPlugin('r', 'ruleset', (registry, plugin) => {
    registry.addMemberFields(plugin, pyDict([['x', { type: 'integer', label: 'X', edit: 'free', roll: { procedure: 'constructor' } }]]))
  })
  assert.throws(() => buildRegistry(['r'], { r: rolling }), new PluginError("field 'x': its roll names no procedure 'constructor'"))
})

test('a ruleset coin named constructor starts at zero', (t) => {
  const engine = bareEngine(t, {}, (registry, plugin) => registry.setCoins(plugin, pyDict([['constructor', 'Crowns']])))

  assert.equal(engine.state().party.coins!['constructor'], 0)
})

test('a plugin setting in a section named constructor reads its default', (t) => {
  const plugin = () => testPlugin('constructor', 'module', (registry) => registry.addSetting('constructor', 'name', 'Name', ['a', 'b'], 'a'))
  const engine = reopen(makeCampaign(join(tempFolder(t), 'c'), { plugins: ['constructor'] }), undefined, { constructor: plugin })

  assert.equal(engine.settings().options![0]!.value, 'a')
})

test('a target or an integer input in any Unicode decimal digits reads as int() reads it', (t) => {
  const engine = bareEngine(t, {}, (registry) => {
    registry.addEvent('bare.struck', 'broadcast', 'A strike at a target number.')
    registry.addProcedure('bare.strike', (_state, command) => {
      const target = (command.target as { value: number }).value
      return [{ type: 'bare.struck', text: `${(command.inputs as { n: number }).n} against ${target}.` }]
    }, 'auto', { target: true, inputs: pyDict([['n', { type: 'integer', label: 'N' }]]) })
  })
  const strike = (n: string, target: string) => engine.act({ type: 'procedure', name: 'bare.strike', inputs: { n, target } })[0]!.text

  assert.equal(strike('٣٢', '٣'), '32 against 3.')
  assert.equal(strike(' 1_٢ ', '\u{1D7D7}'), '12 against 9.')
  assert.equal(strike('-\u{1D7D8}\u{1D7D9}', '๓'), '-1 against 3.')
  for (const bad of ['1__2', '_1', 'x', '']) {
    assert.throws(() => strike(bad, '1'), new IllegalActionError(`n must be a whole number, got ${pyRepr(bad)}`))
  }
})

test('an integer input is one of its choices when Python holds it equal to one', (t) => {
  const engine = bareEngine(t, {}, (registry) => {
    registry.addEvent('bare.picked', 'broadcast', 'The picked number.')
    registry.addProcedure('bare.pick', (_state, command) => [{ type: 'bare.picked', text: String((command.inputs as { n: number }).n) }], 'auto', {
      inputs: pyDict([['n', { type: 'integer', label: 'N', choices: [true, 2] }]]),
    })
  })

  assert.equal(engine.act({ type: 'procedure', name: 'bare.pick', inputs: { n: 1 } })[0]!.text, '1')
  assert.throws(() => engine.act({ type: 'procedure', name: 'bare.pick', inputs: { n: 3 } }), new IllegalActionError('bare.pick: n must be one of True, 2'))
})

test('a roll whose input has choices of null is not checked against the choices', () => {
  const rolling = (): Plugin => testPlugin('r', 'ruleset', (registry, plugin) => {
    registry.addProcedure('r.strike', () => [], 'auto', { inputs: { part: { type: 'string', label: 'Part', choices: null } } } as never)
    registry.addMemberFields(plugin, pyDict([['x', { type: 'group', label: 'X', edit: 'free', parts: pyDict([['a', 'A']]), roll: { procedure: 'r.strike', part: 'part' } }]]))
  })
  buildRegistry(['r'], { r: rolling })
})

const RULESET_SLOTS: [string, (registry: Registry, module: Plugin) => void][] = [
  ['member fields', (r, m) => r.addMemberFields(m, pyDict([['hp', { type: 'integer', label: 'HP', edit: 'free' }]]))],
  ['party fields', (r, m) => r.addPartyFields(m, pyDict([['xp', { type: 'integer', label: 'XP', edit: 'free' }]]))],
  ['combat fields', (r, m) => r.addCombatFields(m, pyDict([['hp', { type: 'integer', label: 'HP' }]]))],
  ['coins', (r, m) => r.setCoins(m, pyDict([['gp', 'Gold']]))],
  ['item kinds', (r, m) => r.setItemKinds(m, pyDict([['gear', { label: 'Gear' }]]), 'gear')],
  ['the starting gear', (r, m) => r.setStartingGear(m, ['Torch'])],
  ['the highest level', (r, m) => r.setHighestLevel(m, 14)],
  ['the creation procedure', (r, m) => {
    r.addProcedure('make', () => [])
    r.setCreationProcedure(m, 'make')
  }],
  ['light sources', (r, m) => r.setLightSources(m, ['torch'], 'turn')],
  ['time units', (r, m) => r.setTimeUnits(m, pyDict([['turn', { label: 'turn', seconds: 600 }]]))],
  ['the closed-door procedure', (r, m) => r.addDoorProcedure(m, 'closed', 'force', () => [true, []])],
  ['a locked-door procedure', (r, m) => r.addDoorProcedure(m, 'locked', 'pick', () => [true, []])],
  ['the clock', (r, m) => r.setClock(m, () => 'turn 1')],
]

for (const [slot, register] of RULESET_SLOTS) {
  test(`the registry refuses ${slot} to a module`, () => {
    const registry = new Registry()

    assert.throws(() => register(registry, testPlugin('oracle', 'module')), (e) =>
      e instanceof PluginError && e.message.includes("only the ruleset") && e.message.includes("the module 'oracle'"))
    assert.doesNotThrow(() => register(new Registry(), testPlugin('rules', 'ruleset')))
  })
}

test('a module registers a make procedure and a stocker', () => {
  const registry = new Registry()
  const module = testPlugin('burrow', 'module')

  registry.addMakeProcedure(module, 'warren', () => ({ map: {}, entrance: 'den' }))
  registry.addStocker(module, { area_entered: () => [] })

  assert.deepEqual([...registry.makeProcedures.values()].map((m) => [m.plugin, m.name]), [['burrow', 'warren']])
  assert.deepEqual(Object.keys(registry.stockers), ['burrow'])
})
