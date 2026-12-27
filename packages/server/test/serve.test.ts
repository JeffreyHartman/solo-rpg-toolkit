/** Tests for `serveOptions` and `demoOptions`, the command lines of `solo-harness serve` and `solo-harness demo`. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultRulesDir } from '../src/rulebook.ts'
import { CommandLineExit } from '../src/command-line.ts'
import { checkReferee, demoOptions, SERVE_OPTIONS, serveOptions } from '../src/serve.ts'
import { diceFromScript, loadScript } from '../src/script.ts'
import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { tempFolder } from './fixtures.ts'

const REPO = '/repo'

/** The help or the usage error that `serve` gives for `argv`. */
function exitOf(argv: string[]): CommandLineExit {
  try {
    serveOptions(argv, REPO)
  } catch (error) {
    if (error instanceof CommandLineExit) return error
    throw error
  }
  return assert.fail(`serve accepts ${argv.join(' ')}`)
}

/** The usage error that `serve` gives for `argv`, after its usage line. */
function refusal(argv: string[]): string {
  const { code, message } = exitOf(argv)
  const [usage, ...rest] = message.split('\n')
  assert.deepEqual([code, usage], [2, 'usage: solo-harness serve [options] [campaign]'])
  return rest.join('\n')
}

test('serve reads the campaign, the port, the seed and the web build of the flags, and keeps the paths as given', () => {
  assert.deepEqual(serveOptions(['camp', '--referee', 'none', '--port', '9000', '--web-dist', 'dist', '--seed', '7'], REPO), {
    campaign: 'camp', port: 9000, webDist: 'dist', referee: 'none', seed: '7', testImporters: false,
  })
})

test('serve takes the default port and the web build of the checkout', () => {
  assert.deepEqual(serveOptions(['camp', '--referee', 'none'], REPO), {
    campaign: 'camp', webDist: '/repo/web/dist', referee: 'none', testImporters: false,
  })
})

test('serve reads test importers as a flag with no value', () => {
  assert.equal(serveOptions(['camp', '--referee', 'none', '--test-importers'], REPO).testImporters, true)
  assert.match(refusal(['camp', '--test-importers=yes']), /^error: Option '--test-importers' does not take an argument$/)
})

test('serve reads the sdk Referee, also as the default, with its model and effort', () => {
  assert.equal(serveOptions(['camp'], REPO).referee, 'sdk')
  const options = serveOptions(['camp', '--referee', 'sdk', '--model', 'opus', '--effort', 'high'], REPO)
  assert.deepEqual([options.referee, options.model, options.effort], ['sdk', 'opus', 'high'])
  checkReferee(options)
})

test('serve reads the scripted Referee and its script file', () => {
  assert.deepEqual(serveOptions(['camp', '--referee', 'scripted', '--script', 's.json'], REPO), {
    campaign: 'camp', webDist: '/repo/web/dist', referee: 'scripted', script: 's.json', testImporters: false,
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

test('serve takes no campaign folder', () => {
  assert.deepEqual(serveOptions(['--referee', 'none'], REPO), { webDist: '/repo/web/dist', referee: 'none', testImporters: false })
})

for (const port of ['x', '', '1.0', '1e3', '-6', '8_000', '65536']) {
  test(`serve refuses a port that is not a whole number from 0 to 65535 [${port}]`, () => {
    assert.equal(refusal([`--port=${port}`]), `error: --port must be a whole number from 0 to 65535, not '${port}'`)
  })
}

test('serve reads a negative seed after =, and refuses a seed that is not a whole number', () => {
  assert.equal(serveOptions(['--seed=-5'], REPO).seed, '-5')
  assert.match(refusal(['--seed', '-5']), /use '--seed=-XYZ'/)
  assert.equal(refusal(['--seed', '1.5']), "error: --seed must be a whole number, not '1.5'")
})

test('serve refuses an option with no value, and an option that it does not know', () => {
  assert.match(refusal(['--model']), /'--model <value>' argument missing/)
  assert.match(refusal(['--ref', 'none']), /Unknown option '--ref'/)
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

test('the help of serve names every option', () => {
  const { message, code } = exitOf(['--help'])
  assert.equal(code, 0)
  for (const name of Object.keys(SERVE_OPTIONS)) assert.match(message, new RegExp(`^  --${name} `, 'm'))
})

test('demo reads the campaign folder and the ruleset', () => {
  assert.deepEqual(demoOptions(['--ruleset', 'fake', 'camp']), { campaign: 'camp', ruleset: 'fake' })
  assert.deepEqual(demoOptions(['camp']), { campaign: 'camp', ruleset: 'ose' })
})
