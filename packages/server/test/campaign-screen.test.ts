/**
 * Tests for the campaign screen and the chat history of `createApp`. Ported from
 * `tests/test_harness_campaign_screen.py`. The tests that play with the Referee or start a new session come with #153
 * and #158, and the test of hidden events in the history with the vault notes of #158.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { CampaignScreen, ServerMessage } from '@solo-rpg/shared/protocol'
import { openCampaign } from '../src/engine.ts'
import { makeCampaign, serveApp, tempFolder } from './fixtures.ts'

function campaign(t: TestContext): string {
  return makeCampaign(join(tempFolder(t), 'bare'))
}

async function offers(t: TestContext, root: string): Promise<[CampaignScreen, string[]]> {
  const client = await (await serveApp(t, openCampaign(root))).connect()
  const screen = ((await client.receive()) as Extract<ServerMessage, { type: 'snapshot' }>).campaign
  return [screen, screen.offers.map((o) => o.label)]
}

/** The first reply to `message` of a new server over `root`. */
async function chatAfterRestart(t: TestContext, root: string, message: string): Promise<ServerMessage> {
  const client = await (await serveApp(t, openCampaign(root))).connect()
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
  openCampaign(root).act({ type: 'move', to: 'hall' })

  const [screen, labels] = await offers(t, root)

  assert.deepEqual(labels, ['Resume session 1'])
  assert.equal(screen.offers[0]!.message, 'resume_session')
  assert.equal(screen.open, true)
})

test('resume with no open session returns an error', async (t) => {
  const reply = await chatAfterRestart(t, campaign(t), 'resume_session')

  assert.equal(reply.type, 'error')
})

test('start with an open session returns an error', async (t) => {
  const root = campaign(t)
  openCampaign(root).act({ type: 'move', to: 'hall' })

  const reply = await chatAfterRestart(t, root, 'start_session')

  assert.ok(reply.type === 'error' && reply.message.includes('Resume session 1'), JSON.stringify(reply))
})

test('a start sends the history with the session card, and a resume after play sends the same play', async (t) => {
  const root = campaign(t)
  const start = await chatAfterRestart(t, root, 'start_session')
  openCampaign(root).act({ type: 'move', to: 'hall' })

  const resume = await chatAfterRestart(t, root, 'resume_session')

  assert.ok(start.type === 'history' && resume.type === 'history')
  assert.deepEqual(start.entries.map((e) => e.type === 'events' && e.events[0]!.type), ['session_started'])
  assert.deepEqual(resume.entries.map((e) => e.type === 'events' && e.events.map((ev) => ev.type)), [
    ['session_started'], ['area_revealed', 'moved'],
  ])
  assert.deepEqual(new Set(resume.entries.map((e) => e.session)), new Set([1]))
})
