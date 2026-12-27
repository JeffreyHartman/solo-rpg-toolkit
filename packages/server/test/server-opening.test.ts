/**
 * Tests for the opening turn of a campaign over the WebSocket of `createApp`, with `ScriptedReferee`. Ported from
 * `tests/test_harness_server_opening.py`.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { ServerMessage } from '@solo-rpg/shared/protocol'
import { CampaignPaths, createCampaign } from '../src/campaign.ts'
import { openCampaign } from '../src/engine.ts'
import type { MakeProcedureRow } from '../src/generators.ts'
import { readHistory } from '../src/history.ts'
import { Library } from '../src/library.ts'
import { openingRequest, type TurnInput } from '../src/referee/base.ts'
import { Call, Fail, Say, ScriptedReferee, type Step } from '../src/referee/scripted.ts'
import type { Plugin, Registry } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import { NO_WANDERING_PLUGINS, serveApp, tempFolder, type Client, one } from './fixtures.ts'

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

/** The generator `digger` of the Python test, with one make procedure `digger.pit`. */
function digger(): Plugin {
  const plugin: Plugin = {
    name: 'digger',
    kind: 'module',
    register: (registry: Registry) => {
      registry.addMakeProcedure(plugin, 'digger.pit', pit, {
        label: 'Dig a pit', params: { down: { type: 'boolean', label: 'Stairs down', default: false } },
      } as never)
    },
  }
  return plugin
}

