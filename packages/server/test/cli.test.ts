/**
 * Tests for `main`, the `solo-harness` command line of the TypeScript server. Ported from `tests/test_harness_cli.py`.
 * The serve tests pass `--referee none`. The tests of `demo` come with #163, of the Referee model, effort and the
 * Agent SDK Referee with #162, of the campaigns folder, the saved folder and the library with #158, of the FlexTale
 * data folder with #157, of each campaign's dice with #151, of the script file and the scripted Referee with #153,
 * and of the Books screen with #160.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { main, type MainDeps } from '../src/main.ts'
import { makeCampaign, tempFolder } from './fixtures.ts'

/** `main` with `argv`, a `run` that only records its host and port, and a fixed LAN address. */
async function runMain(argv: string[], lanIp = '192.168.1.40') {
  const calls: [string, number][] = []
  const out: string[] = []
  const err: string[] = []
  const deps: MainDeps = {
    repo: '/repo',
    run: (_app, host, port) => {
      calls.push([host, port])
      return Promise.resolve()
    },
    lanIp: () => Promise.resolve(lanIp),
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
  }
  const code = await main(argv, deps)
  return { code, calls, out: out.join('\n'), err: err.join('\n') }
}

function campaign(t: TestContext): string {
  return makeCampaign(join(tempFolder(t), 'bare'))
}

test('serve binds all interfaces and prints the lan url', async (t) => {
  const { code, calls, out } = await runMain(['serve', campaign(t), '--port', '8123', '--referee', 'none'])

  assert.equal(code, 0)
  assert.deepEqual(calls, [['0.0.0.0', 8123]])
  assert.ok(out.includes('http://192.168.1.40:8123/'), out)
})

test('serve on a folder with no campaign exits with an error', async (t) => {
  const { code, err } = await runMain(['serve', tempFolder(t), '--referee', 'none'], '10.0.0.2')

  assert.equal(code, 1)
  assert.ok(err.includes('campaign.json'), err)
})

test('serve needs a campaign or a campaign folder', async () => {
  const { code, err } = await runMain(['serve'])

  assert.equal(code, 1)
  assert.ok(err.includes('--campaigns'), err)
})

test('serve prints the campaign folder as it was given', async (t) => {
  const folder = campaign(t)
  const { out } = await runMain(['serve', folder, '--referee', 'none'])

  assert.ok(out.startsWith(`Harness for ${folder}: `), out)
})

test('with no subcommand the arguments are those of serve', async (t) => {
  const { code, calls } = await runMain([campaign(t), '--referee', 'none'])

  assert.equal(code, 0)
  assert.deepEqual(calls, [['0.0.0.0', 8765]])
})

test('a port that is not a number is a usage error of serve with exit code 2', async (t) => {
  const { code, err } = await runMain(['serve', campaign(t), '--referee', 'none', '--port', 'abc'])

  assert.equal(code, 2)
  assert.ok(err.startsWith('usage: solo-harness serve [-h]'), err)
  assert.ok(err.endsWith("solo-harness serve: error: argument --port: invalid int value: 'abc'"), err)
})

test('an unknown argument is a usage error with exit code 2', async (t) => {
  for (const extra of ['extra', '--bogus']) {
    const { code, err } = await runMain(['serve', campaign(t), extra, '--referee', 'none'])

    assert.equal(code, 2)
    assert.equal(err, `usage: solo-harness [-h] {serve,demo} ...\nsolo-harness: error: unrecognized arguments: ${extra}`)
  }
})

test('a referee that is not a choice is a usage error of serve', async (t) => {
  const { code, err } = await runMain(['serve', campaign(t), '--referee', 'robot'])

  assert.equal(code, 2)
  assert.ok(err.endsWith("solo-harness serve: error: argument --referee: invalid choice: 'robot' (choose from sdk, none, scripted)"), err)
})
