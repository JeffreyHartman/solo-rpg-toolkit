/** Tests for the WebSocket server through a real socket, after `tests/test_harness_server.py`. */
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { afterEach, test } from 'node:test'
import { WebSocket } from 'ws'
import { openCampaign } from '../src/engine.ts'
import { createApp } from '../src/server.ts'
import type { ServerMessage } from '../../web/src/lib/protocol.ts'
import { makeCampaign, tempFolder } from './fixtures.ts'

let stopAll = () => {}
afterEach(() => stopAll())

/** A server for a campaign on the hand-made map, and a client that collects the messages it gets. */
async function connect() {
  const temp = tempFolder()
  const { server, stop } = createApp(openCampaign(makeCampaign(temp.dir).root), null)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const port = (server.address() as AddressInfo).port
  const open = async () => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`)
    const got: ServerMessage[] = []
    ws.on('message', (data: Buffer) => got.push(JSON.parse(data.toString()) as ServerMessage))
    await new Promise((done) => ws.once('open', done))
    const next = async (n: number) => {
      while (got.length < n) await new Promise((r) => setTimeout(r, 5))
      return got[n - 1]!
    }
    return { ws, got, next }
  }
  stopAll = () => stop(() => temp.cleanup())
  return open
}

test('a connection gets the snapshot with the player view of the state', async () => {
  const client = await (await connect())()
  const snapshot = await client.next(1)
  assert.equal(snapshot.type, 'snapshot')
  if (snapshot.type !== 'snapshot') return
  assert.deepEqual(Object.keys(snapshot.state.maps['level-1']!.areas), ['gate'])
  assert.deepEqual(snapshot.campaign.offers, [{ label: 'Start the campaign', message: 'start_session' }])
  client.ws.close()
})

test('an act goes to every connection as events, and a refused act only to its sender as an error', async () => {
  const open = await connect()
  const one = await open()
  const two = await open()
  await one.next(1)
  await two.next(1)
  one.ws.send(JSON.stringify({ type: 'act', command: { type: 'move', to: 'hall' } }))
  const [a, b] = [await one.next(2), await two.next(2)]
  assert.equal(a.type, 'events')
  assert.deepEqual(a, b)
  if (a.type === 'events') assert.deepEqual(a.events.map((e) => e.type), ['area_revealed', 'moved'])
  one.ws.send(JSON.stringify({ type: 'act', command: { type: 'move', to: 'nowhere' } }))
  assert.deepEqual(await one.next(3), { type: 'error', message: "no connection from 'hall' to 'nowhere'" })
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(two.got.length, 2)
  one.ws.close()
  two.ws.close()
})

test('start_session sends the history with the session card, and a second start is refused once play opened the session', async () => {
  const client = await (await connect())()
  await client.next(1)
  client.ws.send(JSON.stringify({ type: 'start_session' }))
  const history = await client.next(2)
  assert.equal(history.type, 'history')
  client.ws.send(JSON.stringify({ type: 'act', command: { type: 'move', to: 'hall' } }))
  await client.next(3)
  client.ws.send(JSON.stringify({ type: 'start_session' }))
  assert.deepEqual(await client.next(4), { type: 'error', message: 'Session 1 is open. Use Resume session 1.' })
  client.ws.close()
})
