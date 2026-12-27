/**
 * Tests for `main`, the `solo-harness` command line of the TypeScript server. Ported from `tests/test_harness_cli.py`.
 * The serve tests pass `--referee none`, except the tests of the Referee model and effort, which record the Agent SDK
 * Referee that `main` makes.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'
import { main, type MainDeps } from '../src/main.ts'
import type { PluginFactory } from '../src/registry.ts'
import type { App } from '../src/server.ts'
import type { State } from '../src/state.ts'
import { ScriptedReferee } from '../src/referee/scripted.ts'
import type { RefereeClient } from '../src/referee/sdk.ts'
import type { Options, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { DEFAULT_TABLES, MAP, writeTables } from './flextale-fakes.ts'
import { connectTo, makeCampaign, NO_WANDERING_PLUGINS, openTestCampaign, reopen, tempFolder, type Client, one } from './fixtures.ts'
import { CampaignPaths, loadState, STATE_VERSION } from '../src/campaign.ts'
import { activeMap, activeMapId, partyArea } from '../src/mapstate.ts'

const REPO = fileURLToPath(new URL('../../..', import.meta.url))

/**
 * `main` with `argv`, a `run` that only records its host and port, and a fixed LAN address. The working folder does not
 * exist, so a relative campaigns folder that a test leaves in `argv` fails and writes nothing.
 */
async function runMain(argv: string[], lanIp = '192.168.1.40', plugins?: Record<string, PluginFactory>, extra: Partial<MainDeps> = {}) {
  const calls: [string, number][] = []
  const apps: App[] = []
  const out: string[] = []
  const err: string[] = []
  const deps: MainDeps = {
    repo: REPO,
    run: (app, host, port, listening) => {
      apps.push(app)
      calls.push([host, port])
      listening(port)
      return Promise.resolve()
    },
    lanIp: () => Promise.resolve(lanIp),
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
    env: {},
    home: '/home/nobody',
    cwd: '/nonexistent-cwd',
    ...(plugins === undefined ? {} : { plugins }),
    ...extra,
  }
  const code = await main(argv, deps)
  return { code, calls, apps, out: out.join('\n'), err: err.join('\n') }
}

const ROLL_SCORES = { type: 'ose.roll_scores', method: '3d6' }
const CREATE_FIGHTER = { type: 'procedure', name: 'ose.create_character', inputs: { class: 'Fighter', character_name: 'Brannoc' } }

