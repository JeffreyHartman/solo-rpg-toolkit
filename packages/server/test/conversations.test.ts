/**
 * Tests for `Conversations`, the Agent SDK session store in `referee/conversations/`. Ported from
 * `tests/test_harness_conversations.py`.
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { SessionKey } from '@anthropic-ai/claude-agent-sdk'
import { CampaignPaths } from '../src/campaign.ts'
import { Conversations } from '../src/referee/conversations.ts'
import { makeCampaign, tempFolder } from './fixtures.ts'

const CONVERSATION = '1b6f3e0a-6d0c-4f0e-9a51-0c6a5d2f7a10'

function key(sessionId = CONVERSATION, subpath?: string): SessionKey {
  return { projectKey: '-home-player-vault', sessionId, ...(subpath === undefined ? {} : { subpath }) }
}

function entry(uuid: string, text: string) {
  return { type: 'user', uuid, timestamp: '2026-11-30T12:00:00Z', message: { content: text } }
}

function campaignPaths(t: TestContext): CampaignPaths {
  return new CampaignPaths(makeCampaign(join(tempFolder(t), 'campaign')))
}

test('appended entries load back in order from the campaign folder', async (t) => {
  const paths = campaignPaths(t)
  const store = new Conversations(paths)

  await store.append(key(), [entry('a', 'one'), entry('b', 'two')])
  await store.append(key(), [entry('c', 'three')])

  assert.ok(existsSync(join(paths.root, 'referee', 'conversations', `${CONVERSATION}.jsonl`)))
  assert.deepEqual(await new Conversations(paths).load(key()), [entry('a', 'one'), entry('b', 'two'), entry('c', 'three')])
})

test('a retried batch does not save an entry twice', async (t) => {
  const paths = campaignPaths(t)
  await new Conversations(paths).append(key(), [entry('a', 'one'), { type: 'mode', mode: 'x' }])

  await new Conversations(paths).append(key(), [entry('a', 'one'), entry('b', 'two'), { type: 'mode', mode: 'x' }])

  const loaded = (await new Conversations(paths).load(key()))!
  assert.deepEqual(loaded.map((e) => e.uuid ?? null), ['a', null, 'b', null])
})

test('a subagent transcript stays out of the conversation file', async (t) => {
  const paths = campaignPaths(t)
  const store = new Conversations(paths)
  await store.append(key(), [entry('a', 'one')])

  await store.append(key(CONVERSATION, 'subagents/agent-1'), [entry('s', 'side')])

  assert.deepEqual(await store.load(key()), [entry('a', 'one')])
})

test('a conversation id that is not a uuid writes nothing', async (t) => {
  const paths = campaignPaths(t)
  const store = new Conversations(paths)

  await store.append(key('../../vault/Home'), [entry('a', 'one')])

  assert.equal(await store.load(key('../../vault/Home')), null)
  assert.ok(!existsSync(paths.conversations))
})

test('rewind drops the entries saved after a length', async (t) => {
  const paths = campaignPaths(t)
  const store = new Conversations(paths)
  await store.append(key(), [entry('a', 'one')])
  const length = store.length(CONVERSATION)
  await store.append(key(), [entry('b', 'two'), { type: 'assistant', uuid: 'c', isApiErrorMessage: true }])

  store.rewind(CONVERSATION, length)
  await store.append(key(), [entry('b', 'two')])

  assert.equal(length, 1)
  assert.deepEqual(await new Conversations(paths).load(key()), [entry('a', 'one'), entry('b', 'two')])
})

test('rewind to no entries removes the file', async (t) => {
  const paths = campaignPaths(t)
  const store = new Conversations(paths)
  const length = store.length(CONVERSATION)
  await store.append(key(), [entry('a', 'one')])

  store.rewind(CONVERSATION, length)

  assert.equal(length, 0)
  assert.ok(!store.has(CONVERSATION))
})

test('a conversation id in upper case or without hyphens is not a uuid and writes nothing', async (t) => {
  const paths = campaignPaths(t)
  const store = new Conversations(paths)

  await store.append(key(CONVERSATION.toUpperCase()), [entry('a', 'one')])
  await store.append(key(CONVERSATION.replaceAll('-', '')), [entry('a', 'one')])

  assert.ok(!existsSync(paths.conversations))
})

test('an entry is saved as json.dumps writes it, with non-ASCII escaped', async (t) => {
  const paths = campaignPaths(t)
  const store = new Conversations(paths)

  await store.append(key(), [entry('a', 'Straße 🐉')])

  assert.equal(
    readFileSync(join(paths.conversations, `${CONVERSATION}.jsonl`), 'utf8'),
    '{"type": "user", "uuid": "a", "timestamp": "2026-11-30T12:00:00Z", "message": {"content": "Stra\\u00dfe \\ud83d\\udc09"}}\n',
  )
})

test('begin maps a session to its conversation and keeps the others', (t) => {
  const paths = campaignPaths(t)
  const store = new Conversations(paths)

  store.begin(1, CONVERSATION)
  store.begin(10, 'b')
  store.begin(9, 'c')
  store.begin(1, 'd')

  assert.equal(readFileSync(join(paths.conversations, 'sessions.json'), 'utf8'), '{\n  "1": "d",\n  "10": "b",\n  "9": "c"\n}\n')
  assert.equal(store.of(10), 'b')
  assert.equal(store.of(2), null)
})
