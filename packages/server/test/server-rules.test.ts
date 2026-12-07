/**
 * WebSocket tests for the rule pages of the markdown panel and the rule index in the snapshot (ADR 0008). Ported from
 * `tests/test_harness_server_rules.py`.
 *
 * Every rule file here is synthetic text that the test writes.
 */
import assert from 'node:assert/strict'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { App } from '../src/server.ts'
import { Library } from '../src/library.ts'
import { main } from '../src/main.ts'
import { ScriptedDice } from '../src/rng.ts'
import { BUILTIN_PLUGINS, connectTo, makeCampaign, reopen, serveApp, tempFolder, type Client } from './fixtures.ts'

const FAKE_BOOK = '# Fake Rules\n\n## Pushing On\n\nA synthetic rule: roll a d6.\n\n## Resting\n\nAnother rule.\n'
const PUSHING_ON = '## Pushing On\n\nA synthetic rule: roll a d6.'

function fakeCampaign(temp: string): string {
  return makeCampaign(join(temp, 'c'), { plugins: ['fake'], party: [{ name: 'Wren' }] })
}

function writeLibrary(root: string): string {
  mkdirSync(join(root, 'fake'), { recursive: true })
  writeFileSync(join(root, 'fake', 'fake.md'), FAKE_BOOK)
  return root
}

async function clientFor(t: TestContext, temp: string, rulesDir: string | null): Promise<Client> {
  const engine = reopen(fakeCampaign(temp), new ScriptedDice([]), {}, rulesDir)
  return (await serveApp(t, engine)).connect()
}

async function openRule(client: Client, key: unknown) {
  client.send({ type: 'open_page', source: 'rule', key })
  return client.receive()
}

test('open page sends the rule section to the connection that asked', async (t) => {
  const temp = tempFolder(t)
  const client = await clientFor(t, temp, writeLibrary(join(temp, 'rules')))
  await client.receive()

  const reply = await openRule(client, 'fake.push')

  assert.ok(reply.type === 'page' && reply.page.source === 'rule')
  assert.equal(reply.page.text, PUSHING_ON)
  assert.equal(reply.page.section, 'Pushing On')
})

test('with no library the page names the book section and pages with the message', async (t) => {
  const temp = tempFolder(t)
  const client = await clientFor(t, temp, join(temp, 'nowhere'))
  await client.receive()

  const reply = await openRule(client, 'fake.push')

  assert.ok(reply.type === 'page' && reply.page.source === 'rule')
  assert.equal(reply.page.text, null)
  assert.equal(reply.page.message, 'No local text. See the book.')
  assert.deepEqual([reply.page.book, reply.page.section, reply.page.pages], ['Fake Rules', 'Pushing On', '3'])
})

const CANNOT_SHOW: [Record<string, unknown>, string][] = [
  [{ type: 'open_page', source: 'rule', key: 'fake.nothing' }, "no rule 'fake.nothing'"],
  [{ type: 'open_page', source: 'rule', key: '../../state.json' }, 'no rule'],
  [{ type: 'open_page', source: 'file', path: 'engine/state.json' }, "no page source 'file'"],
]

for (const [i, [message, expected]] of CANNOT_SHOW.entries()) {
  test(`a page the panel cannot show returns an error and the socket stays open [message${i}]`, async (t) => {
    const temp = tempFolder(t)
    const client = await clientFor(t, temp, writeLibrary(join(temp, 'rules')))
    await client.receive()

    client.send(message)
    const error = await client.receive()
    const reply = await openRule(client, 'fake.push')

    assert.ok(error.type === 'error')
    assert.ok(error.message.includes(expected), error.message)
    assert.equal(reply.type, 'page')
  })
}

test('the snapshot holds the citation of every rule in the index', async (t) => {
  const client = await clientFor(t, tempFolder(t), null)

  const snapshot = await client.receive()

  assert.ok(snapshot.type === 'snapshot')
  assert.deepEqual(snapshot.rules['fake.push'], { rule: 'fake.push', book: 'Fake Rules', section: 'Pushing On', pages: '3' })
  assert.equal(snapshot.rules['toolkit.edit']!.pages, null)
})