/** Listen with `app` on a free port until the end of the test `t`, and connect to it. */
async function serve(t: TestContext, app: App): Promise<Client> {
  const port = await app.listen(0, '127.0.0.1')
  t.after(app.stop)
  return connectTo(port)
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

test('serve says once how many stat blocks the bestiary read, and names the headings that it could not read', async (t) => {
  const rules = tempFolder(t)
  mkdirSync(join(rules, 'ose'))
  const grib = '**AC** 6 [13], **HD** 1 (4hp), **Att** 1 × nip (1d6), **THAC0** 19 [0], **NA** 2d4 (4d6)'
  const monsters = { Grib: grib, 'Grib King': grib.replace('6 [13]', 'None'), 'Grib Song': 'Gribs hum at dusk.' }
  writeFileSync(join(rules, 'ose', 'monsters.md'), Object.entries(monsters).map(([name, text]) => `## ${name}\n\n${text}\n`).join('\n'))

  const { out } = await runMain(['serve', campaign(t), '--port', '8123', '--referee', 'none', '--rules', rules])

  assert.deepEqual(out.split('\n').filter((line) => line.startsWith('OSE bestiary')), [
    'OSE bestiary: 1 monster stat blocks read from the rules library. Not read: Grib King.',
  ])
})

test('demo creates a campaign the engine can walk', async (t) => {
  const folder = join(tempFolder(t), 'demo')

  assert.equal((await runMain(['demo', folder])).code, 0)

  const engine = reopen(folder, undefined, NO_WANDERING_PLUGINS)
  const first = engine.availableActions()[0]!
  engine.act(first.command)
  assert.equal(partyArea(engine.state()), first.command.to)
})

test('the demo campaign saves its fixed map in the new format', async (t) => {
  const folder = join(tempFolder(t), 'demo')

  await runMain(['demo', folder])

  const state = loadState(new CampaignPaths(folder))
  assert.equal(state.version, STATE_VERSION)
  assert.deepEqual(new Set(Object.keys(activeMap(state).areas)), new Set(['gate', 'hall', 'well', 'crypt', 'cells', 'vault']))
  assert.equal(partyArea(state), 'gate')
})

test('the demo map has a polygon terrain tags a ground and features', async (t) => {
  const folder = join(tempFolder(t), 'demo')

  await runMain(['demo', folder])

  const demo = activeMap(loadState(new CampaignPaths(folder)))
  const areas = Object.values(demo.areas)
  assert.ok(demo.ground)
  assert.ok(areas.some((a) => (a.shape ?? []).some((part) => 'poly' in part)))
  assert.ok(new Set(areas.filter((a) => 'terrain' in a).map((a) => a.terrain)).size >= 2)
  assert.ok(new Set(areas.flatMap((a) => a.features ?? []).filter((f) => 'kind' in f).map((f) => f.kind)).size >= 2)
})

test('the demo map has a door of each state a secret door a trap and an open gap', async (t) => {
  const folder = join(tempFolder(t), 'demo')

  await runMain(['demo', folder])

  const { connections } = activeMap(loadState(new CampaignPaths(folder)))
  const doors = connections.filter((c) => 'door' in c).map((c) => c.door!)
  assert.deepEqual(new Set(doors.map((d) => d.state)), new Set(['closed', 'locked', 'open']))
  assert.ok(doors.some((d) => d.secret === 'hidden'))
  assert.ok(doors.some((d) => d.trap?.state === 'hidden'))
  assert.ok(connections.some((c) => !('door' in c)))
})

test('the demo campaign turns on both ose optional rules', async (t) => {
  const folder = join(tempFolder(t), 'demo')
  await runMain(['demo', folder])

  const options = reopen(folder, undefined, NO_WANDERING_PLUGINS).settings().options ?? []
  const rules = new Map(options.filter((r) => r.section === 'ose').map((r) => [r.key, r.value]))
  assert.deepEqual(rules, new Map([['ascending_ac', 'on'], ['variable_weapon_damage', 'on']]))
})

test('the demo takes another ruleset by name', async (t) => {
  const folder = join(tempFolder(t), 'demo')

  assert.equal((await runMain(['demo', folder, '--ruleset', 'fake'])).code, 0)

  const engine = reopen(folder, undefined, NO_WANDERING_PLUGINS)
  assert.deepEqual(engine.fieldSpecs().member.map((f) => f.key), ['name', 'grit', 'pack', 'items'])
})

test('the demo campaign has a staircase down to a second map and back', async (t) => {
  const folder = join(tempFolder(t), 'demo')

  await runMain(['demo', folder])
  const engine = reopen(folder, undefined, NO_WANDERING_PLUGINS)
  for (const step of ['hall', 'crypt']) engine.act({ type: 'move', to: step })
  const down = one(engine.availableActions().filter((a) => 'link' in a.command))
  engine.act(down.command)
  const up = one(engine.availableActions().filter((a) => 'link' in a.command))
  engine.act(up.command)

  assert.equal(activeMapId(engine.state()), 'level-1')
  assert.equal(partyArea(engine.state()), 'crypt')
  assert.equal(engine.state().maps['level-2']!.facts['ose.dungeon_level'], 2)
})

test('the demo maps get the ruleset as their stocker when it is one', async (t) => {
  const ose = join(tempFolder(t), 'ose')
  const fake = join(tempFolder(t), 'fake')

  await runMain(['demo', ose])
  await runMain(['demo', fake, '--ruleset', 'fake'])

  const stockers = (folder: string) => Object.values(loadState(new CampaignPaths(folder)).maps).map((m) => m.stocker)
  assert.deepEqual(stockers(ose), ['ose', 'ose'])
  assert.deepEqual(stockers(fake), [null, null])
})

test('the demo prints the campaign folder as python prints the path', async (t) => {
  const folder = join(tempFolder(t), 'demo')

  const { out } = await runMain(['demo', `${folder}/./`])

  assert.equal(out, `Demo campaign created at ${folder}. Run: solo-harness serve ${folder}`)
})

for (const ruleset of ['nope', 'flextale', '__proto__', 'toString']) {
  test(`the demo refuses a name that is not a ruleset [${ruleset}]`, async (t) => {
    const folder = join(tempFolder(t), 'demo')

    const { code, err } = await runMain(['demo', folder, '--ruleset', ruleset])

    assert.equal(code, 1)
    assert.equal(err, `solo-harness: no ruleset '${ruleset}'`)
    assert.equal(existsSync(folder), false)
  })
}

test('the demo refuses a folder that holds a campaign', async (t) => {
  const folder = join(tempFolder(t), 'demo')
  await runMain(['demo', folder])

  const { code, err } = await runMain(['demo', folder])

  assert.equal(code, 1)
  assert.equal(err, `solo-harness: a campaign already exists at ${folder}`)
})

const DEMO_USAGE = 'usage: solo-harness demo [-h] [--ruleset RULESET] campaign'
const TOP_USAGE = 'usage: solo-harness [-h] {serve,demo} ...'

for (const [argv, expected] of [
  [['demo'], `${DEMO_USAGE}\nsolo-harness demo: error: the following arguments are required: campaign`],
  [['demo', '--ruleset'], `${DEMO_USAGE}\nsolo-harness demo: error: argument --ruleset: expected one argument`],
  [['demo', 'a', 'b'], `${TOP_USAGE}\nsolo-harness: error: unrecognized arguments: b`],
  [['demo', 'a', '--nope'], `${TOP_USAGE}\nsolo-harness: error: unrecognized arguments: --nope`],
] as const) {
  test(`a bad demo command line is a usage error with exit code 2 [${argv.join(' ')}]`, async () => {
    const { code, err } = await runMain([...argv])

    assert.equal(code, 2)
    assert.equal(err, expected)
  })
}

const SERVE_USAGE = 'usage: solo-harness serve [-h] [--campaigns CAMPAIGNS] [--port PORT]'

for (const [argv, usage] of [
  [['-h'], TOP_USAGE],
  [['--help'], TOP_USAGE],
  [['-h', 'extra'], TOP_USAGE],
  [['serve', '-h'], SERVE_USAGE],
  [['--port', '1', '--help'], SERVE_USAGE],
  [['serve', '--nope', '-h'], SERVE_USAGE],
  [['demo', '-h'], DEMO_USAGE],
] as const) {
  test(`help prints the argparse help and exits 0 [${argv.join(' ')}]`, async () => {
    const { code, out, err, calls } = await runMain([...argv])

    assert.equal(code, 0)
    assert.equal(err, '')
    assert.deepEqual(calls, [])
    assert.equal(out.split('\n')[0], usage)
    assert.match(out, /-h, --help +show this help message and exit/)
  })
}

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
  const root = tempFolder(t)
  const script = join(root, 'script.json')
  writeFileSync(script, JSON.stringify({
    dice: [...Array<number>(18).fill(3), 4, 3, 4, 4],
    referee: [[{ say: 'Welcome.' }, { call: { tool: 'mcp__engine__state', input: {} } }]],
  }))
  const { apps } = await runMain(
    ['serve', '--campaigns', join(root, 'campaigns'), '--referee', 'scripted', '--script', script], '10.0.0.2', undefined, { home: join(root, 'home') },
  )
  const client = await serve(t, apps[0]!)
  await client.receive()
  client.send({ type: 'new_campaign', name: 'Scripted', ruleset: 'ose', modules: [] })
  await client.receive()
  client.send({ type: 'act', command: ROLL_SCORES })
  await client.receive()
  client.send({ type: 'act', command: CREATE_FIGHTER })
  const member = ((await client.receive()) as unknown as { state: State }).state.party.members[0]!
  client.send({ type: 'ask' })
  const seen: Record<string, unknown>[] = []
  for (let n = 0; n < 5; n++) seen.push((await client.receive()) as Record<string, unknown>)

  assert.equal((member.abilities as Record<string, number>).STR, 9)
  const texts = seen
    .filter((m) => m.type === 'referee' && (m.event as { type: string }).type === 'text')
    .map((m) => (m.event as { text: string }).text)
  assert.deepEqual(texts, ['Welcome.'])
})

