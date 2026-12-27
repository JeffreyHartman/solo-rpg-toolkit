/**
 * Tests for the table preferences over the WebSocket of `createApp`: save, load, and what a save leaves alone. Ported
 * from `tests/test_harness_preferences.py`.
 */
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Preferences, ServerMessage } from '@solo-rpg/shared/protocol'
import { CampaignPaths } from '../src/campaign.ts'
import { Library } from '../src/library.ts'
import { loads, pyCopy, pyDumps, type PyDict } from '../src/python.ts'
import { ScriptedDice } from '../src/rng.ts'
import { BUILTIN_PLUGINS, makeCampaign, serveApp, tempFolder, reopen } from './fixtures.ts'

const LAYOUT = {
  docks: {
    left: { tabs: ['chat'], open: 'chat', before: null, width: 420, collapsed: false },
    right: { tabs: ['party'], open: null, before: null, width: 320, collapsed: true },
  },
  floating: [{ id: 'maps', x: 40, y: 60, w: 380, h: 440 }],
}

const EMPTY = { layout: null, map_options: {}, map_snap: {}, theme: null, dice: null }

function campaign(t: TestContext): string {
  return makeCampaign(join(tempFolder(t), 'bare'))
}

/** Opens a new server over `root`, sends `messages`, and returns the preferences of the snapshot it sent first. */
async function session(t: TestContext, root: string, ...messages: object[]): Promise<Preferences> {
  const client = await (await serveApp(t, reopen(root))).connect()
  const hello = await client.receive()
  for (const message of messages) client.send(message)
  client.send({ type: 'list_campaigns' })
  assert.equal((await client.receive()).type, 'library', 'a preference change gets no reply')
  return (hello as Extract<ServerMessage, { type: 'snapshot' }>).preferences
}

test('a campaign with nothing saved sends empty preferences', async (t) => {
  assert.deepEqual(await session(t, campaign(t)), EMPTY)
})

test('the layout the display options and the theme load after a server restart', async (t) => {
  const root = campaign(t)
  const options = { names: false, key: true, hover: true }
  await session(t, root, { type: 'set_preferences', layout: LAYOUT, map_options: options, theme: 'cyanotype' })

  assert.deepEqual(await session(t, root), { ...EMPTY, layout: LAYOUT, map_options: options, theme: 'cyanotype' })
})

test('a change of one preference keeps the others', async (t) => {
  const root = campaign(t)
  await session(t, root, { type: 'set_preferences', theme: 'survey', layout: LAYOUT })
  await session(t, root, { type: 'set_preferences', map_options: { key: true } })

  assert.deepEqual(await session(t, root), { ...EMPTY, layout: LAYOUT, map_options: { key: true }, theme: 'survey' })
})

test('the 3D dice color set loads after a server restart', async (t) => {
  const root = campaign(t)
  await session(t, root, { type: 'set_preferences', dice: 'dragons' })

  assert.deepEqual(await session(t, root), { ...EMPTY, dice: 'dragons' })
})

test('the snap of each map loads after a server restart', async (t) => {
  const root = campaign(t)
  await session(t, root, { type: 'set_preferences', map_snap: { 'level-1': false, town: true } })

  assert.deepEqual((await session(t, root)).map_snap, { 'level-1': false, town: true })
})

test('a new connection to the same server gets the saved preferences', async (t) => {
  const server = await serveApp(t, reopen(campaign(t)))
  const ws = await server.connect()
  await ws.receive()
  ws.send({ type: 'set_preferences', theme: 'survey' })
  ws.send({ type: 'list_campaigns' })
  await ws.receive()

  const late = await server.connect()
  const hello = (await late.receive()) as Extract<ServerMessage, { type: 'snapshot' }>

  assert.equal(hello.preferences.theme, 'survey')
})

test('a change writes neither the state file nor the raw log nor the chat history', async (t) => {
  const root = campaign(t)
  reopen(root).act({ type: 'move', to: 'hall' })
  const paths = new CampaignPaths(root)
  const rawLogs = readdirSync(paths.vault, { recursive: true, encoding: 'utf8' })
    .filter((name) => /(^|\/)Raw\/[^/]*\.md$/.test(name))
    .map((name) => join(paths.vault, name))
  assert.ok(rawLogs.length > 0)
  const watched = [paths.state, paths.chatHistory, paths.stateNote, ...rawLogs]
  const before = watched.map((p) => readFileSync(p))

  await session(t, root, { type: 'set_preferences', theme: 'survey', layout: LAYOUT, map_options: { names: false } })

  assert.deepEqual(watched.map((p) => readFileSync(p)), before)
  assert.ok(existsSync(paths.preferences))
})

