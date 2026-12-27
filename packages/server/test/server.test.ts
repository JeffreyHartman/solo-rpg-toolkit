/**
 * Tests for the WebSocket messages of `createApp`, through a real socket. The campaign of these tests has the OSE
 * ruleset with no wandering checks. The tests of the Referee are in `server-referee.test.ts`.
 */
import assert from 'node:assert/strict'
import fs, { chmodSync, mkdirSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { connect as connectTcp, type Socket } from 'node:net'
import { get as httpGet, request as httpRequest } from 'node:http'
import { join, relative } from 'node:path'
import { test, type TestContext } from 'node:test'
import { WebSocket } from 'ws'
import type { Combat, ServerMessage } from '@solo-rpg/shared/protocol'
import { CampaignPaths, loadJson, writeJson } from '../src/campaign.ts'
import type { Engine } from '../src/engine.ts'
import { Library } from '../src/library.ts'
import { ScriptedDice } from '../src/rng.ts'
import { addMap, areas, partyArea } from '../src/mapstate.ts'
import type { GameMap, State } from '../src/state.ts'
import { createApp } from '../src/server.ts'
import { BUILTIN_PLUGINS, bareEngine, connectTo, makeCampaign, oseEngine, reopen, serveApp, tempFolder, type Client } from './fixtures.ts'

type Of<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>

/** The next message of `client`, which must be of type `type`. */
async function expectMessage<T extends ServerMessage['type']>(client: Client, type: T): Promise<Of<T>> {
  const message = await client.receive()
  assert.equal(message.type, type, JSON.stringify(message))
  return message as Of<T>
}

/** A client of a server on a bare campaign, with the snapshot it got first. */
async function connected(t: TestContext, engine: Engine = oseEngine(t)) {
  const client = await (await serveApp(t, engine)).connect()
  return { client, hello: await expectMessage(client, 'snapshot') }
}

const moveIds = (actions: { id: string }[]) => actions.map((a) => a.id).filter((id) => id.startsWith('move:'))

test('a new connection gets the state and available actions', async (t) => {
  const { hello } = await connected(t)

  assert.equal(partyArea(hello.state as unknown as State), 'gate')
  assert.deepEqual(moveIds(hello.actions), ['move:hall'])
  const hp = hello.fields.member.find((f) => f.key === 'hp')!
  assert.deepEqual([hp.type, hp.min], ['track', 0])
})

test('the snapshot holds the creation form', async (t) => {
  const { hello } = await connected(t)

  assert.equal(hello.creation!.procedure, 'ose.create_character')
  assert.deepEqual(hello.creation!.inputs.map((i) => i.name), ['class', 'character_name', 'description'])
})

test('each snapshot and events message holds the status line of the ruleset', async (t) => {
  const { client, hello } = await connected(t)
  client.send({ type: 'act', command: { type: 'move', to: 'hall' } })
  const moved = await expectMessage(client, 'events')

  assert.deepEqual({ ...hello.status, time_units: hello.status.time_units.map((u) => u.key) }, {
    clock: 'Day 1, turn 1', light_sources: ['torch', 'lantern'], light_unit: { label: 'dungeon turn', plural: 'dungeon turns', seconds: 600 },
    time: 0, time_units: ['round', 'turn', 'day'],
  })
  assert.equal(moved.status.clock, 'Day 1, turn 2')
})

test('the snapshot holds the player view of the maps', async (t) => {
  const { hello } = await connected(t)

  const shown = hello.state.maps[hello.state.active_map!]!
  assert.deepEqual(Object.keys(shown.areas), ['gate'])
  assert.ok(!('plugins' in shown))
})

test('a move command returns its events with the new state', async (t) => {
  const { client } = await connected(t)

  client.send({ type: 'act', command: { type: 'move', to: 'hall' } })
  const reply = await expectMessage(client, 'events')

  assert.deepEqual(reply.events.map((e) => e.type), ['area_revealed', 'moved', 'time_passed'])
  assert.equal(partyArea(reply.state as unknown as State), 'hall')
  assert.deepEqual(new Set(moveIds(reply.actions)), new Set(['move:gate', 'move:crypt']))
})

test('each snapshot holds the routes that the map shows during a drag', async (t) => {
  const { client, hello } = await connected(t)

  client.send({ type: 'act', command: { type: 'move', to: 'hall' } })
  const moved = await expectMessage(client, 'events')
  client.send({ type: 'act', command: { type: 'drop', at: [12, 47] } })
  const dropped = await expectMessage(client, 'events')

  assert.deepEqual(hello.routes, {})
  assert.deepEqual(moved.routes, { gate: { areas: ['hall', 'gate'], connections: ['gate-hall'] } })
  assert.deepEqual(dropped.events.map((e) => e.type), ['moved', 'time_passed'])
  const token = dropped.state.maps['level-1']!.tokens.find((t) => t.kind === 'party')!
  assert.deepEqual([token.area, token.x, token.y], ['gate', 15, 45])
})

test('a refused command returns an error and the socket stays open', async (t) => {
  const { client } = await connected(t)

  client.send({ type: 'act', command: { type: 'move', to: 'crypt' } })
  const error = await expectMessage(client, 'error')
  client.send({ type: 'act', command: { type: 'move', to: 'hall' } })
  await expectMessage(client, 'events')

  assert.ok(error.message.includes('crypt'))
})

test('an unknown message type returns an error', async (t) => {
  const { client } = await connected(t)

  client.send({ type: 'dance' })

  assert.deepEqual(await client.receive(), { type: 'error', message: "unknown message type 'dance'" })
})

const WRONG_FIELD_TYPES: [Record<string, unknown>, string][] = [
  [{ type: 5 }, 'unknown message type 5'],
  [{ type: 'act', command: 'move' }, "no plugin handles command 'None'"],
  [{ type: 'act', command: { type: 'move', to: ['hall'] } }, "no connection from 'gate' to '['hall']'"],
  [{ type: 'answer', id: 7, answer: { yes: true } }, "no pending proposal '7'"],
  [{ type: 'answer_judgment', id: null, answer: 3 }, "no pending judgment call 'None'"],
  [{ type: 'set_setting', section: ['referee'], key: 3, value: 1 }, "no campaign setting section '['referee']'"],
  [{ type: 'set_preferences', layout: 'wide' }, 'The layout must be an object.'],
  [{ type: 'open_page', source: 5, key: 'x' }, 'no page source 5'],
  [{ type: 'open_page', source: 'rule', key: ['a'] }, "no rule '['a']' in the rule index"],
  [{ type: 'say', text: 5 }, 'No Referee is running for this campaign.'],
]

for (const [i, [message, expected]] of WRONG_FIELD_TYPES.entries()) {
  test(`a message with a wrong field type gets the error that the handler gives it [message${i}]`, async (t) => {
    const { client } = await connected(t)

    client.send(message)

    assert.deepEqual(await client.receive(), { type: 'error', message: expected })
  })
}

test('events reach every open connection', async (t) => {
  const server = await serveApp(t, bareEngine(t))
  const mover = await server.connect()
  const watcher = await server.connect()
  await expectMessage(mover, 'snapshot')
  await expectMessage(watcher, 'snapshot')

  mover.send({ type: 'act', command: { type: 'move', to: 'hall' } })
  await expectMessage(mover, 'events')
  const seen = await expectMessage(watcher, 'events')

  assert.equal(partyArea(seen.state as unknown as State), 'hall')
})

test('the built web app is served at the root', async (t) => {
  const dist = join(tempFolder(t), 'dist')
  mkdirSync(dist)
  writeFileSync(join(dist, 'index.html'), '<title>harness</title>')
  const { url } = await serveApp(t, bareEngine(t), dist)

  const response = await fetch(url)

  assert.equal(response.status, 200)
  assert.ok((await response.text()).includes('harness'))
})

test('free text with no referee returns an error', async (t) => {
  const { client } = await connected(t)

  client.send({ type: 'say', text: 'Hello?' })
  const error = await expectMessage(client, 'error')

  assert.ok(error.message.includes('Referee'))
})

const CREATION_ROLLS = [3, 3, 3, 4, 4, 4, 2, 2, 3, 5, 5, 4, 6, 5, 5, 3, 3, 4, 5, 3, 4, 4]

/** A server with no campaign open and a library in a temp folder of `t`. */
async function libraryClient(t: TestContext) {
  const library = new Library(join(tempFolder(t), 'campaigns'), BUILTIN_PLUGINS, () => new ScriptedDice([...CREATION_ROLLS]))
  return { app: await serveApp(t, null, null, null, library), library }
}

test('with no campaign open a connection gets the library', async (t) => {
  const { app, library } = await libraryClient(t)
  library.create('Old Delve', { ruleset: 'ose', modules: [] })

  const hello = await expectMessage(await app.connect(), 'library')

  assert.deepEqual(hello.plugins.ruleset, ['ose'])
  assert.deepEqual(hello.campaigns.map((c) => c.name), ['Old Delve'])
})

test('a campaign with a damaged state does not close the connection, and the others open', async (t) => {
  const { app, library } = await libraryClient(t)
  const bad = library.create('Bad', { ruleset: 'ose', modules: [] })
  const good = library.create('Good', { ruleset: 'ose', modules: [] })
  writeFileSync(new CampaignPaths(join(library.root, bad)).state, '{ not json')
  const client = await app.connect()

  const hello = await expectMessage(client, 'library')
  client.send({ type: 'open_campaign', id: bad })
  await expectMessage(client, 'error')
  client.send({ type: 'open_campaign', id: good })

  assert.deepEqual(hello.campaigns.map((c) => 'reason' in c), [true, false])
  await expectMessage(client, 'snapshot')
})

const INCOMPLETE_STATES: [string, (state: State) => void][] = [
  ['a map with no links', (state) => {
    for (const map of Object.values(state.maps)) delete (map as Partial<GameMap>).links
  }],
  ['a fight with no fields', (state) => (state.combat = {} as Combat)],
  ['plugin data with no keys', (state) => (state.ose = {})],
]

for (const [damage, change] of INCOMPLETE_STATES) {
  test(`a campaign whose state lacks keys is refused, and the server does not stay on it [${damage}]`, async (t) => {
    t.mock.method(console, 'error', () => {})
    const { app, library } = await libraryClient(t)
    const good = library.create('Good', { ruleset: 'ose', modules: [] })
    const paths = new CampaignPaths(makeCampaign(join(library.root, 'bad'), { plugins: ['ose'] }))
    const state = loadJson<State>(paths.state)
    change(state)
    writeJson(paths.state, state)
    const client = await app.connect()
    await expectMessage(client, 'library')

    client.send({ type: 'open_campaign', id: 'bad' })
    const { message } = await expectMessage(client, 'error')

    assert.ok(message.startsWith("The campaign 'bad' cannot be opened. Its files are damaged or from an older version of the harness ("), message)
    await expectMessage(await app.connect(), 'library')
    client.send({ type: 'open_campaign', id: good })
    await expectMessage(client, 'snapshot')
  })
}

test('a new campaign opens with an empty party and a character is made by procedure', async (t) => {
  const client = await (await libraryClient(t)).app.connect()
  await client.receive()
  client.send({ type: 'new_campaign', name: 'Delve', ruleset: 'ose', modules: ['flextale'] })
  const opened = await expectMessage(client, 'snapshot')
  client.send({ type: 'act', command: { type: 'ose.roll_scores', method: '3d6' } })
  const rolled = await expectMessage(client, 'events')
  client.send({ type: 'act', command: {
    type: 'procedure', name: 'ose.create_character', inputs: { class: 'Fighter', character_name: 'Brannoc' },
  } })
  const created = await expectMessage(client, 'events')

  assert.deepEqual(opened.state.party.members, [])
  assert.equal(rolled.creation!.roll!.kept!.method, '3d6')
  assert.deepEqual(created.state.party.members.map((m) => m.name), ['Brannoc'])
})

test('a refused new campaign returns an error and keeps the library open', async (t) => {
  const client = await (await libraryClient(t)).app.connect()
  await client.receive()
  client.send({ type: 'new_campaign', name: 'Bad', ruleset: 'flextale', modules: [] })

  await expectMessage(client, 'error')
})

test('open campaign switches every connection and list returns to the library', async (t) => {
  const { app, library } = await libraryClient(t)
  const id = library.create('Delve', { ruleset: 'ose', modules: [] })
  const client = await app.connect()
  await client.receive()
  client.send({ type: 'open_campaign', id })
  await expectMessage(client, 'snapshot')
  client.send({ type: 'list_campaigns' })

  await expectMessage(client, 'library')
})

test('opening a campaign with no save format version returns an error that says to start a new one', async (t) => {
  const { app, library } = await libraryClient(t)
  const id = library.create('Old Delve', { ruleset: 'ose', modules: [] })
  const paths = new CampaignPaths(join(library.root, id))
  const state = loadJson(paths.state)
  delete state.version
  writeJson(paths.state, state)
  const client = await app.connect()
  await client.receive()
  client.send({ type: 'open_campaign', id })
  const error = await expectMessage(client, 'error')
  client.send({ type: 'list_campaigns' })
  const listing = await expectMessage(client, 'library')

  assert.ok(error.message.includes('Start a new campaign'), error.message)
  assert.deepEqual(listing.campaigns.map((c) => c.name), ['Old Delve'])
})

test('act with no campaign open returns an error', async (t) => {
  const client = await (await libraryClient(t)).app.connect()
  await expectMessage(client, 'library')

  client.send({ type: 'act', command: { type: 'move', to: 'x' } })

  assert.deepEqual(await client.receive(), { type: 'error', message: 'No campaign is open.' })
})

test('an unexpected error in a command returns an error and the socket stays open', async (t) => {
  const engine = bareEngine(t)
  const realAct = engine.act.bind(engine)
  let calls = 0
  engine.act = (command, actor) => {
    calls += 1
    if (calls === 1) throw new Error('boom')
    return realAct(command, actor)
  }
  const { client } = await connected(t, engine)

  client.send({ type: 'act', command: { type: 'move', to: 'hall' } })
  const error = await expectMessage(client, 'error')
  client.send({ type: 'act', command: { type: 'move', to: 'hall' } })
  await expectMessage(client, 'events')

  assert.ok(error.message.includes('boom'))
})

test('the snapshot leaves out unknown areas and what FlexTale rolled', async (t) => {
  const engine = bareEngine(t, { plugins: ['ose', 'flextale'] })
  const state = engine.state()
  const secret = { kind: 'secret', status: 'noted', hidden: true, result: 'x', detail: null }
  state.flextale = { encounter: { rolls: [{ map: state.active_map, area: 'gate', outcomes: [secret] }], visited: {}, backtracks: 0 } }
  writeJson(engine.paths.state, state)

  const { hello } = await connected(t, reopen(engine.paths.root))

  assert.ok(!('crypt' in areas(hello.state as unknown as State)))
  assert.deepEqual((hello.state as unknown as State).flextale, {})
})

test('text that is not a JSON object drops the connection with no close frame', async (t) => {
  for (const text of ['{not json', '[1, 2]']) {
    const { client } = await connected(t)
    client.sendText(text)
    assert.equal(await client.closed, 1006, text)
  }
})

test('a url with a bad percent escape gets not found and the server continues', async (t) => {
  const dist = join(tempFolder(t), 'dist')
  mkdirSync(dist)
  writeFileSync(join(dist, 'index.html'), '<title>harness</title>')
  const { url, connect } = await serveApp(t, bareEngine(t), dist)

  const response = await fetch(`${url}%zz`)

  assert.equal(response.status, 404)
  assert.equal(await response.text(), 'Not Found')
  await expectMessage(await connect(), 'snapshot')
})

test('the first message keeps the order of integer-like map ids and area ids', async (t) => {
  const engine = bareEngine(t)
  const state = loadJson<State>(engine.paths.state)
  addMap(state, '10', { name: 'Ten', fog: 'known', areas: { b: { name: 'B' } } })
  addMap(state, '9', { name: 'Nine', fog: 'known', areas: { a: { name: 'A' } } })
  state.maps['level-1']!.areas['20'] = { name: 'Twenty', fog: 'known', shape: [{ rect: [200, 0, 10, 10] }] }
  state.maps['level-1']!.areas['3'] = { name: 'Three', fog: 'known', shape: [{ rect: [300, 0, 10, 10] }] }
  writeJson(engine.paths.state, state)

  const { hello } = await connected(t, reopen(engine.paths.root))

  assert.deepEqual(Object.keys(hello.state.maps), ['level-1', '10', '9'])
  assert.deepEqual(Object.keys(hello.state.maps['level-1']!.areas), ['gate', '20', '3'])
})

/** A web build in `folder/site/build` with `index.html` and `a.txt`, and a `secret.txt` in `folder`. */
function siteWithSecret(folder: string): string {
  const dist = join(folder, 'site', 'build')
  mkdirSync(dist, { recursive: true })
  writeFileSync(join(dist, 'index.html'), '<title>harness</title>')
  writeFileSync(join(dist, 'a.txt'), 'a')
  writeFileSync(join(folder, 'secret.txt'), 'secret')
  return dist
}

test('a relative web build serves no file from outside it', async (t) => {
  const dist = siteWithSecret(tempFolder(t))
  mkdirSync(join(dist, 'sub'))
  const before = process.cwd()
  process.chdir(join(dist, 'sub'))
  t.after(() => process.chdir(before))
  const { url } = await serveApp(t, bareEngine(t), '..')

  const response = await fetch(`${url}..%2f..%2fsecret.txt`)

  assert.equal(response.status, 404)
  assert.equal((await fetch(`${url}a.txt`)).status, 200)
})

test('a web build path with a trailing slash serves its files', async (t) => {
  const dist = siteWithSecret(tempFolder(t))
  const { url } = await serveApp(t, bareEngine(t), `${relative(process.cwd(), dist)}/`)

  assert.equal(await (await fetch(`${url}a.txt`)).text(), 'a')
})

test('a request for // gets the root of the web build, or not found with no build', async (t) => {
  for (const [dist, status] of [[null, 404], [siteWithSecret(tempFolder(t)), 200]] as const) {
    const { url, connect } = await serveApp(t, bareEngine(t), dist)
    const response = await new Promise<number>((resolve, reject) => {
      httpGet(`${url.slice(0, -1)}//`, (res) => resolve(res.statusCode ?? 0)).on('error', reject)
    })

    assert.equal(response, status)
    await expectMessage(await connect(), 'snapshot')
  }
})

test('a state that a handler cannot read closes the socket and the server continues', async (t) => {
  const engine = bareEngine(t)
  const state = loadJson<State>(engine.paths.state)
  ;(state.maps['level-1']!.connections[0] as unknown as { door: null }).door = null
  writeJson(engine.paths.state, state)
  const { url, connect } = await serveApp(t, reopen(engine.paths.root))

  const client = await connect()

  assert.equal(await client.closed, 1006)
  assert.equal((await fetch(url)).status, 200)
})

/** A WebSocket handshake on a raw TCP socket to `url`, resolving once the server answers with 101. */
async function rawSocket(url: string): Promise<Socket> {
  const { port } = new URL(url)
  const socket = connectTcp(Number(port), '127.0.0.1')
  socket.write(
    'GET /ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n',
  )
  await new Promise<void>((resolve) => socket.once('data', () => resolve()))
  return socket
}

/** Each check that a server still answers: a page and a WebSocket snapshot. */
async function stillServes(url: string, connect: () => Promise<Client>): Promise<void> {
  assert.equal((await fetch(url)).status, 200)
  await expectMessage(await connect(), 'snapshot')
}

for (const [name, frame] of [
  ['a frame with no mask', [0x81, 0x02, 0x68, 0x69]],
  ['a frame with a reserved bit', [0xc1, 0x82, 0, 0, 0, 0, 0x68, 0x69]],
  ['a text frame that is not UTF-8', [0x81, 0x81, 0, 0, 0, 0, 0xff]],
] as const) {
  test(`a websocket protocol error closes that socket and the server continues [${name}]`, async (t) => {
    const { url, connect } = await serveApp(t, bareEngine(t))
    const socket = await rawSocket(url)

    socket.write(Buffer.from(frame))
    await new Promise((resolve) => socket.once('close', resolve))

    await stillServes(url, connect)
  })
}

test('a file that cannot be read cuts that response and the server continues', { skip: process.geteuid?.() === 0 ? 'root reads every file' : false }, async (t) => {
  const dist = siteWithSecret(tempFolder(t))
  writeFileSync(join(dist, 'locked.txt'), 'locked')
  chmodSync(join(dist, 'locked.txt'), 0o000)
  const { url, connect } = await serveApp(t, bareEngine(t), dist)

  await assert.rejects(async () => (await fetch(`${url}locked.txt`)).text())

  await stillServes(url, connect)
})

test('an error in the http handler gives 500 and the server continues', async (t) => {
  const dist = siteWithSecret(tempFolder(t))
  const { url, connect } = await serveApp(t, bareEngine(t), dist)
  const stat = t.mock.method(fs, 'statSync', () => {
    throw new Error('the disk went away')
  })
  syncBuiltinESMExports()
  t.after(() => {
    stat.mock.restore()
    syncBuiltinESMExports()
  })
  const logged = t.mock.method(console, 'error', () => {})

  const response = await fetch(`${url}a.txt`)
  stat.mock.restore()
  syncBuiltinESMExports()

  assert.equal(response.status, 500)
  assert.match(String(logged.mock.calls[0]?.arguments[0]), /the disk went away/)
  await stillServes(url, connect)
})

test('an error in a message handler drops that connection and the server continues', async (t) => {
  const engine = bareEngine(t)
  engine.act = () => {
    // A value that is not an Error passes the guard of Hub.act.
    throw 'boom' as unknown as Error
  }
  const { url, connect } = await serveApp(t, engine)
  const client = await connect()
  await client.receive()

  client.send({ type: 'act', command: { type: 'move', to: 'hall' } })

  assert.equal(await client.closed, 1006)
  await stillServes(url, connect)
})

test('an error of the http server is logged and the server continues', async (t) => {
  const app = await serveApp(t, bareEngine(t))
  const logged = t.mock.method(console, 'error', () => {})

  app.server.emit('error', new Error('accept failed'))

  assert.match(String(logged.mock.calls[0]?.arguments[0]), /accept failed/)
  await stillServes(app.url, app.connect)
})

test('a file whose name starts with two dots is served', async (t) => {
  const dist = siteWithSecret(tempFolder(t))
  writeFileSync(join(dist, '..data.txt'), 'data')
  mkdirSync(join(dist, '..dir'))
  writeFileSync(join(dist, '..dir', 'x.txt'), 'x')
  const { url } = await serveApp(t, bareEngine(t), dist)

  assert.equal(await (await fetch(`${url}..data.txt`)).text(), 'data')
  assert.equal(await (await fetch(`${url}..dir/x.txt`)).text(), 'x')
})

test('a request with an absolute target is served as its path', async (t) => {
  const dist = siteWithSecret(tempFolder(t))
  const { url } = await serveApp(t, bareEngine(t), dist)
  const { port } = new URL(url)

  const [status, body] = await new Promise<[number, string]>((resolve, reject) => {
    httpRequest({ host: '127.0.0.1', port, path: `http://127.0.0.1:${port}/a.txt` }, (res) => {
      let text = ''
      res.on('data', (chunk: Buffer) => (text += chunk.toString()))
      res.on('end', () => resolve([res.statusCode ?? 0, text]))
    }).on('error', reject).end()
  })

  assert.deepEqual([status, body], [200, 'a'])
})

test('a message over 16 MiB closes the connection with code 1009, as uvicorn does', async (t) => {
  const client = await (await serveApp(t, bareEngine(t))).connect()
  await client.receive()

  client.sendText('x'.repeat(16 * 1024 * 1024 + 1))

  assert.equal(await client.closed, 1009)
})

test('the server pings each connection, and drops one that answers no ping by the next one', async (t) => {
  const app = createApp(bareEngine(t), null, null, null, null, '/', 200)
  const port = await app.listen(0, '127.0.0.1')
  t.after(app.stop)
  const silent = new WebSocket(`ws://127.0.0.1:${port}/ws`, { autoPong: false })
  let pings = 0
  silent.on('ping', () => pings++)
  const closed = new Promise<number>((resolve) => silent.once('close', resolve))
  const answering = await connectTo(port)
  await answering.receive()

  assert.equal(await closed, 1006)
  assert.equal(pings, 1)
  await new Promise((resolve) => setTimeout(resolve, 400))
  answering.send({ type: 'act', command: { type: 'nothing' } })
  assert.equal((await answering.receive()).type, 'error')
})

test('a port in use rejects the listen and logs nothing', async (t) => {
  const first = createApp(bareEngine(t))
  const port = await first.listen(0, '127.0.0.1')
  t.after(first.stop)
  const errors = t.mock.method(console, 'error', () => undefined)
  const second = createApp(bareEngine(t))

  await assert.rejects(second.listen(port, '127.0.0.1'), { code: 'EADDRINUSE' })
  assert.equal(errors.mock.callCount(), 0)
})

/** The status, the headers and the body of a request with `method` and `headers` for the absolute `url`. */
function request(url: string, method = 'GET', headers: Record<string, string> = {}): Promise<[number, Record<string, unknown>, string]> {
  return new Promise((resolve, reject) => {
    httpRequest(url, { method, headers }, (res) => {
      let text = ''
      res.on('data', (chunk: Buffer) => (text += chunk.toString()))
      res.on('end', () => resolve([res.statusCode ?? 0, res.headers, text]))
    }).on('error', reject).end()
  })
}

test('a static file has length, date and etag headers, and a matching request gets 304', async (t) => {
  const dist = siteWithSecret(tempFolder(t))
  utimesSync(join(dist, 'a.txt'), 1700000000.25, 1700000000.25)
  const { url } = await serveApp(t, bareEngine(t), dist)

  const [status, headers, body] = await request(`${url}a.txt`)

  assert.deepEqual([status, body], [200, 'a'])
  assert.equal(headers['content-type'], 'text/plain; charset=utf-8')
  assert.equal(headers['content-length'], '1')
  assert.equal(headers['last-modified'], 'Tue, 14 Nov 2023 22:13:20 GMT')
  const etag = headers.etag as string
  assert.match(etag, /^"[^"]+"$/)
  const matches: Record<string, string>[] = [{ 'if-none-match': `W/"x", ${etag}` }, { 'if-none-match': '*' }, { 'if-modified-since': 'Tue, 14 Nov 2023 22:13:20 GMT' }]
  for (const match of matches) {
    const [notModified, sent, empty] = await request(`${url}a.txt`, 'GET', match)
    assert.deepEqual([notModified, sent.etag, sent['content-length'], empty], [304, etag, undefined, ''])
  }
  assert.equal((await request(`${url}a.txt`, 'GET', { 'if-none-match': '"x"', 'if-modified-since': 'Tue, 14 Nov 2023 22:13:20 GMT' }))[0], 200)
  assert.equal((await request(`${url}a.txt`, 'GET', { 'if-modified-since': 'Tue, 14 Nov 2023 22:13:19 GMT' }))[0], 200)

  utimesSync(join(dist, 'a.txt'), 1700000000.5, 1700000000.5)
  assert.equal((await request(`${url}a.txt`, 'GET', { 'if-none-match': etag }))[0], 200)
})

test('a method other than GET or HEAD gets 405, with the allowed ones in the Allow header', async (t) => {
  const built = await serveApp(t, bareEngine(t), siteWithSecret(tempFolder(t)))
  const bare = await serveApp(t, bareEngine(t))

  assert.equal((await request(`${built.url}a.txt`, 'HEAD'))[0], 200)
  for (const [url, allow] of [[`${built.url}a.txt`, 'GET, HEAD'], [`${built.url}missing`, 'GET, HEAD'], [bare.url, 'GET']]) {
    const [status, headers, body] = await request(url!, 'POST')
    assert.deepEqual([status, headers.allow, body], [405, allow, 'Method Not Allowed'])
  }
  assert.equal((await request(bare.url, 'HEAD'))[0], 405)
  assert.equal((await request(`${bare.url}x`, 'POST'))[0], 404)
})

test('a symlink in the web build to a file outside it gets not found', async (t) => {
  const folder = tempFolder(t)
  const dist = siteWithSecret(folder)
  symlinkSync(join(folder, 'secret.txt'), join(dist, 'link.txt'))
  symlinkSync(join(dist, 'a.txt'), join(dist, 'inside.txt'))
  const { url } = await serveApp(t, bareEngine(t), dist)

  assert.equal((await fetch(`${url}link.txt`)).status, 404)
  assert.equal(await (await fetch(`${url}inside.txt`)).text(), 'a')
})
