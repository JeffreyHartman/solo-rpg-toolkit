/** Tests for `serveOptions`, the flags of `solo-harness serve`. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HarnessError } from '../src/errors.ts'
import { defaultRulesDir } from '../src/rulebook.ts'
import { checkReferee, DEFAULT_PORT, serveOptions, UsageError } from '../src/serve.ts'
import { diceFromScript, loadScript } from '../src/script.ts'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { tempFolder } from './fixtures.ts'

const REPO = '/repo'

test('serve reads the campaign, the port, the seed and the web build of the flags, and keeps the paths as given', () => {
  assert.deepEqual(serveOptions(['camp', '--referee', 'none', '--port', '9000', '--web-dist', 'dist', '--seed', '7'], REPO), {
    campaign: 'camp', port: 9000, webDist: 'dist', referee: 'none', seed: '7', testImporters: false,
  })
})

test('serve reads a port and a seed in any Unicode decimal digits, as int does', () => {
  const options = serveOptions(['camp', '--referee', 'none', '--port', '\u0668\u0660\u0660\u0660', '--seed', ' 1_2 '], REPO)

  assert.deepEqual([options.port, options.seed], [8000, '12'])
  assert.throws(() => serveOptions(['camp', '--referee', 'none', '--port', '1.0'], REPO), UsageError)
})

test('serve takes the default port and the web build of the checkout', () => {
  assert.deepEqual(serveOptions(['camp', '--referee', 'none'], REPO), {
    campaign: 'camp', port: DEFAULT_PORT, webDist: '/repo/web/dist', referee: 'none', testImporters: false,
  })
})

test('serve refuses a flag of a part that is not ported, with its ticket', () => {
  assert.throws(() => serveOptions(['camp', '--referee', 'none', '--model', 'm'], REPO), { message: '--model is not ported yet (#162)' })
})

test('serve reads test importers as a flag with no value', () => {
  assert.equal(serveOptions(['camp', '--referee', 'none', '--test-importers'], REPO).testImporters, true)
  assert.throws(() => serveOptions(['camp', '--test-importers=yes'], REPO), (error: UsageError) =>
    error.text.endsWith("solo-harness serve: error: argument --test-importers: ignored explicit argument 'yes'"))
})

test('serve refuses the sdk Referee, also as the default', () => {
  assert.throws(() => checkReferee(serveOptions(['camp'], REPO)), /--referee sdk is not ported yet/)
  assert.throws(() => checkReferee(serveOptions(['camp', '--referee', 'sdk'], REPO)), HarnessError)
})

test('serve reads the scripted Referee and its script file', () => {
  assert.deepEqual(serveOptions(['camp', '--referee', 'scripted', '--script', 's.json'], REPO), {
    campaign: 'camp', port: DEFAULT_PORT, webDist: '/repo/web/dist', referee: 'scripted', script: 's.json', testImporters: false,
  })
})

test('a script file sets fixed dice in order', (t) => {
  const path = join(tempFolder(t), 'script.json')
  writeFileSync(path, JSON.stringify({ dice: [3, 4], referee: [] }))
  const dice = diceFromScript(loadScript(path))!
  assert.equal(dice.roll(1, 6), 3)
  assert.equal(dice.roll(1, 6), 4)
})

test('the last duplicate dice key sets the script dice', (t) => {
  const path = join(tempFolder(t), 'script.json')
  writeFileSync(path, '{"dice":[1.0],"dice":[3]}')
  assert.equal(diceFromScript(loadScript(path))!.roll(1, 6), 3)
})

test('serve takes no campaign folder, and refuses a port that is not a number', () => {
  assert.deepEqual(serveOptions(['--referee', 'none'], REPO), { port: DEFAULT_PORT, webDist: '/repo/web/dist', referee: 'none', testImporters: false })
  assert.throws(() => serveOptions(['camp', '--referee', 'none', '--port', 'x'], REPO), UsageError)
})

test('serve reads --port and --seed as Python int() reads them', () => {
  const options = serveOptions(['camp', '--referee', 'none', '--port', '８１２３', '--seed', ' 7_0 '], REPO)
  assert.equal(options.port, 8123)
  assert.equal(options.seed, '70')
  assert.throws(() => serveOptions(['camp', '--referee', 'none', '--port', '\x1f8123'], REPO), UsageError)
})

test('serve reads the rules library of --rules, and an empty value as none', () => {
  assert.equal(serveOptions(['camp', '--referee', 'none', '--rules', 'lib'], REPO).rules, 'lib')
  assert.ok(!('rules' in serveOptions(['camp', '--referee', 'none', '--rules', ''], REPO)))
})

test('the default rules library is under the data folder of the environment, else under local share', () => {
  assert.equal(defaultRulesDir({ XDG_DATA_HOME: '/xdg/' }, '/home/wren'), '/xdg/solo-rpg-toolkit/rules')
  assert.equal(defaultRulesDir({ XDG_DATA_HOME: '' }, '/home/wren'), '/home/wren/.local/share/solo-rpg-toolkit/rules')
  assert.equal(defaultRulesDir({}, '/home/wren'), '/home/wren/.local/share/solo-rpg-toolkit/rules')
})