const MALFORMED = [
  { theme: 'Not A Theme!' },
  { theme: 3 },
  { dice: 'Bronze Dice' },
  { dice: true },
  { layout: 'wide' },
  { map_options: { names: 'yes' } },
  { map_options: ['names'] },
  { map_snap: { 'level-1': 'off' } },
  { map_snap: [true] },
]

for (const message of MALFORMED) {
  test(`a malformed preference is refused and nothing is saved [${JSON.stringify(message)}]`, async (t) => {
    const root = campaign(t)
    const client = await (await serveApp(t, reopen(root))).connect()
    await client.receive()

    client.send({ type: 'set_preferences', ...message })

    assert.equal((await client.receive()).type, 'error')
    assert.ok(!existsSync(new CampaignPaths(root).preferences))
  })
}

test('two campaigns keep their own preferences', async (t) => {
  const library = new Library(join(tempFolder(t), 'campaigns'), BUILTIN_PLUGINS, () => new ScriptedDice([]))
  const one = library.create('One', { ruleset: 'ose', modules: [] })
  const two = library.create('Two', { ruleset: 'ose', modules: [] })
  const client = await (await serveApp(t, null, null, null, library)).connect()
  await client.receive()
  const snapshot = async () => (await client.receive()) as Extract<ServerMessage, { type: 'snapshot' }>

  client.send({ type: 'open_campaign', id: one })
  await client.receive()
  client.send({ type: 'set_preferences', theme: 'cyanotype', layout: LAYOUT })
  client.send({ type: 'open_campaign', id: two })
  const second = await snapshot()
  client.send({ type: 'set_preferences', theme: 'survey' })
  client.send({ type: 'open_campaign', id: one })
  const firstAgain = await snapshot()
  client.send({ type: 'open_campaign', id: two })
  const secondAgain = await snapshot()

  assert.deepEqual(second.preferences, EMPTY)
  assert.equal(firstAgain.preferences.theme, 'cyanotype')
  assert.deepEqual(firstAgain.preferences.layout, LAYOUT)
  assert.deepEqual(secondAgain.preferences, { ...EMPTY, theme: 'survey' })
})

test('a preference change with no campaign open is refused', async (t) => {
  const client = await (await serveApp(t, null)).connect()
  await client.receive()

  client.send({ type: 'set_preferences', theme: 'survey' })

  assert.deepEqual(await client.receive(), { type: 'error', message: 'No campaign is open.' })
})

test('a preferences file that is not UTF-8 does not stop the campaign from opening', async (t) => {
  const root = campaign(t)
  writeFileSync(new CampaignPaths(root).preferences, Buffer.from([0x7b, 0xff, 0x7d]))

  assert.deepEqual(await session(t, root), EMPTY)
})

test('a preferences file that is not json does not stop the campaign from opening', async (t) => {
  const root = campaign(t)
  writeFileSync(new CampaignPaths(root).preferences, '{not json')

  assert.deepEqual(await session(t, root), EMPTY)
})

test('a preference change keeps the order of integer-like map ids, as json.loads does', async (t) => {
  const root = campaign(t)
  const client = await (await serveApp(t, reopen(root))).connect()
  await client.receive()

  client.sendText('{"type": "set_preferences", "map_snap": {"10": true, "9": false}}')
  client.send({ type: 'list_campaigns' })
  await client.receive()

  const saved = readFileSync(new CampaignPaths(root).preferences, 'utf8')
  assert.ok(saved.indexOf('"10"') < saved.indexOf('"9"'), saved)
})

interface PythonPreferences { saved: string; read: Preferences; change: PyDict; changed: string }

const PYTHON_PREFERENCES = loads(readFileSync(new URL('./data/preferences-values.json', import.meta.url), 'utf8')) as unknown as Record<string, PythonPreferences>

for (const [name, values] of Object.entries(PYTHON_PREFERENCES)) {
  test(`preferences that the python harness saved load and change as python changes them [${name}]`, async (t) => {
    const root = campaign(t)
    const path = new CampaignPaths(root).preferences
    writeFileSync(path, values.saved)

    const change = pyCopy(values.change)
    change.type = 'set_preferences'
    const client = await (await serveApp(t, reopen(root))).connect()
    const hello = (await client.receive()) as Extract<ServerMessage, { type: 'snapshot' }>
    client.sendText(pyDumps(change))
    client.send({ type: 'list_campaigns' })
    await client.receive()

    // The Python harness had no dice preference, so its values lack the `dice` key that the store now writes.
    assert.deepEqual(hello.preferences, { ...values.read, dice: null })
    assert.equal(readFileSync(path, 'utf8'), values.changed.replace(/\n}\n$/, ',\n  "dice": null\n}\n'))
  })
}