/** A new campaign with no map and a scripted Referee, on the server, with the dice of one fighter. */
async function unplaced(t: TestContext, turns: Step[][], party: Record<string, unknown>[] = [{ name: 'Brannoc' }]) {
  const root = createCampaign(join(tempFolder(t), 'campaign'), ['ose', 'digger'], { party: party as never, premise: 'Ring the bell' })
  const engine = openCampaign(root, new ScriptedDice(Array<number>(22).fill(4)), { ...NO_WANDERING_PLUGINS, digger })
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

const LEVEL_1 = Call('mcp__engine__make_map', {
  source: 'generator', plugin: 'digger', procedure: 'digger.pit', map: 'level-1',
  params: { down: true }, reason: 'The dungeon under the hill.',
})
const TOWN = Call('mcp__engine__make_map', {
  source: 'referee', map: 'town', name: 'Hobb Ferry', settlement: true, reason: 'Where the campaign starts.',
  size: [100, 40],
  areas: [
    {
      id: 'square', name: 'Market square', fog: 'explored', shape: [{ rect: [0, 0, 40, 30] }],
      features: [
        { label: 'The Brass Scales', at: [10, 10], kind: 'shop' },
        { label: 'The Fox', at: [30, 10], kind: 'inn' },
        { label: 'Shrine of the Bell', at: [20, 25], kind: 'temple' },
      ],
    },
    { id: 'gate', name: 'North gate', fog: 'explored', shape: [{ rect: [60, 0, 40, 30] }] },
  ],
  connections: [{ id: 'lane', a: 'square', b: 'gate', label: 'muddy lane' }],
  links: [{ id: 'road', area: 'gate', label: 'hill road', target: { map: 'level-1', area: 'room-1' }, time: { amount: 24, unit: 'turn' } }],
})
const RETURN = Call('mcp__engine__set_map', {
  map: 'level-1', change: 'add_link', reason: 'The way back to town.',
  link: { id: 'back', area: 'room-1', label: 'hill road', target: { map: 'town', area: 'gate' }, time: { amount: 24, unit: 'turn' } },
})
const PLACE = Call('mcp__engine__place_party', { map: 'town', area: 'square', reason: 'The party arrives.' })
const OPENING: Step[] = [LEVEL_1, TOWN, RETURN, PLACE, Say('Rain falls on the market.')]

type ErrorMessage = Extract<ServerMessage, { type: 'error' }>

const turnEnds = (message: ServerMessage) => message.type === 'turn' && !message.running

/** The messages up to the end of the Referee turn, the `turn` message that ends it included. */
async function receiveTurn(client: Client): Promise<ServerMessage[]> {
  const messages: ServerMessage[] = []
  do messages.push(await client.receive())
  while (!turnEnds(messages.at(-1)!))
  return messages
}

/** Send Start the campaign on a new connection, and return the history and the messages of the opening turn. */
async function start(client: Client) {
  await client.receive()
  client.send({ type: 'start_session' })
  const history = (await receiveUntil(client, 'history')).at(-1) as Extract<ServerMessage, { type: 'history' }>
  return { history, messages: await receiveTurn(client) }
}

test('start the campaign runs the opening turn that puts the party in the town', async (t) => {
  const { app, referee, engine } = await unplaced(t, [OPENING])
  const { history, messages } = await start(await app.connect())

  const card = (history.entries.at(-1) as { events: Record<string, unknown>[] }).events[0]!
  assert.deepEqual([card.type, card.map, card.area], ['session_started', null, null])
  const state = engine.state()
  assert.equal(state.active_map, 'town')
  assert.equal(state.maps['level-1']!.fog, 'hidden')
  assert.deepEqual(Object.fromEntries(state.maps['level-1']!.links.map((link) => [link.id, link.target])), {
    'stairs-down': null, back: { map: 'town', area: 'gate' },
  })
  const opening = one(referee.turnsSeen)
  assert.ok(opening.playerInput.includes('_Campaign.md'))
  assert.ok(opening.playerInput.includes('digger/digger.pit') && opening.playerInput.includes('`down`'))
  assert.ok(opening.playerInput.includes('`{amount: 18, unit: "turn"}` is 3 hours'))
  const shown = (messages.filter((m) => m.type === 'events').at(-1) as Extract<ServerMessage, { type: 'events' }>).state
  assert.deepEqual(Object.keys(shown.maps), ['town'])
  assert.deepEqual(shown.maps.town!.links.map((link) => link.label), ['hill road'])
  assert.ok(readFileSync(engine.paths.rawLog(1), 'utf8').includes('Rain falls on the market.'))
  assert.ok(readFileSync(engine.paths.refereeLog(1), 'utf8').includes('The Referee made the hidden map The Pit'))
})

const FAILED_OPENINGS: [name: string, made: Step[], end: Step, listed: string[]][] = [
  ['a turn that ends after the dungeon', [LEVEL_1], Say('The road is long.'), ['- `level-1`: The Pit']],
  ['a failed turn after both maps', [LEVEL_1, TOWN, RETURN], Fail('You have hit your plan limit.'), ['- `level-1`: The Pit', '- `town`: Hobb Ferry']],
]
for (const [name, made, end, listed] of FAILED_OPENINGS) {
  test(`an opening turn that places no party offers try again which lists the maps it made [${name}]`, async (t) => {
    const { app, referee, engine } = await unplaced(t, [[...made, end], OPENING.slice(made.length)])
    const client = await app.connect()
    const { messages } = await start(client)
    const error = one(messages.filter((m) => m.type === 'error'))
    client.send({ type: error.offer!.message })
    await receiveTurn(client)

    assert.equal(error.offer!.label, 'Try again')
    const [first, again] = referee.turnsSeen as [TurnInput, TurnInput]
    assert.equal(again.conversation, first.conversation)
    assert.match(again.playerInput, /do not make them again/)
    assert.deepEqual(again.playerInput.split('\n').filter((line) => line.startsWith('- ')), listed)
    assert.ok(again.digest!.includes('The Referee made the hidden map The Pit (level-1)'))
    assert.equal(engine.state().active_map, 'town')
  })
}

test('try again is refused once the party stands on a map', async (t) => {
  const { app, referee } = await unplaced(t, [OPENING])
  const client = await app.connect()
  await start(client)
  client.send({ type: 'opening_turn' })
  const error = (await receiveUntil(client, 'error')).at(-1) as ErrorMessage

  assert.ok(error.message.includes('has started'))
  assert.equal(referee.turnsSeen.length, 1)
})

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
  client.send({ type: 'new_campaign', name: 'Bell', ruleset: 'ose', modules: [], premise: 'Find the lost bell' })
  const snapshot = (await receiveUntil(client, 'snapshot')).at(-1) as Extract<ServerMessage, { type: 'snapshot' }>

  const note = readFileSync(join(folder, 'campaigns', 'bell', 'vault', '_Campaign.md'), 'utf8')
  assert.ok(note.includes('Find the lost bell'))
  assert.deepEqual(snapshot.state.maps, {})
  assert.deepEqual(snapshot.actions, [])
  assert.deepEqual(snapshot.campaign.offers.map((o) => o.label), ['Start the campaign'])
})