test('a missing script file names it as python does', async (t) => {
  const script = join(tempFolder(t), 'nothing.json')

  const { err } = await runMain(['serve', campaign(t), '--referee', 'scripted', '--script', script])

  assert.equal(err, `solo-harness: cannot read script file ${script}: [Errno 2] No such file or directory: '${script}'`)
})

test('serve prints the campaign folder as it was given', async (t) => {
  const folder = campaign(t)
  const { out } = await runMain(['serve', folder, '--referee', 'none'])

  assert.ok(out.split('\n').at(-1)!.startsWith(`Harness for ${folder}: `), out)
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

/** `main` serving `root` with the Agent SDK Referee, and the model and effort of each Referee that it makes. */
async function serveRecorded(root: string, ...flags: string[]) {
  const seen: [string, string][] = []
  const sdkReferee: MainDeps['sdkReferee'] = (_engine, _paths, model, effort) => {
    seen.push([model, effort])
    return new ScriptedReferee(_engine, _paths)
  }
  const ran = await runMain(['serve', root, ...flags], undefined, undefined, { sdkReferee })
  return { ...ran, seen }
}

test('serve gives the Agent SDK Referee the environment of main', async (t) => {
  const seen: Options[] = []
  const sdkClient = (options: Options): RefereeClient => {
    seen.push(options)
    const done = { type: 'result', subtype: 'success', is_error: false } as unknown as SDKMessage
    return {
      connect: () => Promise.resolve(),
      query: () => Promise.resolve(),
      receiveResponse: async function* () {
        yield await Promise.resolve(done)
      },
      disconnect: () => Promise.resolve(),
      setModel: () => Promise.resolve(),
      getContextUsage: () => Promise.resolve({ totalTokens: 1 }),
    }
  }
  const { code, apps } = await runMain(['serve', campaign(t), '--referee', 'sdk'], undefined, undefined, { env: { PATH: '/main/bin' }, sdkClient })
  const client = await serve(t, apps[0]!)

  client.send({ type: 'say', text: 'I look around.' })
  for (let message = await client.receive(); !(message.type === 'referee' && message.event.type === 'done'); message = await client.receive());

  assert.equal(code, 0)
  assert.equal(seen[0]!.env!.PATH, '/main/bin')
})

test('serve starts the referee with the campaign model and effort', async (t) => {
  const root = campaign(t)
  const engine = openTestCampaign(root)
  engine.changeSetting('referee', 'model', 'opus')
  engine.changeSetting('referee', 'effort', 'high')

  const { code, seen } = await serveRecorded(root)

  assert.equal(code, 0)
  assert.deepEqual(seen, [['opus', 'high']])
})

test('serve flags change the campaign model and effort', async (t) => {
  const root = campaign(t)

  const { seen } = await serveRecorded(root, '--model', 'haiku', '--effort', 'medium')

  assert.deepEqual(seen, [['haiku', 'medium']])
  assert.equal(openTestCampaign(root).settings().referee.model, 'haiku')
})

test('a model flag the settings refuse exits with the setting error', async (t) => {
  const root = campaign(t)

  const { code, err, seen } = await serveRecorded(root, '--model', 'gpt')

  assert.equal(code, 1)
  assert.ok(err.startsWith('solo-harness: '), err)
  assert.deepEqual(seen, [])
})

test('the model and effort flags change nothing with no sdk referee', async (t) => {
  const root = campaign(t)

  const { code } = await runMain(['serve', root, '--referee', 'none', '--model', 'haiku'])

  assert.equal(code, 0)
  assert.equal(openTestCampaign(root).settings().referee.model, 'sonnet')
})

test('serve with a campaign folder and no campaign starts on the library', async (t) => {
  const root = tempFolder(t)
  const { code, apps } = await runMain(['serve', '--campaigns', join(root, 'campaigns'), '--referee', 'none'], '10.0.0.2', undefined, { home: root })

  assert.equal(code, 0)
  const client = await serve(t, apps[0]!)
  assert.equal((await client.receive()).type, 'library')
})

/** The abilities of the fighters of two campaigns that a library started by `main` with `--seed seed` opens one after the other. */
async function fighterAbilities(t: TestContext, seed: string): Promise<unknown[]> {
  const root = tempFolder(t)
  const { apps } = await runMain(
    ['serve', '--campaigns', join(root, 'campaigns'), '--referee', 'none', '--seed', seed], '10.0.0.2', undefined, { home: join(root, 'home') },
  )
  const client = await serve(t, apps[0]!)
  await client.receive()
  const abilities: unknown[] = []
  for (const name of ['First Delve', 'Second Delve']) {
    client.send({ type: 'new_campaign', name, ruleset: 'ose', modules: [] })
    await client.receive()
    client.send({ type: 'act', command: ROLL_SCORES })
    await client.receive()
    client.send({ type: 'act', command: CREATE_FIGHTER })
    abilities.push(((await client.receive()) as unknown as { state: State }).state.party.members[0]!.abilities)
  }
  return abilities
}

test('each campaign the library opens gets its own dice', async (t) => {
  const abilities = await fighterAbilities(t, '7')

  assert.notDeepEqual(abilities[0], abilities[1])
})

test('the same seed gives the same characters and another seed gives other ones', async (t) => {
  const first = await fighterAbilities(t, '7')

  assert.deepEqual(await fighterAbilities(t, '7'), first)
  assert.notDeepEqual(await fighterAbilities(t, '8'), first)
})

/** `main` with the user config of `root/config`, the home folder `root/home`, and `prompt` as the terminal. */
function libraryMain(root: string, argv: string[], prompt?: (question: string) => string) {
  const extra: Partial<MainDeps> = { env: { XDG_CONFIG_HOME: join(root, 'config') }, home: join(root, 'home'), cwd: root }
  if (prompt !== undefined) extra.prompt = (question) => Promise.resolve(prompt(question))
  return runMain(argv, '10.0.0.2', undefined, extra)
}

function savedFolder(root: string): unknown {
  return (JSON.parse(readFileSync(join(root, 'config', 'solo-rpg-toolkit', 'harness.json'), 'utf8')) as { campaigns: unknown }).campaigns
}

test('serve with campaigns saves the folder and a bare command serves it', async (t) => {
  const root = tempFolder(t)
  const campaigns = join(root, 'mine')

  assert.equal((await libraryMain(root, ['serve', '--campaigns', campaigns, '--referee', 'none'])).code, 0)
  assert.equal(savedFolder(root), campaigns)

  const bare = await libraryMain(root, ['--referee', 'none'])
  assert.equal(bare.code, 0)
  assert.ok(bare.out.split('\n').at(-1)!.startsWith(`Harness for ${campaigns}:`), bare.out)
})

// The Python tests run a bare command with the default Agent SDK Referee. These pass `--referee none`, so no test makes a real one.
test('a bare command with nothing saved asks once makes the folder and saves it', async (t) => {
  const root = tempFolder(t)
  const questions: string[] = []
  const prompt = (question: string) => {
    questions.push(question)
    return ''
  }

  assert.equal((await libraryMain(root, ['--referee', 'none'], prompt)).code, 0)
  assert.equal((await libraryMain(root, ['--referee', 'none'], prompt)).code, 0)

  const folder = join(root, 'home', 'solo-campaigns')
  assert.deepEqual(questions, ['Where do you want to keep your campaigns? [~/solo-campaigns] '])
  assert.ok(statSync(folder).isDirectory())
  assert.equal(savedFolder(root), folder)
})

test('the answer to the question names the campaigns folder', async (t) => {
  const root = tempFolder(t)

  assert.equal((await libraryMain(root, ['serve', '--referee', 'none'], () => '~/games/osr')).code, 0)

  assert.equal(savedFolder(root), join(root, 'home', 'games', 'osr'))
  assert.ok(statSync(join(root, 'home', 'games', 'osr')).isDirectory())
})

test('serve with nothing saved and no terminal names the campaigns flag', async (t) => {
  const root = tempFolder(t)

  const { code, err } = await libraryMain(root, ['serve'])

  assert.equal(code, 1)
  assert.ok(err.includes('--campaigns'), err)
  assert.ok(!existsSync(join(root, 'config')))
})

test('a single campaign folder does not change the saved folder', async (t) => {
  const root = tempFolder(t)
  await libraryMain(root, ['serve', '--campaigns', join(root, 'mine'), '--referee', 'none'])
  const folder = makeCampaign(join(root, 'campaign'), { plugins: ['ose'] })

  assert.equal((await libraryMain(root, ['serve', folder, '--referee', 'none'])).code, 0)
  assert.equal((await libraryMain(root, [folder, '--referee', 'none'])).code, 0)

  assert.equal(savedFolder(root), join(root, 'mine'))
})

test('a bad script does not change the saved campaigns folder', async (t) => {
  const root = tempFolder(t)
  await libraryMain(root, ['serve', '--campaigns', join(root, 'mine'), '--referee', 'none'])

  const argv = ['serve', '--campaigns', join(root, 'other'), '--referee', 'scripted', '--script', 'missing.json']
  const { code, err } = await libraryMain(root, argv)

  assert.equal(code, 1)
  assert.ok(err.includes('missing.json'), err)
  assert.equal(savedFolder(root), join(root, 'mine'))
})

test('campaigns that names a file fails and keeps the saved folder', async (t) => {
  const root = tempFolder(t)
  await libraryMain(root, ['serve', '--campaigns', join(root, 'mine'), '--referee', 'none'])
  writeFileSync(join(root, 'notes.txt'), 'x')

  const { code, err } = await libraryMain(root, ['serve', '--campaigns', join(root, 'notes.txt'), '--referee', 'none'])

  assert.equal(code, 1)
  assert.ok(err.includes('notes.txt'), err)
  assert.equal(savedFolder(root), join(root, 'mine'))
})

test('an answer that names a file is an error', async (t) => {
  const root = tempFolder(t)
  writeFileSync(join(root, 'notes.txt'), 'x')

  const { code, err } = await libraryMain(root, ['serve', '--referee', 'none'], () => join(root, 'notes.txt'))

  assert.equal(code, 1)
  assert.ok(err.includes('notes.txt'), err)
  assert.ok(!existsSync(join(root, 'config')))
})

test('a config folder that cannot be made is an error', async (t) => {
  const root = tempFolder(t)
  writeFileSync(join(root, 'config'), 'not a folder')

  const { code, err } = await libraryMain(root, ['serve', '--campaigns', join(root, 'mine'), '--referee', 'none'])

  assert.equal(code, 1)
  assert.ok(err.includes('harness config'), err)
})

test('serve with campaigns replaces a config that does not parse', async (t) => {
  const root = tempFolder(t)
  const config = join(root, 'config', 'solo-rpg-toolkit', 'harness.json')
  mkdirSync(dirname(config), { recursive: true })
  writeFileSync(config, '{ not json')

  assert.equal((await libraryMain(root, ['serve', '--campaigns', join(root, 'mine'), '--referee', 'none'])).code, 0)

  assert.equal(savedFolder(root), join(root, 'mine'))
})

/** The id and title of each row that the Books screen of `app` sends. */
async function bookRows(t: TestContext, app: App): Promise<[string, string][]> {
  const ws = await serve(t, app)
  await ws.receive()
  ws.send({ type: 'books' })
  const reply = await ws.receive()
  assert.equal(reply.type, 'books')
  return reply.importers.map((row) => [row.id, row.title])
}

const BOOK_ROWS: [string[], [string, string][]][] = [
  [[], [
    ['ose-classic', 'OSE Classic Fantasy'], ['ose-advanced', 'OSE Advanced Fantasy'], ['ose-tomes', 'OSE Tomes'],
    ['flextale', 'FlexTale QuickStart'],
  ]],
  [['--test-importers'], [
    ['ose-classic', 'OSE Classic Fantasy'], ['ose-advanced', 'OSE Advanced Fantasy'], ['ose-tomes', 'OSE Tomes'],
    ['flextale', 'FlexTale QuickStart'],
    ['fake', 'Fake Rules'],
  ]],
]

for (const [flags, rows] of BOOK_ROWS) {
  test(`serve gives the books screen the ose rows and the test row only on request [${flags.join(' ')}]`, async (t) => {
    const root = tempFolder(t)
    const { apps } = await runMain(
      ['serve', '--campaigns', join(root, 'c'), '--rules', join(root, 'rules'), '--referee', 'none', ...flags], undefined, undefined,
      { env: { XDG_CONFIG_HOME: join(root, 'config') }, home: root },
    )

    assert.deepEqual(await bookRows(t, apps[0]!), rows)
  })
}

/** A `run` that fails as `listen` does on each port of `taken`, and records the ports it tried. */
function busyPorts(taken: (port: number) => boolean) {
  const tried: number[] = []
  const run: MainDeps['run'] = (_app, _host, port, listening) => {
    tried.push(port)
    if (taken(port)) return Promise.reject(Object.assign(new Error('in use'), { syscall: 'listen', code: 'EADDRINUSE', errno: -98 }))
    listening(port)
    return Promise.resolve()
  }
  return { tried, run }
}

test('serve with no port takes the first free port from 8765 up and prints it', async (t) => {
  const { tried, run } = busyPorts((port) => port < 8767)

  const { code, out, err } = await runMain(['serve', campaign(t), '--referee', 'none'], undefined, undefined, { run })

  assert.equal(code, 0)
  assert.deepEqual(tried, [8765, 8766, 8767])
  assert.match(out, /http:\/\/192\.168\.1\.40:8767\/$/)
  assert.equal(err, '')
})

test('serve with no port and 20 ports in use prints the error for the last one', async (t) => {
  const { tried, run } = busyPorts(() => true)

  const { code, out, err } = await runMain(['serve', campaign(t), '--referee', 'none'], undefined, undefined, { run })

  assert.equal(code, 3)
  assert.equal(tried.length, 20)
  assert.equal(out, '')
  assert.match(err, /\('0\.0\.0\.0', 8784\): address already in use$/)
})

test('serve with --port tries only that port', async (t) => {
  const { tried, run } = busyPorts(() => true)

  const { code, out } = await runMain(['serve', campaign(t), '--port', '9000', '--referee', 'none'], undefined, undefined, { run })

  assert.equal(code, 3)
  assert.deepEqual(tried, [9000])
  assert.equal(out, '')
})

test('serve on a port in use prints the error of uvicorn and exits 3', async (t) => {
  const taken = createServer()
  await new Promise<void>((resolve) => taken.listen(0, '0.0.0.0', resolve))
  t.after(() => taken.close())
  const { port } = taken.address() as AddressInfo
  const run: MainDeps['run'] = (app, host, at, listening) => app.listen(at, host).then(listening).then(app.stop)

  const { code, out, err } = await runMain(['serve', campaign(t), '--port', String(port), '--referee', 'none'], undefined, undefined, { run })

  assert.equal(code, 3)
  assert.equal(out, '')
  assert.equal(err, `ERROR:    [Errno 98] error while attempting to bind on address ('0.0.0.0', ${port}): address already in use`)
})