test('open page with no campaign open returns an error', async (t) => {
  const client = await (await serveApp(t, null)).connect()
  await client.receive()

  const reply = await openRule(client, 'fake.push')

  assert.deepEqual(reply, { type: 'error', message: 'No campaign is open.' })
})

test('a campaign that the library opens reads the rules library it was given', async (t) => {
  const temp = tempFolder(t)
  fakeCampaign(join(temp, 'campaigns'))
  const library = new Library(join(temp, 'campaigns'), BUILTIN_PLUGINS, () => new ScriptedDice([]), null, writeLibrary(join(temp, 'rules')))
  const client = await (await serveApp(t, null, null, null, library)).connect()
  await client.receive()
  client.send({ type: 'open_campaign', id: 'c' })
  await client.receive()

  const reply = await openRule(client, 'fake.push')

  assert.equal((reply as { page: { text: string } }).page.text, PUSHING_ON)
})

/** Run `serve` on a fake campaign in `temp` with `flags`, `env` and the home `<temp>/home`, and open `fake.push`. */
async function serveAndOpen(t: TestContext, temp: string, flags: string[], env: Record<string, string>) {
  const apps: App[] = []
  const code = await main(['serve', fakeCampaign(temp), '--referee', 'none', ...flags], {
    repo: '/repo',
    cwd: temp,
    run: (app) => {
      apps.push(app)
      return Promise.resolve()
    },
    lanIp: () => Promise.resolve('10.0.0.2'),
    stdout: () => {},
    stderr: (line) => assert.fail(line),
    env,
    home: join(temp, 'home'),
  })
  assert.equal(code, 0)
  const port = await apps[0]!.listen(0, '127.0.0.1')
  t.after(apps[0]!.stop)
  const client = await connectTo(port)
  await client.receive()
  const reply = await openRule(client, 'fake.push')
  assert.ok(reply.type === 'page' && reply.page.source === 'rule')
  return reply.page
}

test('serve reads the default rules library under the data folder', async (t) => {
  const temp = tempFolder(t)
  writeLibrary(join(temp, 'xdg', 'solo-rpg-toolkit', 'rules'))

  const page = await serveAndOpen(t, temp, [], { XDG_DATA_HOME: join(temp, 'xdg') })

  assert.equal(page.text, PUSHING_ON)
})

test('serve with no data folder reads the rules library under local share', async (t) => {
  const temp = tempFolder(t)
  writeLibrary(join(temp, 'home', '.local', 'share', 'solo-rpg-toolkit', 'rules'))

  assert.equal((await serveAndOpen(t, temp, [], {})).text, PUSHING_ON)
})

test('the serve rules option changes the rules library path', async (t) => {
  const temp = tempFolder(t)
  writeLibrary(join(temp, 'xdg', 'solo-rpg-toolkit', 'rules'))
  const other = join(temp, 'other')
  mkdirSync(other)

  const page = await serveAndOpen(t, temp, ['--rules', other], { XDG_DATA_HOME: join(temp, 'xdg') })

  assert.equal(page.text, null)
  const second = join(temp, 'second')
  mkdirSync(second)
  assert.equal((await serveAndOpen(t, second, ['--rules', writeLibrary(join(temp, 'mine'))], {})).text, PUSHING_ON)
})

test('a rule file in a symlink loop drops the connection as Python does, and the server goes on', async (t) => {
  const temp = tempFolder(t)
  mkdirSync(join(temp, 'rules', 'fake'), { recursive: true })
  symlinkSync('fake.md', join(temp, 'rules', 'fake', 'fake.md'))
  const engine = reopen(fakeCampaign(temp), new ScriptedDice([]), {}, join(temp, 'rules'))
  const served = await serveApp(t, engine)
  const client = await served.connect()
  await client.receive()
  t.mock.method(console, 'error', () => {})

  client.send({ type: 'open_page', source: 'rule', key: 'fake.push' })

  assert.equal(await client.closed, 1006)
  assert.equal((await (await served.connect()).receive()).type, 'snapshot')
})
