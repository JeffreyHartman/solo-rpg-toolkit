/**
 * Tests for the plugin name rule of `buildRegistry` (ADR 0016 as amended by ADR 0019): each name that a plugin
 * registers carries its prefix, no name is registered twice, and a reference to a missing name fails at open.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PluginError } from '../src/errors.ts'
import { pyDict } from '../src/python.ts'
import { buildRegistry, PLAYER, type Plugin, type Registry } from '../src/registry.ts'
import { testPlugin, refused } from './fixtures.ts'

/** Build a registry of one ruleset `owl` whose registration runs `register`. */
function owl(register: (registry: Registry, plugin: Plugin) => void): Registry {
  return buildRegistry(['owl'], { owl: () => testPlugin('owl', 'ruleset', register) })
}

test('a procedure name with the wrong prefix fails registration', () => {
  assert.throws(() => owl((r) => r.addProcedure('hoot', () => [])), refused(PluginError, "'hoot'", "'owl.'"))
  assert.throws(() => owl((r) => r.addProcedure('bat.hoot', () => [])), refused(PluginError, "'bat.hoot'", "'owl.'"))
  assert.doesNotThrow(() => owl((r) => r.addProcedure('owl.hoot', () => [])))
})

const RULE = { book: 'Owl Rules', section: 'Hooting', pages: '1', file: 'owl.md', heading: 'Hooting' }

const NAMED: [string, (registry: Registry, plugin: Plugin, name: string) => void][] = [
  ['command', (r, _p, name) => r.addCommand(name, () => [], [PLAYER])],
  ['card name', (r, _p, name) => r.addOutcomes(name, [{ id: 'hit', label: 'Hit', tone: 'good' }])],
  ['rule', (r, _p, name) => r.addRules(pyDict([[name, RULE]]))],
  ['judgment category', (r, _p, name) => r.addJudgmentCategory(name, 'Owl questions')],
  ['map fact', (r, p, name) => r.addMapFact(p, name, 1)],
  ['door procedure', (r, p, name) => r.addDoorProcedure(p, 'locked', name, () => [true, []])],
]

for (const [what, register] of NAMED) {
  test(`a ${what} with the wrong prefix fails registration`, () => {
    assert.throws(() => owl((r, p) => register(r, p, 'bat.hoot')), refused(PluginError, `${what} 'bat.hoot'`, "'owl.'"))
    assert.throws(() => owl((r, p) => register(r, p, 'owl.')), refused(PluginError, `${what} 'owl.'`))
    assert.doesNotThrow(() => owl((r, p) => register(r, p, 'owl.hoot')))
  })
}

test('a make procedure with the wrong prefix fails registration', () => {
  const burrow = (name: string) => () => buildRegistry(['burrow'], {
    burrow: () => testPlugin('burrow', 'module', (r, p) => r.addMakeProcedure(p, name, () => ({}))),
  })

  assert.throws(burrow('warren'), refused(PluginError, "make procedure 'warren'", "'burrow.'"))
  assert.doesNotThrow(burrow('burrow.warren'))
})

test('a setting outside the section of its plugin fails registration', () => {
  assert.throws(() => owl((r) => r.addSetting('bat', 'night', 'Night', ['on', 'off'], 'on')), refused(PluginError, "setting 'bat.night'", "section 'owl'"))
  assert.doesNotThrow(() => owl((r) => r.addSetting('owl', 'night', 'Night', ['on', 'off'], 'on')))
})

test('a plugin name with anything but lower-case letters, digits and _ fails', () => {
  for (const name of ['Owl', 'owl.night', 'owl-night', 'owl night', '']) {
    assert.throws(() => buildRegistry([name], { [name]: () => testPlugin(name, 'module') }), refused(PluginError, `plugin name '${name}'`))
  }
  assert.doesNotThrow(() => buildRegistry(['owl_2'], { owl_2: () => testPlugin('owl_2', 'module') }))
})

test('a plugin whose name is not its factory key fails', () => {
  assert.throws(() => buildRegistry(['owl'], { owl: () => testPlugin('bat', 'module') }), refused(PluginError, "plugin 'owl' calls itself 'bat'"))
})

test('a duplicate name fails registration', () => {
  const twice = (register: (registry: Registry, plugin: Plugin) => void) => () => owl((r, p) => {
    register(r, p)
    register(r, p)
  })

  assert.throws(twice((r) => r.addProcedure('owl.hoot', () => [])), refused(PluginError, "procedure 'owl.hoot' is already registered"))
  assert.throws(twice((r) => r.addCommand('owl.hoot', () => [], [PLAYER])), refused(PluginError, "command 'owl.hoot' is already registered"))
  assert.throws(twice((r, p) => r.addMapFact(p, 'owl.night', 1)), refused(PluginError, "map fact 'owl.night' is already declared by 'owl'"))
  assert.throws(twice((r) => r.addJudgmentCategory('owl.hoot', 'Hoots')), refused(PluginError, "judgment category 'owl.hoot' is already registered"))
  assert.throws(twice((r) => r.addRules(pyDict([['owl.hoot', RULE]]))), refused(PluginError, "rule 'owl.hoot' is already in the rule index"))
  assert.throws(twice((r) => r.addSetting('owl', 'night', 'Night', ['on'], 'on')), refused(PluginError, "setting 'owl.night' is already registered"))
})

test('two plugins cannot both register one name', () => {
  const plugin = (name: string) => () => testPlugin(name, 'module', (r) => r.addRules(pyDict([['owl.hoot', RULE]])))

  assert.throws(() => buildRegistry(['owl', 'bat'], { owl: plugin('owl'), bat: plugin('bat') }), refused(PluginError, "rule 'owl.hoot'", "'bat.'"))
})
