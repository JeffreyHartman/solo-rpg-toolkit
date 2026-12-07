/**
 * Tests for `main`, the `solo-harness` command line of the TypeScript server. Ported from `tests/test_harness_cli.py`.
 * The serve tests pass `--referee none`. The tests of `demo` come with #163, of the Referee model, effort and the
 * Agent SDK Referee with #162, of the campaigns folder, the saved folder, the library and per-campaign dice with #158,
 * and of the Books screen with #160. The script file test serves one OSE
 * campaign folder with an empty party, since `--campaigns` and `new_campaign` come with #158.
 */
import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { WebSocket } from 'ws'
import { main, type MainDeps } from '../src/main.ts'
import { loads } from '../src/python.ts'
import type { PluginFactory } from '../src/registry.ts'
import type { App } from '../src/server.ts'
import type { State } from '../src/state.ts'
import { DEFAULT_TABLES, MAP, writeTables } from './flextale-fakes.ts'
import { connectTo, makeCampaign, tempFolder } from './fixtures.ts'

/** `main` with `argv`, a `run` that only records its host and port, and a fixed LAN address. */
async function runMain(argv: string[], lanIp = '192.168.1.40', plugins?: Record<string, PluginFactory>, over: Partial<MainDeps> = {}) {
  const calls: [string, number][] = []
  const apps: App[] = []
  const out: string[] = []
  const err: string[] = []
  const deps: MainDeps = {
    repo: '/repo',
    run: (app, host, port) => {
      apps.push(app)
      calls.push([host, port])
      return Promise.resolve()
    },
    lanIp: () => Promise.resolve(lanIp),
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
    env: {},
    home: '/home/nobody',
    ...(plugins === undefined ? {} : { plugins }),
    ...over,
  }
  const code = await main(argv, deps)
  return { code, calls, apps, out: out.join('\n'), err: err.join('\n') }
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

test('serve reads flextale tables from the data folder main is given', async (t) => {
  const root = tempFolder(t)
  // The server rolls unseeded dice, so every encounter roll must land on a table this test writes.
  const quiet: [number, number, string][] = [[1, 20, 'No Encounter']]
  writeTables(join(root, 'xdg', 'solo-rpg-toolkit', 'flextale'), {
    ...DEFAULT_TABLES, 'hallway-encounter-a': quiet, 'chamber-encounter-a': quiet, 'dead-end-encounter-a': quiet,
  })
  const folder = makeCampaign(join(root, 'campaign'), { plugins: ['ose', 'flextale'], mapData: MAP, start: 'start' })

  const { apps } = await runMain(['serve', folder, '--referee', 'none'], '10.0.0.2', undefined, {
    env: { XDG_DATA_HOME: join(root, 'xdg') }, home: join(root, 'home'),
  })
  const app = apps[0]!
  const port = await app.listen(0, '127.0.0.1')
  t.after(app.stop)
  const client = await connectTo(port)
  await client.receive()
  client.send({ type: 'act', command: { type: 'move', to: 'area-2' } })
  const reply = await client.receive()

  assert.equal(reply.type, 'events', JSON.stringify(reply))
})

test('a script file sets the dice and the scripted referee turns', async (t) => {
  const script = join(tempFolder(t), 'script.json')
  writeFileSync(script, JSON.stringify({
    dice: [...Array<number>(18).fill(3), 4],
    referee: [[{ say: 'Welcome.' }, { call: { tool: 'mcp__engine__state', input: {} } }]],
  }))
  const folder = makeCampaign(join(tempFolder(t), 'scripted'), { plugins: ['ose'], party: [] })
  const { code, apps } = await runMain(['serve', folder, '--referee', 'scripted', '--script', script])
  assert.equal(code, 0)
  const app = apps[0]!
  const port = await app.listen(0, '127.0.0.1')
  t.after(app.stop)

  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`)
  type Seen = { type: string; state?: State; event?: { type: string; text?: string } }
  const seen: Seen[] = []
  const done = new Promise<void>((resolve) => {
    ws.on('message', (data: Buffer) => {
      const message = loads(data.toString()) as unknown as (typeof seen)[number] & { running?: boolean }
      if (message.type === 'snapshot') {
        ws.send(JSON.stringify({
          type: 'act',
          command: { type: 'procedure', name: 'create_character', inputs: { class: 'Fighter', character_name: 'Brannoc' } },
        }))
        ws.send(JSON.stringify({ type: 'ask' }))
      } else seen.push(message)
      if (message.type === 'turn' && message.running === false) resolve()
    })
  })
  await done
  ws.close()

  const member = seen.find((m) => m.type === 'events')!.state!.party.members[0]!
  assert.equal((member.abilities as Record<string, number>).STR, 9)
  const texts = seen.filter((m) => m.type === 'referee' && m.event!.type === 'text').map((m) => m.event!.text)
  assert.deepEqual(texts, ['Welcome.'])
  assert.ok(seen.some((m) => m.type === 'referee' && m.event!.type === 'tool_result'))
})

test('a missing script file names it as python does', async (t) => {
  const script = join(tempFolder(t), 'nothing.json')

  const { err } = await runMain(['serve', campaign(t), '--referee', 'scripted', '--script', script])

  assert.equal(err, `solo-harness: cannot read script file ${script}: [Errno 2] No such file or directory: '${script}'`)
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

test('scripted referee needs a script', async (t) => {
  const { code, err } = await runMain(['serve', campaign(t), '--referee', 'scripted'])
  assert.equal(code, 1)
  assert.ok(err.includes('--script'), err)
})

for (const [content, expected] of [
  [null, 'cannot read'],
  ['{not json', 'not valid JSON'],
  ['[]', 'JSON object'],
  ['{"dice": "abc"}', 'dice'],
  ['{"dice": [1, "x"]}', 'dice'],
  ['{"dice": [true]}', 'dice'],
  ['{"dice": [1.0]}', 'dice'],
  ['{"referee": {}}', 'referee'],
] as const) {
  test(`a bad script file exits one with a message [${content}]`, async (t) => {
    const root = tempFolder(t)
    const script = join(root, 'script.json')
    if (content !== null) writeFileSync(script, content)
    t.after(() => rmSync(script, { force: true }))
    const { code, err } = await runMain([
      'serve', makeCampaign(join(root, 'campaign')), '--referee', 'scripted', '--script', script,
    ])
    assert.equal(code, 1)
    assert.ok(err.includes(expected), err)
  })
}

test('a referee that is not a choice is a usage error of serve', async (t) => {
  const { code, err } = await runMain(['serve', campaign(t), '--referee', 'robot'])

  assert.equal(code, 2)
  assert.ok(err.endsWith("solo-harness serve: error: argument --referee: invalid choice: 'robot' (choose from sdk, none, scripted)"), err)
})
