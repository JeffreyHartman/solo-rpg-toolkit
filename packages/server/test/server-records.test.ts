/**
 * WebSocket tests for the records of the markdown panel (ADR 0008): opening a record, title search, and the records
 * index. Ported from `tests/test_harness_server_records.py`.
 *
 * Every record here is synthetic text that the test writes.
 */
import assert from 'node:assert/strict'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { ServerMessage } from '@solo-rpg/shared/protocol'
import { CampaignPaths } from '../src/campaign.ts'
import type { ContextPart } from '../src/referee/base.ts'
import type { ServedReferee } from '../src/server.ts'
import { makeCampaign, serveApp, tempFolder, reopen, type Client } from './fixtures.ts'

const OLD_MAG = '---\nname: Old Mag\ntype: npc\n---\n# Old Mag\n\nA ferry keeper. She knows [[Long Hall]].\n'

/** A campaign in a temp folder of `t` with two records, and the temp folder. */
function campaign(t: TestContext): [CampaignPaths, string] {
  const temp = tempFolder(t)
  const paths = new CampaignPaths(makeCampaign(join(temp, 'c')))
  for (const folder of ['NPCs', 'Locations', join('Sessions', 'Raw')]) mkdirSync(join(paths.vault, folder), { recursive: true })
  mkdirSync(paths.referee, { recursive: true })
  writeFileSync(join(paths.vault, 'NPCs', 'Old Mag.md'), OLD_MAG)
  writeFileSync(join(paths.vault, 'Locations', 'Long Hall.md'), '# Long Hall\n\nA cold hall.\n')
  return [paths, temp]
}

async function clientFor(t: TestContext, paths: CampaignPaths): Promise<Client> {
  return (await serveApp(t, reopen(paths.root))).connect()
}

async function openPage(client: Client, source: string, key: string) {
  client.send({ type: 'open_page', source, key })
  return client.receive()
}

function pageOf(reply: ServerMessage) {
  assert.ok(reply.type === 'page', JSON.stringify(reply))
  return reply.page
}

test('a bare name with one match opens the record without its front matter', async (t) => {
  const [paths] = campaign(t)
  const client = await clientFor(t, paths)
  await client.receive()

  const reply = await openPage(client, 'record', 'Old Mag')

  assert.deepEqual(reply, { type: 'page', page: {
    source: 'record', key: 'Old Mag', name: 'Old Mag', path: 'NPCs/Old Mag',
    text: '# Old Mag\n\nA ferry keeper. She knows [[Long Hall]].\n',
  } })
})

test('a link with a folder path opens that note when the name has two matches', async (t) => {
  const [paths] = campaign(t)
  mkdirSync(join(paths.vault, 'Lore & World'), { recursive: true })
  writeFileSync(join(paths.vault, 'Lore & World', 'Old Mag.md'), '# Old Mag\n\nA song.\n')
  const client = await clientFor(t, paths)
  await client.receive()

  const page = pageOf(await openPage(client, 'record', 'Lore & World/Old Mag#Verses'))

  assert.ok(page.source === 'record')
  assert.deepEqual([page.path, page.text], ['Lore & World/Old Mag', '# Old Mag\n\nA song.\n'])
})

test('a bare name with two matches shows the list to pick from', async (t) => {
  const [paths] = campaign(t)
  mkdirSync(join(paths.vault, 'Lore & World'), { recursive: true })
  writeFileSync(join(paths.vault, 'Lore & World', 'Old Mag.md'), '# Old Mag\n\nA song.\n')
  const client = await clientFor(t, paths)
  await client.receive()

  const page = pageOf(await openPage(client, 'record', 'old mag'))

  assert.deepEqual(page, { source: 'matches', key: 'old mag', matches: [
    { name: 'Old Mag', path: 'Lore & World/Old Mag' },
    { name: 'Old Mag', path: 'NPCs/Old Mag' },
  ] })
})

test('the title search finds a record that no link names', async (t) => {
  const [paths] = campaign(t)
  mkdirSync(join(paths.vault, 'Threads'), { recursive: true })
  writeFileSync(join(paths.vault, 'Threads', 'The Drowned Bell.md'), '# The Drowned Bell\n')
  const client = await clientFor(t, paths)
  await client.receive()

  const page = pageOf(await openPage(client, 'search', '  drowned '))

  assert.deepEqual(page, { source: 'search', key: '  drowned ', matches: [
    { name: 'The Drowned Bell', path: 'Threads/The Drowned Bell' },
  ] })
})

