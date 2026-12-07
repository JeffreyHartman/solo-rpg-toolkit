/**
 * Tests for `SdkClient` on a fake `query` in place of the Agent SDK: how it ends a connection, and how it reads the
 * messages of one prompt. They never start the real CLI.
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Query, SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { RefereeProcessError, SdkClient } from '../src/referee/sdk.ts'

/** A fake `Query` that yields `messages`, and whose `return` settles only when the test calls `exit`. */
function fakeQuery(messages: SDKMessage[]) {
  let exit = () => {}
  const exited = new Promise<void>((resolve) => (exit = resolve))
  const state = { returned: false, cleanedUp: false }
  const iterator = messages[Symbol.iterator]()
  const running = {
    initializationResult: () => Promise.resolve({}),
    next: () => Promise.resolve(iterator.next()),
    return: async () => {
      state.returned = true
      await exited
      state.cleanedUp = true
      return { done: true, value: undefined }
    },
    close: () => {},
    [Symbol.asyncIterator]() {
      return this
    },
  }
  return { start: () => running as unknown as Query, state, exit }
}

const RESULT = { type: 'result', subtype: 'success', is_error: false } as unknown as SDKMessage

test('disconnect waits until the SDK has cleaned up its process', async () => {
  const fake = fakeQuery([])
  const client = new SdkClient({}, fake.start)
  await client.connect()

  let disconnected = false
  const disconnecting = client.disconnect().then(() => (disconnected = true))
  await new Promise((resolve) => setImmediate(resolve))

  assert.ok(fake.state.returned)
  assert.equal(disconnected, false)
  fake.exit()
  await disconnecting
  assert.ok(fake.state.cleanedUp)
})

test('a response that ends with its result message ends there', async () => {
  const text = { type: 'assistant' } as unknown as SDKMessage
  const client = new SdkClient({}, fakeQuery([text, RESULT, text]).start)
  await client.connect()

  const got: SDKMessage[] = []
  for await (const message of client.receiveResponse()) got.push(message)

  assert.deepEqual(got, [text, RESULT])
})

test('a process that ends before the result message is an error', async () => {
  const client = new SdkClient({}, fakeQuery([{ type: 'assistant' } as unknown as SDKMessage]).start)
  await client.connect()

  await assert.rejects(async () => {
    for await (const _ of client.receiveResponse());
  }, (error: Error) => error instanceof RefereeProcessError && error.message === 'the Referee process ended before the turn finished')
})
