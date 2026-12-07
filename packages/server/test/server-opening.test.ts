/**
 * Tests for the opening turn of a campaign over the WebSocket of `createApp`, with `ScriptedReferee`. Ported from
 * `tests/test_harness_server_opening.py`. The tests whose opening turn makes maps and places the party need the
 * `make_map`, `set_map` and `place_party` tools of #157: the start of the campaign on the approach map, Try again after
 * an opening turn that places no party, Try again once the party stands on a map, a character made before the start,
 * and the screen after a failed opening turn and a restart.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { ServerMessage } from '@solo-rpg/shared/protocol'
import { CampaignPaths, createCampaign } from '../src/campaign.ts'
import { openCampaign } from '../src/engine.ts'
import { readHistory } from '../src/history.ts'
import { Library } from '../src/library.ts'
import { openingRequest } from '../src/referee/base.ts'
import { ScriptedReferee, type Step } from '../src/referee/scripted.ts'
import type { Plugin, Registry } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import { NO_WANDERING_PLUGINS, serveApp, tempFolder, type Client } from './fixtures.ts'

/** A fake level: two rooms, and with `down` a link with no target in the far one. */
function pit(request: { params: Record<string, unknown> }) {
  const links = request.params.down ? [{ id: 'stairs-down', area: 'room-2', label: 'stairs down', target: null }] : []
  return {
    map: {
      name: 'The Pit',
      size: [60, 30],
      areas: {
        'room-1': { name: 'Room 1', shape: [{ rect: [0, 0, 20, 20] }] },
        'room-2': { name: 'Room 2', shape: [{ rect: [40, 0, 20, 20] }] },
      },
      connections: [{ id: 'hall', a: 'room-1', b: 'room-2' }],
      links,
    },
    entrance: 'room-1',
  }
}

/** The generator `digger` of the Python test, with one make procedure `pit`. */
function digger(): Plugin {
  const plugin: Plugin = {
    name: 'digger',
    kind: 'generator',
    register: (registry: Registry) => {
      registry.addMakeProcedure(plugin, 'pit', pit, {
        label: 'Dig a pit', params: { down: { type: 'boolean', label: 'Stairs down', default: false } },
      } as never)
    },
  }
  return plugin
}

/** A new campaign with no map and a scripted Referee, on the server, with the dice of one fighter. */
async function unplaced(t: TestContext, turns: Step[][], party: Record<string, unknown>[] = [{ name: 'Brannoc' }]) {
  const root = createCampaign(join(tempFolder(t), 'campaign'), ['ose', 'digger'], { party: party as never, premise: 'Ring the bell' })
  const engine = openCampaign(root, new ScriptedDice(Array<number>(19).fill(4)), { ...NO_WANDERING_PLUGINS, digger })
  const referee = new ScriptedReferee(engine, new CampaignPaths(root), turns)
  const app = await serveApp(t, engine, null, referee)
  return { app, referee, engine }
}

async function receiveUntil(client: Client, kind: ServerMessage['type']): Promise<ServerMessage[]> {
  const messages: ServerMessage[] = []
  for (;;) {
    messages.push(await client.receive())
    if (messages.at(-1)!.type === kind) return messages
  }
}

test('start the campaign is refused with an empty party', async (t) => {
  const { app, referee, engine } = await unplaced(t, [], [])
  const client = await app.connect()
  await client.receive()
  client.send({ type: 'start_session' })
  const error = (await receiveUntil(client, 'error')).at(-1) as Extract<ServerMessage, { type: 'error' }>

  assert.ok(error.message.includes('Make a character'))
  assert.deepEqual(referee.turnsSeen, [])
  assert.deepEqual(readHistory(engine.paths), [])
})

test('new campaign writes the premise into the campaign note', async (t) => {
  const folder = tempFolder(t)
  const library = new Library(join(folder, 'campaigns'), NO_WANDERING_PLUGINS, () => new ScriptedDice([]))
  const client = await (await serveApp(t, null, null, null, library)).connect()
  await client.receive()
  client.send({ type: 'new_campaign', name: 'Bell', ruleset: 'ose', generators: [], premise: 'Find the lost bell' })
  const snapshot = (await receiveUntil(client, 'snapshot')).at(-1) as Extract<ServerMessage, { type: 'snapshot' }>

  const note = readFileSync(join(folder, 'campaigns', 'bell', 'vault', '_Campaign.md'), 'utf8')
  assert.ok(note.includes('Find the lost bell'))
  assert.deepEqual(snapshot.state.maps, {})
  assert.deepEqual(snapshot.actions, [])
  assert.deepEqual(snapshot.campaign.offers.map((o) => o.label), ['Start the campaign'])
})

test('the opening request lists the generator parameters and says map not level', () => {
  const rows = [{
    plugin: 'digger', procedure: 'pit', label: 'Dig a pit',
    params: [{ name: 'deep', type: 'boolean', label: 'Stairs down', required: false }],
  }]

  const request = openingRequest(rows, {})

  assert.ok(request.includes('`digger/pit` takes `deep` (Stairs down)'))
  assert.ok(!request.toLowerCase().includes('level 1'))
})