test('the title search leaves out the raw logs', async (t) => {
  const [paths] = campaign(t)
  writeFileSync(join(paths.vault, 'Sessions', 'Raw', 'Session 001.md'), '# raw\n')
  writeFileSync(join(paths.vault, 'Sessions', 'Session 001 - The Ferry.md'), '# Session 1\n')
  const client = await clientFor(t, paths)
  await client.receive()

  const page = pageOf(await openPage(client, 'search', 'session 001'))

  assert.ok(page.source === 'search')
  assert.deepEqual(page.matches.map((m) => m.path), ['Sessions/Session 001 - The Ferry'])
})

/** Write a Referee secret, a raw log, a file outside the vault, and symlinks in the vault to each. */
function secrets(paths: CampaignPaths, temp: string): void {
  const { vault, referee } = paths
  writeFileSync(join(referee, 'Plot.md'), '# Plot\n\nThe ferry keeper lies.\n')
  writeFileSync(join(vault, 'Sessions', 'Raw', 'Session 001.md'), '# Session 001 raw log\n')
  writeFileSync(join(temp, 'Outside.md'), '# Outside\n')
  mkdirSync(join(vault, '.obsidian'))
  writeFileSync(join(vault, '.obsidian', 'Config.md'), '# Config\n')
  symlinkSync(join(referee, 'Plot.md'), join(vault, 'NPCs', 'Linked Plot.md'))
  symlinkSync(join(vault, 'Sessions', 'Raw', 'Session 001.md'), join(vault, 'NPCs', 'Linked Raw.md'))
  symlinkSync(join(temp, 'Outside.md'), join(vault, 'NPCs', 'Linked Outside.md'))
  symlinkSync(referee, join(vault, 'Linked Referee'))
}

const REFUSED_KEYS = [
  '../referee/Plot',
  'Linked Referee/Plot',
  'Plot',
  'Sessions/Raw/Session 001',
  'Session 001',
  'Sessions/../Sessions/Raw/Session 001',
  '../../Outside',
  '/etc/passwd',
  'NPCs/Linked Plot',
  'Linked Plot',
  'NPCs/Linked Raw',
  '.obsidian/Config',
  'Config',
  '../engine/state.json',
  'NPCs/Old Mag\0',
  '',
]

for (const key of REFUSED_KEYS) {
  test(`the server refuses the referee folder the raw log and paths outside the vault [${JSON.stringify(key)}]`, async (t) => {
    const [paths, temp] = campaign(t)
    secrets(paths, temp)
    const client = await clientFor(t, paths)
    await client.receive()

    const error = await openPage(client, 'record', key)
    const reply = await openPage(client, 'record', 'Old Mag')

    assert.deepEqual(error, { type: 'error', message: `no record '${key}'` })
    assert.ok(reply.type === 'page' && reply.page.source === 'record' && reply.page.name === 'Old Mag')
  })
}

test('the search and the records index leave out every secret', async (t) => {
  const [paths, temp] = campaign(t)
  secrets(paths, temp)
  const client = await clientFor(t, paths)

  const snapshot = await client.receive()
  const searched = pageOf(await openPage(client, 'search', 'o'))

  assert.ok(snapshot.type === 'snapshot' && searched.source === 'search')
  assert.ok(!snapshot.records.some((p) => p.includes('Plot') || p.includes('Raw')))
  assert.ok(snapshot.records.includes('Locations/Long Hall') && snapshot.records.includes('NPCs/Old Mag'))
  assert.deepEqual(searched.matches.map((m) => m.path).filter((p) => ['Plot', 'Raw', 'Config', 'Outside'].some((s) => p.includes(s))), [])
})

test('after a referee turn every connection gets the records index with the new record', async (t) => {
  const [paths] = campaign(t)
  const referee: ServedReferee = {
    async *turn() {
      await writeFile(join(paths.vault, 'NPCs', 'Bram.md'), '# Bram\n')
      yield { type: 'text', text: 'You meet [[Bram]].' }
      yield { type: 'done' }
    },
    close: () => Promise.resolve(),
    newSession: () => Promise.resolve(),
    setModel: () => Promise.resolve(),
    setEffort: () => Promise.resolve(),
    compact: () => Promise.resolve(),
    contextUsage: () => Promise.resolve(null),
    turnContext: (): ContextPart[] => [],
  }
  const client = await (await serveApp(t, reopen(paths.root), null, referee)).connect()
  await client.receive()

  client.send({ type: 'say', text: 'Who is there?' })
  let message = await client.receive()
  while (!(message.type === 'turn' && !message.running)) message = await client.receive()

  assert.ok(message.records!.includes('NPCs/Bram'))
})
