/**
 * Tests for the campaign screen and the chat history of `createApp`. Ported from
 * `tests/test_harness_campaign_screen.py`.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { CampaignScreen, ServerMessage } from '@solo-rpg/shared/protocol'
import type { Engine } from '../src/engine.ts'
import { recordHistory } from '../src/history.ts'
import { Say, ScriptedReferee } from '../src/referee/scripted.ts'
import { makeCampaign, serveApp, tempFolder, reopen, type Client } from './fixtures.ts'

function campaign(t: TestContext): string {
  return makeCampaign(join(tempFolder(t), 'bare'))
}

async function offers(t: TestContext, root: string): Promise<[CampaignScreen, string[]]> {
  const client = await (await serveApp(t, reopen(root))).connect()
  const screen = ((await client.receive()) as Extract<ServerMessage, { type: 'snapshot' }>).campaign
  return [screen, screen.offers.map((o) => o.label)]
}

/** The first reply to `message` of a new server over `root`. */
async function chatAfterRestart(t: TestContext, root: string, message: string): Promise<ServerMessage> {
  const client = await (await serveApp(t, reopen(root))).connect()
  await client.receive()
  client.send({ type: message })
  return client.receive()
}

test('session 1 with no raw log offers only start the campaign', async (t) => {
  const [screen, labels] = await offers(t, campaign(t))

  assert.deepEqual(labels, ['Start the campaign'])
  assert.deepEqual([screen.session, screen.open], [1, false])
})

test('a session with a raw log offers only resume', async (t) => {
  const root = campaign(t)
  reopen(root).act({ type: 'move', to: 'hall' })

  const [screen, labels] = await offers(t, root)

  assert.deepEqual(labels, ['Resume session 1'])
  assert.equal(screen.offers[0]!.message, 'resume_session')
  assert.equal(screen.open, true)
})

test('a later session with no raw log offers start a new session', async (t) => {
  const root = campaign(t)
  const engine = reopen(root)
  engine.act({ type: 'move', to: 'hall' })
  engine.newSession()

  const [screen, labels] = await offers(t, root)

  assert.deepEqual(labels, ['Start a new session', 'Start without recap'])
  assert.deepEqual(screen.offers.map((o) => o.message), ['start_session', 'start_without_recap'])
  assert.deepEqual(screen.sessions, [{ number: 1, note: null, open: false }])
})

async function receiveUntil(client: Client, kind: ServerMessage['type']): Promise<ServerMessage[]> {
  const messages: ServerMessage[] = []
  for (;;) {
    messages.push(await client.receive())
    if (messages.at(-1)!.type === kind) return messages
  }
}

/** A move that wakes the Referee, then a line of chat, each answered by a scripted turn. */
async function playALittle(t: TestContext, root: string): Promise<Engine> {
  const engine = reopen(root)
  const referee = new ScriptedReferee(engine, engine.paths, [[Say('The hall is cold.')], [Say('Dust.')]])
  const client = await (await serveApp(t, engine, null, referee)).connect()
  await client.receive()
  client.send({ type: 'act', command: { type: 'move', to: 'hall' } })
  await receiveUntil(client, 'context')
  client.send({ type: 'say', text: 'I look around.' })
  await receiveUntil(client, 'context')
  return engine
}

test('after a server restart a resume shows the same chat in play order', async (t) => {
  const root = campaign(t)
  await playALittle(t, root)

  const history = await chatAfterRestart(t, root, 'resume_session')

  assert.equal(history.type, 'history')
  const entries = (history).entries
  assert.deepEqual(entries.map((e) => e.type), ['events', 'narration', 'player', 'narration'])
  assert.ok(entries[0]!.type === 'events' && (entries[0]!.events[0]!.text ?? '').includes('Long Hall'))
  assert.deepEqual(entries.slice(1).map((e) => (e.type === 'events' ? null : e.text)), ['The hall is cold.', 'I look around.', 'Dust.'])
  assert.deepEqual(new Set(entries.map((e) => e.session)), new Set([1]))
})

test('a new session shows the cards of earlier sessions first', async (t) => {
  const root = campaign(t)
  ;(await playALittle(t, root)).newSession()

  const history = await chatAfterRestart(t, root, 'start_session')

  const entries = (history as Extract<ServerMessage, { type: 'history' }>).entries
  assert.deepEqual(entries.slice(-2).map((e) => e.type === 'events' && e.events[0]!.type), ['session_ended', 'session_started'])
  assert.ok(entries[0]!.session === 1 && entries[0]!.type === 'events')
})

test('resume with no open session returns an error', async (t) => {
  const reply = await chatAfterRestart(t, campaign(t), 'resume_session')

  assert.equal(reply.type, 'error')
})

test('start with an open session returns an error', async (t) => {
  const root = campaign(t)
  reopen(root).act({ type: 'move', to: 'hall' })

  const reply = await chatAfterRestart(t, root, 'start_session')

  assert.ok(reply.type === 'error' && reply.message.includes('Resume session 1'), JSON.stringify(reply))
})

test('the history leaves out hidden events', async (t) => {
  const root = campaign(t)
  const engine = reopen(root)
  engine.logNote('The player cannot see this note.')
  recordHistory(engine.paths, 1, [{ type: 'events', events: [{ type: 'trap', hidden: true, text: 'secret' }] }])

  const history = await chatAfterRestart(t, root, 'resume_session')

  assert.ok(history.type === 'history', JSON.stringify(history))
  assert.deepEqual(history.entries.map((e) => e.type === 'events' && e.events[0]!.type), ['ooc_note'])
})

test('a start sends the history with the session card, and a resume after play sends the same play', async (t) => {
  const root = campaign(t)
  const start = await chatAfterRestart(t, root, 'start_session')
  reopen(root).act({ type: 'move', to: 'hall' })

  const resume = await chatAfterRestart(t, root, 'resume_session')

  assert.ok(start.type === 'history' && resume.type === 'history')
  assert.deepEqual(start.entries.map((e) => e.type === 'events' && e.events[0]!.type), ['session_started'])
  assert.deepEqual(resume.entries.map((e) => e.type === 'events' && e.events.map((ev) => ev.type)), [
    ['session_started'], ['area_revealed', 'moved'],
  ])
  assert.deepEqual(new Set(resume.entries.map((e) => e.session)), new Set([1]))
})
