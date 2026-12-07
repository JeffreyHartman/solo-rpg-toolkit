/**
 * Tests for the plugin settings of `Engine.changeSetting` (`registry.add_setting` in Python) and for
 * `CampaignSettings`. `settings.py` and the plugin part of `change_setting` have no pytest test of their own, so the
 * error texts here come from running `engine.py`.
 */
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { CampaignFileError, SettingError } from '../src/errors.ts'
import type { Engine } from '../src/engine.ts'
import type { Registry } from '../src/registry.ts'
import { bareEngine, reopen, testPlugin } from './fixtures.ts'

const addDifficulty = (registry: Registry) => registry.addSetting('flextale', 'difficulty', 'Difficulty', ['easy', 'hard'], 'easy')

function difficultyEngine(t: TestContext): Engine {
  return bareEngine(t, {}, addDifficulty)
}

const value = (engine: Engine) => engine.settings().options![0]!.value

test('a plugin setting changes and persists', (t) => {
  const engine = difficultyEngine(t)

  engine.changeSetting('flextale', 'difficulty', 'hard')

  assert.equal(value(engine), 'hard')
  assert.equal(value(reopen(engine.paths.root, undefined, { bare: () => testPlugin('bare', 'ruleset', addDifficulty) })), 'hard')
})

const BAD_PLUGIN_SETTINGS: [string, string, unknown, string][] = [
  ['flextale', 'difficulty', 'medium', "flextale.difficulty must be one of easy, hard, got 'medium'"],
  ['flextale', 'difficulty', null, 'flextale.difficulty must be one of easy, hard, got None'],
  ['flextale', 'difficulty', ['easy'], "flextale.difficulty must be one of easy, hard, got ['easy']"],
  ['flextale', 'other', 'easy', "no campaign setting section 'flextale'"],
  ['__proto__', 'difficulty', 'easy', "no campaign setting section '__proto__'"],
  ['confirm', '__proto__', 'auto', "no procedure '__proto__'"],
  ['referee', '__proto__', 'x', "no Referee setting '__proto__'"],
  ['referee', 'budget', 1e21, 'budget must be a positive whole number of tokens, got 1e+21'],
  ['judgment', 'constructor', 'ask', "no judgment call category 'constructor'"],
]

for (const [section, key, given, message] of BAD_PLUGIN_SETTINGS) {
  test(`a bad setting names the python error and saves nothing [${section}-${key}-${JSON.stringify(given)}]`, (t) => {
    const engine = difficultyEngine(t)
    const before = engine.settings()

    assert.throws(() => engine.changeSetting(section, key, given), new SettingError(message))

    assert.deepEqual(engine.settings(), before)
  })
}

test('a settings file that is not json stops the campaign from opening', (t) => {
  const engine = bareEngine(t)
  writeFileSync(engine.paths.campaignSettings, '{not json')

  assert.throws(() => reopen(engine.paths.root), CampaignFileError)
})