test('the opening request lists the generator parameters and says map not level', () => {
  const rows: MakeProcedureRow[] = [{
    plugin: 'digger', procedure: 'digger.pit', label: 'Dig a pit',
    params: [{ name: 'deep', type: 'boolean', label: 'Stairs down', required: false }],
  }]

  const request = openingRequest(rows, {}, [])

  assert.ok(request.includes('`digger/digger.pit` takes `deep` (Stairs down)'))
  assert.ok(!request.toLowerCase().includes('level 1'))
})

test('the opening request asks for a town with its services and a road that takes time both ways', () => {
  const request = openingRequest([], {}, [{ key: 'watch', label: 'watch', plural: 'watches', seconds: 4 * 3600 }, { key: 'day', label: 'day', plural: 'days', seconds: 86400 }])

  const [, town, back, place] = [2, 3, 4, 5].map((step) => request.split('\n').find((line) => line.startsWith(`${step}. `))!)
  for (const asked of ['`town`', '`settlement: true`', '`explored`', '`shop`', '`inn`', '`temple`', 'link to the entrance area of the dungeon map', '`time`']) {
    assert.ok(town!.includes(asked), asked)
  }
  assert.ok(town!.includes('`{amount: 1, unit: "watch"}` is 4 hours'))
  assert.match(back!, /return link, from the entrance area of the dungeon map .* same `time`/)
  assert.match(place!, /town.*`place_party`/)
  assert.doesNotMatch(request, /approach|\bose\b|old-school|flextale/i)
})

test('a campaign with no ruleset gets an opening request that asks for no time on the road', async (t) => {
  const root = createCampaign(join(tempFolder(t), 'campaign'), [], { party: [{ name: 'Brannoc' }] as never })
  const engine = openCampaign(root, new ScriptedDice([]), NO_WANDERING_PLUGINS)
  const referee = new ScriptedReferee(engine, new CampaignPaths(root), [[Say('The road is long.')]])
  await start(await (await serveApp(t, engine, null, referee)).connect())

  const request = one(referee.turnsSeen).playerInput
  assert.match(request, /link to the entrance area of the dungeon map/)
  assert.doesNotMatch(request, /\btime\b/)
})

test('a character made before the start leaves start the campaign on the screen', async (t) => {
  const { app, referee, engine } = await unplaced(t, [[Say('Ideas: a scar.')], OPENING], [])
  const first = await app.connect()
  await first.receive()
  first.send({ type: 'say', text: 'Help me make my character.' })
  await receiveTurn(first)
  first.send({ type: 'act', command: { type: 'ose.roll_scores', method: '3d6' } })
  await receiveUntil(first, 'events')
  first.send({ type: 'act', command: { type: 'procedure', name: 'ose.create_character', inputs: { class: 'Fighter', character_name: 'Tess' } } })
  await receiveUntil(first, 'events')
  const client = await app.connect()
  const screen = ((await client.receive()) as Extract<ServerMessage, { type: 'snapshot' }>).campaign
  client.send({ type: 'start_session' })
  const history = (await receiveUntil(client, 'history')).at(-1) as Extract<ServerMessage, { type: 'history' }>
  await receiveTurn(client)

  assert.deepEqual(screen.offers.map((o) => o.label), ['Start the campaign'])
  const [ideas, opening] = referee.turnsSeen as [TurnInput, TurnInput]
  assert.equal(opening.conversation, ideas.conversation)
  assert.ok(opening.digest!.includes('Tess the Fighter joins the party.'))
  assert.equal((history.entries.at(-1) as { events: Record<string, unknown>[] }).events[0]!.type, 'session_started')
  assert.equal(engine.state().active_map, 'town')
})

test('after a failed opening turn and a restart the screen offers start the campaign again', async (t) => {
  const { app, engine } = await unplaced(t, [[LEVEL_1], OPENING.slice(1)])
  const first = await app.connect()
  await start(first)
  const client = await app.connect()
  const screen = ((await client.receive()) as Extract<ServerMessage, { type: 'snapshot' }>).campaign
  client.send({ type: 'start_session' })
  const history = (await receiveUntil(client, 'history')).at(-1) as Extract<ServerMessage, { type: 'history' }>
  await receiveTurn(client)

  assert.deepEqual(screen.offers.map((o) => o.label), ['Start the campaign'])
  const cards = history.entries.flatMap((entry) => (entry as { events?: Record<string, unknown>[] }).events ?? []).filter((e) => e.type === 'session_started')
  assert.equal(cards.length, 1)
  assert.equal(engine.state().active_map, 'town')
})
