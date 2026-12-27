/**
 * Tests for the Referee turns of `createApp` through a real socket, with `ScriptedReferee`. Ported from the Referee
 * parts of `tests/test_harness_server.py`, `test_harness_server_control.py`, `test_harness_server_digest.py`,
 * `test_harness_server_proposals.py`, `test_harness_server_secrets.py` and `test_harness_referee_judgment.py`.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { ServerMessage } from '@solo-rpg/shared/protocol'
import type { Engine } from '../src/engine.ts'
import { readHistory } from '../src/history.ts'
import { partyArea } from '../src/mapstate.ts'
import { Library, type RefereeFactory } from '../src/library.ts'
import type { ContextPart } from '../src/referee/base.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { RefereeEvent } from '../src/referee/events.ts'
import { Call, Fail, Say, ScriptedReferee, type Step } from '../src/referee/scripted.ts'
import type { ServedReferee } from '../src/server.ts'
import { encounterState, makeEngine } from './flextale-fakes.ts'
import { BUILTIN_PLUGINS, makeCampaign, NO_WANDERING_PLUGINS, reopen, serveApp, tempFolder, type Client, openTestCampaign, oseEngine, oseRegistry, one } from './fixtures.ts'

type Message = ServerMessage & Record<string, unknown>
type RefereeMessage = { type: 'referee'; event: Record<string, unknown> & { type: string } }

const turnEnds = (message: Message) => message.type === 'turn' && message.running === false

/** The messages up to the end of the Referee turn, the `turn` message that ends it included. */
async function receiveTurn(client: Client): Promise<Message[]> {
  const messages: Message[] = []
  do messages.push((await client.receive()) as Message)
  while (!turnEnds(messages.at(-1)!))
  return messages
}

async function receiveUntil(client: Client, done: (message: Message) => boolean): Promise<Message[]> {
  const messages: Message[] = []
  do messages.push((await client.receive()) as Message)
  while (!done(messages.at(-1)!))
  return messages
}

/** The messages of a Referee turn up to its `done` event, without the `turn` messages, as the Python tests read them. */
async function receiveUntilDone(client: Client): Promise<Message[]> {
  const messages: Message[] = []
  for (;;) {
    const message = (await client.receive()) as Message
    if (turnEnds(message)) return messages
    if (message.type === 'turn') continue
    const last = messages.at(-1) as RefereeMessage | undefined
    if (!(last?.type === 'referee' && last.event.type === 'done')) messages.push(message)
  }
}

async function refereeClient(t: TestContext, turns: Step[][], rolls: number[] = [], engine: Engine = oseEngine(t, rolls)) {
  const referee = new ScriptedReferee(engine, engine.paths, turns)
  const served = await serveApp(t, engine, null, referee)
  const client = await served.connect()
  const hello = (await client.receive()) as Message
  return { client, referee, engine, hello, served }
}

const events = (message: Message) => (message.events as { type: string }[]).map((e) => e.type)
const refereeEvents = (messages: Message[]) => messages.filter((m): m is Message & RefereeMessage => m.type === 'referee').map((m) => m.event)

// test_harness_server.py

test('free text echoes the player and streams the narration', async (t) => {
  const { client, referee } = await refereeClient(t, [[Say('Dust '), Say('drifts.')]])

  client.send({ type: 'say', text: 'I look around.' })
  const messages = await receiveUntilDone(client)

  assert.deepEqual(messages[0], { type: 'player', text: 'I look around.' })
  assert.deepEqual(refereeEvents(messages.slice(1)).map((e) => e.type), ['text', 'text', 'done'])
  assert.equal(refereeEvents(messages.slice(1)).map((e) => (e.text as string | undefined) ?? '').join(''), 'Dust drifts.')
  assert.equal(referee.turnsSeen[0]!.playerInput, 'I look around.')
})

test('an out-of-character message echoes as out of character and asks the Referee to take it as fact', async (t) => {
  const { client, referee } = await refereeClient(t, [[Say('Noted.')]])

  client.send({ type: 'say_ooc', text: 'The meaning roll reads as a betrayal.' })
  const messages = await receiveUntilDone(client)

  assert.deepEqual(messages[0], { type: 'player', text: 'The meaning roll reads as a betrayal.', ooc: true })
  const input = referee.turnsSeen[0]!.playerInput
  assert.ok(input.includes('The meaning roll reads as a betrayal.'))
  assert.match(input, /out of character/i)
  assert.match(input, /as a fact of the fiction/)
  assert.match(input, /answer in plain words, with no narration/i)
  assert.match(input, /the player reads the answer in the chat/i)
  assert.match(input, /only what the party has found/)
})

test('the raw log marks an out-of-character message and the history keeps it apart', async (t) => {
  const { client, engine } = await refereeClient(t, [[Say('Noted.')]])

  client.send({ type: 'say_ooc', text: 'He lies.' })
  await receiveUntilDone(client)

  assert.ok(readFileSync(engine.paths.rawLog(1), 'utf8').includes('- Player (out of character): He lies.\n'))
  assert.deepEqual(readHistory(engine.paths).filter((e) => e.type === 'player'), [{ session: 1, type: 'player', text: 'He lies.', ooc: true }])
})

test('all that the Referee says to an out-of-character message is an answer, as text and as a note', async (t) => {
  const note = Call('mcp__engine__out_of_character_note', { text: 'No tool searches for you.' })
  const { client, engine } = await refereeClient(t, [[Say('Searching takes '), Say('a turn.'), note, Say('Ask me again.')]])

  client.send({ type: 'say_ooc', text: 'How does searching work?' })
  const messages = await receiveUntilDone(client)

  const answers = [
    { type: 'ooc_note', text: 'Searching takes a turn.', answer: true },
    { type: 'ooc_note', text: 'No tool searches for you.', answer: true },
    { type: 'ooc_note', text: 'Ask me again.', answer: true },
  ]
  assert.deepEqual(refereeEvents(messages).filter((e) => e.type === 'text'), [
    { type: 'text', text: 'Searching takes ', ooc: true },
    { type: 'text', text: 'a turn.', ooc: true },
    { type: 'text', text: 'Ask me again.', ooc: true },
  ])
  assert.deepEqual(one(messages.filter((m) => m.type === 'events')).events, [answers[1]])
  assert.deepEqual(readHistory(engine.paths).slice(1), answers.map((event) => ({ session: 1, type: 'events', events: [event] })))
  const log = readFileSync(engine.paths.rawLog(1), 'utf8')
  for (const { text } of answers) assert.ok(log.includes(`- Referee (out of character): ${text}\n`), text)
})

test('after an out-of-character answer, a turn of play has narration and plain notes again', async (t) => {
  const note = Call('mcp__engine__out_of_character_note', { text: 'No tool adds a light.' })
  const { client, engine } = await refereeClient(t, [[Say('A turn.')], [note, Say('It stays dark.')]])
  client.send({ type: 'say_ooc', text: 'How long does a search take?' })
  await receiveUntilDone(client)

  client.send({ type: 'say', text: 'I light a lamp.' })
  const messages = await receiveUntilDone(client)

  const event = { type: 'ooc_note', text: 'No tool adds a light.' }
  assert.deepEqual(one(messages.filter((m) => m.type === 'events')).events, [event])
  assert.deepEqual(refereeEvents(messages).filter((e) => e.type === 'text'), [{ type: 'text', text: 'It stays dark.' }])
  assert.deepEqual(readHistory(engine.paths).slice(-2), [
    { session: 1, type: 'events', events: [event] },
    { session: 1, type: 'narration', text: 'It stays dark.' },
  ])
})

test('an engine tool in a turn also sends the engine events and new state', async (t) => {
  const { client } = await refereeClient(t, [[Say('You go.'), Call('mcp__engine__move', { to: 'hall' })]])

  client.send({ type: 'say', text: 'I walk east.' })
  const messages = await receiveUntilDone(client)

  const kinds = messages.map((m) => (m.type === 'referee' ? (m as RefereeMessage).event.type : m.type))
  assert.deepEqual(kinds, ['player', 'text', 'tool_start', 'tool_result', 'events', 'done'])
  assert.deepEqual(events(messages[4]!), ['area_revealed', 'moved', 'time_passed'])
  assert.equal(partyArea(messages[4]!.state as never), 'hall')
})

test('a clicked action is narrated by the referee after its events', async (t) => {
  const { client, referee } = await refereeClient(t, [[Say('The hall is long.')]])

  client.send({ type: 'act', command: { type: 'move', to: 'hall' } })
  const messages = await receiveUntilDone(client)

  assert.equal(messages[0]!.type, 'events')
  assert.deepEqual(refereeEvents(messages.slice(1)).map((e) => e.type), ['text', 'done'])
  assert.ok(referee.turnsSeen[0]!.playerInput.includes('Long Hall'))
})

test('the referee stream reaches every open connection', async (t) => {
  const { client: talker, served } = await refereeClient(t, [[Say('Hello.')]])
  const watcher = await served.connect()
  await watcher.receive()

  talker.send({ type: 'say', text: 'Hi.' })
  await receiveUntilDone(talker)
  const seen = await receiveUntilDone(watcher)

  assert.equal(seen[0]!.type, 'player')
  assert.deepEqual((seen[1] as RefereeMessage).event, { type: 'text', text: 'Hello.' })
})

/** A Referee whose turn yields `first`, then waits for `release` before it yields `done`, or throws `failure`. */
function heldReferee(first: RefereeEvent[] = [{ type: 'text', text: 'Hm.' }], failure: Error | null = null) {
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  const referee: ServedReferee = {
    async *turn() {
      yield* first
      if (failure !== null) throw failure
      await released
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
  return { referee, release }
}

test('a referee that fails ends the turn with an error', async (t) => {
  const { referee } = heldReferee([{ type: 'text', text: 'Hm' }], new Error('the CLI went away'))
  const client = await (await serveApp(t, oseEngine(t), null, referee)).connect()
  await client.receive()

  client.send({ type: 'say', text: 'Hello?' })
  const messages = await receiveUntilDone(client)

  const last = (messages.at(-1) as RefereeMessage).event
  assert.equal(last.type, 'done')
  assert.ok((last.error as string).includes('the CLI went away'))
})

// test_harness_server_control.py

test('a move into an unseen area starts one referee turn with the wake reason', async (t) => {
  const { client, referee } = await refereeClient(t, [[Say('A long hall.')]])

  client.send({ type: 'act', command: { type: 'move', to: 'hall' } })
  const messages = await receiveTurn(client)

  assert.deepEqual(messages.slice(0, 2).map((m) => m.type), ['events', 'turn'])
  assert.deepEqual(messages[1], { type: 'turn', running: true })
  assert.equal(referee.turnsSeen.length, 1)
  assert.ok(referee.turnsSeen[0]!.playerInput.includes('Long Hall, an area it has not explored'), referee.turnsSeen[0]!.playerInput)
})

test('the input of a waking command marks the hidden events, and the context drawer leaves them out', async (t) => {
  const { engine } = makeEngine(t, [13, 1]) // a secret in the hall
  const { client, referee } = await refereeClient(t, [[Say('A long hall.')]], [], engine)

  client.send({ type: 'act', command: { type: 'move', to: 'area-2' } })
  const messages = await receiveTurn(client)

  assert.equal(referee.turnsSeen[0]!.playerInput, `The player clicked an action. The engine reports:
- New area: Area 2.
- Encounter: Secret [table row: Secret] (hidden from the player)
- Secret: A hidden latch [table row: A hidden latch] (hidden from the player)
- Encounter in Area 2 (new area): nothing obvious.
- The Referee must answer: the party enters Area 2, an area it has not explored
- The party moves from Start to Area 2.
- Day 1, turn 2.
Narrate the result.`)
  const context = one(messages.filter((m) => m.type === 'context'))
  const input = (context.parts as { label: string; text: string }[]).find((p) => p.label === 'Player input')!.text
  assert.equal(input, `The player clicked an action. The engine reports:
- New area: Area 2.
- Encounter in Area 2 (new area): nothing obvious.
- The party moves from Start to Area 2.
- Day 1, turn 2.
Narrate the result.`)
})

test('the input for an encounter holds the words of the table for the monsters', async (t) => {
  const { engine } = makeEngine(t, [16, 1, 2, 2, 5, 5, 3, 4]) // two goblins, 40 feet away, neutral
  const { client, referee } = await refereeClient(t, [[Say('They look up.')]], [], engine)

  client.send({ type: 'act', command: { type: 'move', to: 'area-2' } })
  await receiveTurn(client)

  const input = referee.turnsSeen[0]!.playerInput
  assert.ok(input.includes('Combat: Two fake goblins') && input.includes('2 goblins appear in Area 2.\n'), input)
})

/** An engine with the thief Wren, whose next die is 73: a failed attempt to move silently, by a roll that no other number holds. */
const thiefEngine = (t: TestContext) => oseEngine(t, [73], { party: [{ name: 'Wren', class: 'Thief', level: 1 }] })
const SNEAK = { member: 'c1', skill: 'Move silently' }
const SNEAK_SHOWN = 'Wren tries to move silently. Only the Referee knows how well.'
const HIDDEN_RESULT = /73|success|failure|"hidden"/i

test('no message to the browser holds the result of a thief skill that the thief cannot judge', async (t) => {
  const { client, referee, engine, served } = await refereeClient(t, [[Say('The gravel is quiet.')]], [], thiefEngine(t))

  client.send({ type: 'act', command: { type: 'procedure', name: 'ose.thief_skill', inputs: SNEAK } })
  const messages = await receiveTurn(client)
  const reloaded = await served.connect()
  messages.push((await reloaded.receive()) as Message)
  reloaded.send({ type: 'resume_session' })
  messages.push(...await receiveUntil(reloaded, (m) => m.type === 'history'))

  assert.equal(referee.turnsSeen[0]!.playerInput, `The player clicked an action. The engine reports:
- ${SNEAK_SHOWN}
- Wren tries to move silently: rolled 73, needs 20 or less. Failure. (hidden from the player)
- The Referee must answer: Wren tries to move silently, and only you know how well
Narrate the result.`)
  assert.ok(JSON.stringify(readHistory(engine.paths)).includes('rolled 73'))
  assert.deepEqual(messages.map((m) => m.type).filter((type) => type !== 'referee'), ['events', 'turn', 'context', 'turn', 'snapshot', 'history'])
  for (const message of messages) assert.doesNotMatch(JSON.stringify(message), HIDDEN_RESULT, message.type)
  for (const type of ['events', 'context', 'history']) assert.ok(JSON.stringify(one(messages.filter((m) => m.type === type))).includes(SNEAK_SHOWN), type)
})

test('no message to the browser holds the result of a hidden thief skill that the Referee starts', async (t) => {
  const propose = Call('mcp__engine__propose', { procedure: 'ose.thief_skill', inputs: SNEAK, reason: 'Wren creeps past the guard.' })
  const { client, referee } = await refereeClient(t, [[propose, Say('The guard turns.')]], [], thiefEngine(t))

  client.send({ type: 'say', text: 'I creep past the guard.' })
  const messages = await receiveTurn(client)

  assert.ok(referee.turnContext().some((part) => part.text.includes('rolled 73')))
  for (const message of messages) assert.doesNotMatch(JSON.stringify(message), HIDDEN_RESULT, message.type)
  assert.ok(JSON.stringify(messages).includes(SNEAK_SHOWN))
})

test('a play turn gives the Referee the hidden roll of the party\'s area and of no other area', async (t) => {
  const { engine } = makeEngine(t, [9, 1, 3, 13, 1]) // a trap in the hall, then a secret in the chamber
  for (const to of ['area-2', 'start', 'chamber']) engine.act({ type: 'move', to })
  const readState = [Call('mcp__engine__edit', { who: 'c1', change: 'add_item', value: 'rope', reason: 'It hangs on a hook.' }), Call('mcp__engine__state', {}), Say('Dust.')]
  const { client, referee } = await refereeClient(t, [readState, readState], [], engine)
  const turn = async () => {
    client.send({ type: 'say', text: 'I look around.' })
    const context = one((await receiveTurn(client)).filter((m) => m.type === 'context'))
    const tool = referee.turnContext().at(-1)!.text
    return { got: `${referee.turnsSeen.at(-1)!.prompt}\n${tool}`, tool, drawer: JSON.stringify(context) }
  }

  const chamber = await turn()

  assert.ok(chamber.tool.includes('A hidden latch') && !chamber.got.includes('Save vs breath'), chamber.got)
  assert.ok(!chamber.drawer.includes('A hidden latch'))
  for (const to of ['start', 'area-2']) engine.act({ type: 'move', to })
  const hall = await turn()
  assert.ok(hall.tool.includes('Dart: Save vs breath') && !hall.got.includes('A hidden latch'), hall.got)
})

test('the input of a waking route leaves out the hidden roll of an area that the party only passed', async (t) => {
  const { engine } = makeEngine(t, [1, 15, 11, 2, 2, 5, 5, 3, 4, 9, 1, 3]) // nothing in the hall, a neutral ogre in the chamber, then a trap at the start
  for (const to of ['area-2', 'start', 'chamber', 'start', 'area-2']) engine.act({ type: 'move', to })
  const { client, referee } = await refereeClient(t, [[Say('The ogre looks up.')]], [], engine)

  client.send({ type: 'act', command: { type: 'drop', at: [20, 65] } }) // through the start, the fourth backtrack
  await receiveTurn(client)

  assert.equal(encounterState(engine).rolls!.find((roll) => roll.area === 'start')!.outcomes[0]!.kind, 'trap')
  const { playerInput, prompt } = referee.turnsSeen[0]!
  assert.match(playerInput, /the party enters Chamber, where it meets/)
  assert.ok(!prompt.includes('Dart') && !prompt.includes('Encounter: Trap'), prompt)
})

test('the input of a failed check has the line of its card and no bare event type', async (t) => {
  const { engine } = makeEngine(t, [11, 1, 3, 20]) // an obstacle with a DC, then the check die
  engine.act({ type: 'move', to: 'area-2' })
  engine.act({ type: 'procedure', name: 'flextale.trap_check', inputs: { member: 'c1' } })
  const { client, referee } = await refereeClient(t, [[Say('You slip.')]], [], engine)

  client.send({ type: 'answer_judgment', id: (engine.state().judgments!.pending[0] as { id: string }).id, answer: 'STR' })
  await receiveTurn(client)

  const input = referee.turnsSeen[0]!.playerInput
  assert.match(input, /- Brannoc checks STR .* Failure\.\n- The Referee must answer: /)
})

test('a quiet move shows its events and starts no referee turn', async (t) => {
  const { client, referee } = await refereeClient(t, [[Say('A long hall.')]])
  client.send({ type: 'act', command: { type: 'move', to: 'hall' } })
  await receiveTurn(client)

  client.send({ type: 'act', command: { type: 'move', to: 'gate' } })
  const quiet = (await client.receive()) as Message
  client.send({ type: 'dance' })
  const after = await client.receive()

  assert.equal(quiet.type, 'events')
  assert.deepEqual(events(quiet), ['moved', 'time_passed'])
  assert.equal(after.type, 'error')
  assert.equal(referee.turnsSeen.length, 1)
})

test('a give shows its event and starts no referee turn', async (t) => {
  const engine = reopen(makeCampaign(join(tempFolder(t), 'give'), { plugins: ['fake'], party: [{ name: 'Aldric' }, { name: 'Brena' }] }))
  engine.act({ type: 'set_field', who: 'c1', field: 'items', op: 'add', value: { name: 'Torch', quantity: 6 } })
  const { client, referee } = await refereeClient(t, [[Say('Unused.')]], [], engine)

  client.send({ type: 'act', command: { type: 'give', item: 'i1', quantity: 2, to: 'c2' } })
  const given = (await client.receive()) as Message
  client.send({ type: 'dance' })
  const after = await client.receive()

  assert.deepEqual(events(given), ['item_given'])
  assert.equal(after.type, 'error')
  assert.deepEqual(referee.turnsSeen, [])
})

for (const command of [{ type: 'procedure', name: 'ose.initiative', actor: 'referee' }, { type: 'propose', procedure: 'ose.search', reason: 'x', actor: 'referee' }]) {
  test(`a client cannot set the actor [${command.type}]`, async (t) => {
    const { client, referee } = await refereeClient(t, [], [], openTestCampaign(makeCampaign(join(tempFolder(t), 'ose')), oseRegistry()))

    client.send({ type: 'act', command, actor: 'referee' })
    const error = (await client.receive()) as Message

    assert.equal(error.type, 'error')
    assert.ok((error.message).includes('only the referee'), error.message)
    assert.deepEqual(referee.turnsSeen, [])
  })
}

test('ask the referee starts a turn with no text', async (t) => {
  const { client, referee } = await refereeClient(t, [[Say('The torch gutters.')]])

  client.send({ type: 'ask' })
  const messages = await receiveTurn(client)

  assert.deepEqual(messages[0], { type: 'turn', running: true })
  assert.ok(refereeEvents(messages).map((e) => e.text).includes('The torch gutters.'))
  assert.equal(referee.turnsSeen.length, 1)
})

test('ask the referee on a card starts a turn whose input names the card and its result', async (t) => {
  const { client, referee } = await refereeClient(t, [[Say('The goblin reels.')]])
  const card = {
    procedure: 'ose.attack', outcome: 'hit', outcome_label: 'Hit', tone: 'good', dice: '1d20', rolls: [17], total: 17,
    cite: { rule: 'ose.combat', book: 'OSE', section: 'Combat', pages: [3] }, text: 'Bera hits the goblin.',
    attacker: 'Bera', defender: 'Goblin',
  }
  const damage = { ...card, procedure: 'ose.damage', outcome: 'damage', outcome_label: 'Damage', dice: '1d8', rolls: [5], total: 5, text: 'Goblin takes 5 damage.' }

  client.send({ type: 'ask', cards: [card, damage] })
  const messages = await receiveTurn(client)

  const input = referee.turnsSeen[0]!.playerInput
  assert.ok(input.includes('Bera attacks Goblin: Hit. Bera hits the goblin.'), input)
  assert.ok(input.includes('1d20 [17] = 17'), input)
  assert.ok(input.includes('Goblin takes 5 damage.'), input)
  assert.equal(messages[0]!.type, 'player')
  assert.ok(refereeEvents(messages).map((e) => e.text).includes('The goblin reels.'))
})

test('ask the referee on a table card gives the Referee the whole row', async (t) => {
  const { client, referee } = await refereeClient(t, [[Say('Stones fill the hall.')]])
  const card = { outcome_label: 'Obstacle', text: 'Obstacle: Rubble', table_text: 'Rubble: Strength check' }

  client.send({ type: 'ask', cards: [card] })
  await receiveTurn(client)

  const input = referee.turnsSeen[0]!.playerInput
  assert.ok(input.includes('Obstacle: Rubble [table row: Rubble: Strength check]'), input)
})

test('ask the referee with cards that are not mechanics cards gets an error and no turn', async (t) => {
  const { client, referee } = await refereeClient(t, [[Say('Never said.')]])

  client.send({ type: 'ask', cards: [{ text: 'no label' }] })
  const reply = (await client.receive()) as Message

  assert.equal(reply.type, 'error')
  assert.deepEqual(referee.turnsSeen, [])
})

test('the server refuses a direct action while a referee turn runs', async (t) => {
  const engine = oseEngine(t)
  const { referee, release } = heldReferee()
  const client = await (await serveApp(t, engine, null, referee)).connect()
  await client.receive()

  client.send({ type: 'say', text: 'I wait.' })
  assert.deepEqual([(await client.receive()).type, (await client.receive()).type, (await client.receive()).type], ['player', 'turn', 'referee'])
  client.send({ type: 'act', command: { type: 'move', to: 'hall' } })
  const refused = (await receiveUntil(client, (m) => m.type === 'error')).at(-1)!
  release()
  await receiveTurn(client)
  client.send({ type: 'act', command: { type: 'move', to: 'hall' } })
  const moved = await client.receive()

  assert.ok((refused.message as string).includes('Referee'))
  assert.equal(moved.type, 'events')
  assert.equal(partyArea(engine.state()), 'hall')
})

test('the snapshot says whether a referee turn runs', async (t) => {
  const { hello } = await refereeClient(t, [])

  assert.equal(hello.referee_turn, false)
})

test('the snapshot says whether a Referee runs in the campaign that the library opens', async (t) => {
  const runs = async (factory: RefereeFactory | null) => {
    const library = new Library(join(tempFolder(t), 'campaigns'), BUILTIN_PLUGINS, () => new ScriptedDice([]), factory)
    const id = library.create('Delve', { ruleset: 'ose', modules: [] })
    const client = await (await serveApp(t, null, null, null, library)).connect()
    await client.receive()
    client.send({ type: 'open_campaign', id })
    return (await receiveUntil(client, (m) => m.type === 'snapshot')).at(-1)!.referee_runs
  }

  assert.equal(await runs(() => heldReferee().referee), true)
  assert.equal(await runs(null), false)
})

test('a new connection during a referee turn gets a snapshot that says the turn runs', async (t) => {
  const { referee, release } = heldReferee()
  const served = await serveApp(t, oseEngine(t), null, referee)
  const client = await served.connect()
  await client.receive()
  client.send({ type: 'ask' })
  await client.receive()

  const late = await served.connect()
  const hello = (await late.receive()) as Message
  release()
  await receiveTurn(client)

  assert.equal(hello.referee_turn, true)
})

test('opening another campaign during a referee turn leaves the new one free', async (t) => {
  const library = new Library(join(tempFolder(t), 'campaigns'), BUILTIN_PLUGINS, () => new ScriptedDice([]), () => heldReferee().referee)
  const first = library.create('First', { ruleset: 'ose', modules: [] })
  const second = library.create('Second', { ruleset: 'ose', modules: [] })
  const client = await (await serveApp(t, null, null, null, library)).connect()
  await client.receive()
  client.send({ type: 'open_campaign', id: first })
  await client.receive()
  client.send({ type: 'ask' })
  assert.deepEqual(await client.receive(), { type: 'turn', running: true })
  client.send({ type: 'open_campaign', id: second })
  const opened = (await receiveUntil(client, (m) => m.type === 'snapshot')).at(-1)!
  client.send({ type: 'act', command: { type: 'procedure', name: 'ose.rest' } })
  const rested = (await receiveUntil(client, (m) => m.type === 'events' || m.type === 'error')).at(-1)!

  assert.equal(opened.referee_turn, false)
  assert.equal(rested.type, 'events', JSON.stringify(rested))
})

test('a start that waits on an owed write up keeps its connection when another campaign opens', async (t) => {
  const engine = reopen(makeCampaign(join(tempFolder(t), 'owing'), { plugins: ['ose'] }), undefined, NO_WANDERING_PLUGINS)
  engine.act({ type: 'move', to: 'hall' })
  engine.closeWithoutWriteup()
  const library = new Library(join(tempFolder(t), 'campaigns'), BUILTIN_PLUGINS, () => new ScriptedDice([]))
  const other = library.create('Other', { ruleset: 'ose', modules: [] })
  const served = await serveApp(t, engine, null, heldReferee().referee, library)
  const starter = await served.connect()
  const switcher = await served.connect()
  await starter.receive()
  await switcher.receive()
  starter.send({ type: 'start_session' })
  assert.deepEqual(await starter.receive(), { type: 'turn', running: true })

  switcher.send({ type: 'open_campaign', id: other })
  await receiveUntil(starter, (m) => m.type === 'snapshot')
  starter.send({ type: 'list_campaigns' })

  assert.equal((await receiveUntil(starter, (m) => m.type === 'library')).at(-1)!.type, 'library')
})

test('a character sheet edit starts no referee turn', async (t) => {
  const { client, referee } = await refereeClient(t, [[Say('Noted.')]])
  client.send({ type: 'act', command: { type: 'set_field', who: 'c1', field: 'description', value: 'Tall.' } })
  const free = (await client.receive()) as Message
  client.send({ type: 'act', command: { type: 'set_field', who: 'c1', field: 'ac_modifier', value: 1 } })
  const correction = (await client.receive()) as Message
  client.send({ type: 'dance' })
  const after = await client.receive()

  assert.deepEqual(events(free), ['field_edited'])
  assert.deepEqual((correction.events as { outcome_label: string }[]).map((e) => e.outcome_label), ['Player edit'])
  assert.equal(after.type, 'error')
  assert.deepEqual(referee.turnsSeen, [])
})

test('the snapshot holds the procedure menu of the player', async (t) => {
  const { hello } = await refereeClient(t, [])

  const names = (hello.procedures as { name: string }[]).map((p) => p.name)
  assert.ok(names.includes('ose.ability_check') && !names.includes('ose.initiative'))
})

test('a check the player starts shows its card and starts no referee turn', async (t) => {
  const { client, referee } = await refereeClient(t, [[Say('Unused.')]], [9])
  client.send({ type: 'act', command: { type: 'procedure', name: 'ose.ability_check', inputs: { member: 'c1', ability: 'STR', target: 12 } } })
  const card = (await client.receive()) as Message
  client.send({ type: 'dance' })
  const after = await client.receive()

  assert.equal(card.type, 'events')
  assert.deepEqual(events(card), ['mechanics'])
  assert.equal(after.type, 'error')
  assert.deepEqual(referee.turnsSeen, [])
})

// test_harness_server_digest.py

const NOTE = 'Sessions/Session 001 - The Gate.md'

const QUIET_LINES = ['- The party moves from Long Hall to Gatehouse. Day 1, turn 3.', '- The party moves from Gatehouse to Long Hall. Day 1, turn 4.']

/** Wake the Referee with a move into the hall, then make two quiet moves. */
async function playTwoQuietMoves(client: Client): Promise<void> {
  client.send({ type: 'act', command: { type: 'move', to: 'hall' } })
  await receiveTurn(client)
  for (const area of ['gate', 'hall']) {
    client.send({ type: 'act', command: { type: 'move', to: area } })
    await client.receive()
  }
}

const digestLines = (digest: string | null) => digest!.split('\n').slice(1)

test('after two quiet direct actions the next turn gets one digest line for each before the input', async (t) => {
  const { client, referee } = await refereeClient(t, [])
  await playTwoQuietMoves(client)

  client.send({ type: 'say', text: 'I listen at the door.' })
  await receiveTurn(client)

  const [waking, asked] = referee.turnsSeen
  assert.equal(waking!.digest, null)
  assert.deepEqual(digestLines(asked!.digest), QUIET_LINES)
  assert.ok(asked!.prompt.indexOf(QUIET_LINES[0]!) < asked!.prompt.indexOf('I listen at the door.'))
  assert.ok(asked!.prompt.indexOf('<state>') < asked!.prompt.indexOf(QUIET_LINES[0]!))
})

test('a second turn with no new events gets no digest', async (t) => {
  const { client, referee } = await refereeClient(t, [])
  await playTwoQuietMoves(client)
  for (const text of ['Hello?', 'Anyone?']) {
    client.send({ type: 'say', text })
    await receiveTurn(client)
  }

  assert.equal(referee.turnsSeen.at(-1)!.digest, null)
  assert.ok(!referee.turnsSeen.at(-1)!.prompt.includes('<digest>'))
})

test('the events of the referees own tool calls are not in the next digest', async (t) => {
  const rest = Call('mcp__engine__edit', { who: 'c1', change: 'add_item', value: 'rope', reason: 'found it' })
  const { client, referee } = await refereeClient(t, [[rest, Say('Rope.')], [Say('Quiet.')]])
  for (const text of ['I search.', 'I wait.']) {
    client.send({ type: 'say', text })
    await receiveTurn(client)
  }

  assert.equal(referee.turnsSeen.at(-1)!.digest, null)
})

test('the waking actions own events are in its input and not in its digest', async (t) => {
  const { client, referee } = await refereeClient(t, [])
  await playTwoQuietMoves(client)

  client.send({ type: 'act', command: { type: 'move', to: 'crypt' } })
  await receiveTurn(client)

  const woken = referee.turnsSeen.at(-1)!
  assert.deepEqual(digestLines(woken.digest), QUIET_LINES)
  assert.ok(woken.playerInput.includes('Crypt') && !woken.digest!.includes('Crypt'))
})

test('the context drawer gets the digest as its own part before the player input', async (t) => {
  const { client } = await refereeClient(t, [])
  await playTwoQuietMoves(client)

  client.send({ type: 'say', text: 'I listen.' })
  const context = (await receiveUntil(client, (m) => m.type === 'context')).at(-1)!
  await receiveTurn(client)

  const parts = context.parts as { label: string; text: string }[]
  const labels = parts.map((p) => p.label)
  assert.equal(labels.indexOf('Digest'), labels.indexOf('Player input') - 1)
  assert.ok(parts[labels.indexOf('Digest')]!.text.includes(QUIET_LINES[1]!))
})

test('events unseen at end session reach the first turn of the next session', async (t) => {
  const writeNote = Call('Write', { file_path: NOTE, content: '---\ntype: session\nsession: 1\n---\nThe gate.' })
  const { client, referee } = await refereeClient(t, [[Say('A hall.')], [writeNote, Say('Written.')]])
  await playTwoQuietMoves(client)
  client.send({ type: 'end_session' })
  await receiveUntil(client, (m) => m.type === 'session')
  // The End session turn ends after the session message.
  await receiveTurn(client)
  client.send({ type: 'say', text: 'We set out again.' })
  await receiveTurn(client)

  const [, writeUp, first] = referee.turnsSeen
  assert.equal(writeUp!.digest, null)
  assert.deepEqual(digestLines(first!.digest), QUIET_LINES)
})

test('events unseen before a restart reach the first turn after it', async (t) => {
  const engine = oseEngine(t)
  const first = await refereeClient(t, [], [], engine)
  await playTwoQuietMoves(first.client)

  const { client, referee } = await refereeClient(t, [], [], openTestCampaign(engine.paths.root, oseRegistry()))
  client.send({ type: 'say', text: 'Back again.' })
  await receiveTurn(client)

  assert.deepEqual(digestLines(referee.turnsSeen[0]!.digest), QUIET_LINES)
})

test('a failed turn leaves its digest for the next turn', async (t) => {
  const { client, referee } = await refereeClient(t, [[Say('A hall.')], [Fail('lost the CLI')], [Say('Quiet.')]])
  await playTwoQuietMoves(client)
  for (const text of ['I listen.', 'I listen again.']) {
    client.send({ type: 'say', text })
    await receiveTurn(client)
  }

  const [failed, retried] = referee.turnsSeen.slice(1)
  assert.deepEqual(digestLines(failed!.digest), QUIET_LINES)
  assert.deepEqual(digestLines(retried!.digest), QUIET_LINES)
})

// test_harness_server_proposals.py

test('the snapshot carries the campaign settings', async (t) => {
  const client = await (await serveApp(t, oseEngine(t))).connect()
  const hello = (await client.receive()) as Extract<ServerMessage, { type: 'snapshot' }>

  const levels = Object.fromEntries(hello.settings.confirm.map((row) => [row.procedure, row.level]))
  assert.equal(levels['ose.ability_check'], 'confirm')
  assert.equal(levels['ose.search'], 'auto')
})

const FORCE_DOOR = { procedure: 'ose.ability_check', inputs: { member: 'c1', ability: 'STR', target: 12 }, reason: 'Brannoc forces the stuck door.' }

test('a referee proposal reaches the player and the answer is narrated', async (t) => {
  const { client, referee } = await refereeClient(t, [[Say('You set your shoulder.'), Call('mcp__engine__propose', FORCE_DOOR)], [Say('It gives.')]], [4])

  client.send({ type: 'say', text: 'I force the door.' })
  const proposed = (await receiveUntilDone(client)).find((m) => m.type === 'events')!
  const pending = one((proposed.state as { proposals: { pending: { id: string }[] } }).proposals.pending)
  client.send({ type: 'answer', id: pending.id, answer: 'confirm' })
  const answered = (await receiveUntilDone(client)).filter((m) => m.type !== 'context')

  assert.deepEqual(events(proposed), ['proposal'])
  assert.equal(answered[0]!.type, 'events')
  assert.deepEqual(events(answered[0]!), ['proposal_answered', 'mechanics'])
  assert.equal((answered[0]!.events as unknown as { target: { source: string } }[])[1]!.target.source, 'proposal input, set by the Referee')
  assert.deepEqual((answered[0]!.state as { proposals: { pending: unknown[] } }).proposals.pending, [])
  assert.ok(referee.turnsSeen[1]!.playerInput.includes('Success'))
})

test('an answer to no pending proposal returns an error', async (t) => {
  const client = await (await serveApp(t, oseEngine(t))).connect()
  await client.receive()

  client.send({ type: 'answer', id: 'p9', answer: 'confirm' })
  const error = (await client.receive()) as Message

  assert.equal(error.type, 'error')
  assert.ok((error.message).includes('p9'))
})

test('a setting change reaches every connection and persists', async (t) => {
  const engine = oseEngine(t)
  const served = await serveApp(t, engine)
  const changer = await served.connect()
  const watcher = await served.connect()
  await changer.receive()
  await watcher.receive()

  changer.send({ type: 'set_setting', section: 'confirm', key: 'ose.search', value: 'confirm' })
  const mine = (await changer.receive()) as Extract<ServerMessage, { type: 'settings' }>
  const theirs = await watcher.receive()

  assert.deepEqual(mine, theirs)
  assert.equal(mine.type, 'settings')
  assert.equal(Object.fromEntries(mine.settings.confirm.map((r) => [r.procedure, r.level]))['ose.search'], 'confirm')
  assert.equal(reopen(engine.paths.root).confirmLevel('ose.search'), 'confirm')
})

test('a bad setting returns an error', async (t) => {
  const client = await (await serveApp(t, oseEngine(t))).connect()
  await client.receive()

  client.send({ type: 'set_setting', section: 'confirm', key: 'ose.search', value: 'never' })
  const error = await client.receive()

  assert.equal(error.type, 'error')
})

// test_harness_server_sessions.py

test('a bad referee setting returns an error and changes nothing', async (t) => {
  const { client, referee } = await refereeClient(t, [])

  client.send({ type: 'set_setting', section: 'referee', key: 'model', value: 'gpt' })
  const error = await client.receive()

  assert.equal(error.type, 'error')
  assert.equal(referee.model, 'sonnet')
})

// test_harness_server_secrets.py

const SECRETS = ['undercroft', 'Drowned', 'Weeping', 'Bone Vault']

const CRYPT_MAP = {
  source: 'referee',
  map: 'undercroft',
  name: 'The Drowned Undercroft',
  reason: 'Below the crypt.',
  size: [40, 20],
  areas: [
    { id: 'stair', name: 'Weeping Stair', shape: [{ rect: [0, 0, 20, 20] }] },
    { id: 'vault', name: 'Bone Vault', shape: [{ rect: [20, 0, 20, 20] }] },
  ],
  connections: [{ id: 'slab', a: 'stair', b: 'vault', door: { state: 'closed', secret: 'hidden' } }],
}

const leaked = (value: unknown) => SECRETS.filter((secret) => JSON.stringify(value).includes(secret))

test('the referee stream names no part of a hidden map made in a turn', async (t) => {
  const { client } = await refereeClient(t, [[Call('mcp__engine__make_map', CRYPT_MAP), Say('Silence.')]])

  client.send({ type: 'say', text: 'Go on.' })
  const messages = await receiveTurn(client)

  const stream = messages.filter((m) => m.type === 'referee' || m.type === 'events')
  assert.deepEqual(leaked(stream), [])
  const starts = refereeEvents(stream).filter((e) => e.type === 'tool_start')
  assert.equal(starts.length, 1)
  assert.ok(!('input' in starts[0]!))
})

test('the context drawer gets the player view of the state and the digest and no tool output', async (t) => {
  const engine = oseEngine(t)
  engine.act({ type: 'make_map', ...CRYPT_MAP }, 'referee')
  engine.act({ type: 'move', to: 'hall' })
  const { client } = await refereeClient(t, [[Call('mcp__engine__state', {}), Say('Silence.')]], [], engine)

  client.send({ type: 'say', text: 'Go on.' })
  const messages = await receiveTurn(client)

  const context = one(messages.filter((m) => m.type === 'context'))
  assert.deepEqual(leaked(context), [])
  const parts = Object.fromEntries((context.parts as { label: string; text: string; chars: number }[]).map((p) => [p.label, p]))
  assert.ok(parts.Digest!.text.includes('Long Hall'))
  assert.ok(parts['State snapshot']!.text.includes('Gatehouse'))
  assert.ok(parts['Checking the state']!.chars > parts['Checking the state']!.text.length)
})

test('a refused engine tool reaches the browser with a fixed line and the referee gets the error', async (t) => {
  const { size: _size, ...noSize } = CRYPT_MAP
  const { client, referee } = await refereeClient(t, [[Call('mcp__engine__make_map', noSize)]])

  client.send({ type: 'say', text: 'Go on.' })
  const messages = await receiveTurn(client)

  const result = one(refereeEvents(messages).filter((e) => e.type === 'tool_result'))
  assert.ok(result.ok === false && result.error === 'The engine refused this call.')
  assert.ok(!('output' in result))
  assert.deepEqual(leaked(messages), [])
  assert.ok(referee.turnContext().at(-1)!.text.includes('undercroft'))
})

test('a denied file tool keeps the reason of the guard for the browser', async (t) => {
  const { client } = await refereeClient(t, [[Call('Read', { file_path: '/etc/hostname' }), Call('Bash', {})]])

  client.send({ type: 'say', text: 'Go on.' })
  const results = refereeEvents(await receiveTurn(client)).filter((e) => e.type === 'tool_result')

  assert.deepEqual(results.map((e) => e.error), [
    'The Referee can reach only the campaign vault and the referee folder.',
    'The Referee has no Bash tool.',
  ])
})

test('a tool start reaches the browser with no input', async (t) => {
  const { client } = await refereeClient(t, [[Call('mcp__engine__move', { to: 'hall' })]])

  client.send({ type: 'say', text: 'Go on.' })
  const start = one(refereeEvents(await receiveTurn(client)).filter((e) => e.type === 'tool_start'))

  assert.deepEqual(Object.keys(start), ['type', 'id', 'tool', 'label'])
})

// test_harness_referee_judgment.py

test('a judgment answer reaches the engine and is narrated and an owner change is broadcast', async (t) => {
  const args = { category: 'ose.rules', question: 'Does the rope hold the whole party?', suggestion: 'yes', reason: 'The rope is new and the party is small.' }
  const { client, engine, hello } = await refereeClient(t, [[Call('mcp__engine__judgment_call', args)], [Say('The rope holds.')]])
  assert.equal((hello.settings as { judgment: { owner: string }[] }).judgment[0]!.owner, 'ask')

  client.send({ type: 'say', text: 'We climb.' })
  await receiveUntilDone(client)
  const card = engine.state().judgments!.pending[0] as { id: string }
  client.send({ type: 'answer_judgment', id: card.id, answer: 'yes' })
  const messages = await receiveUntilDone(client)

  assert.ok(messages.some((m) => m.type === 'events' && (m.events as { type: string }[])[0]!.type === 'judgment_answered'))

  client.send({ type: 'set_setting', section: 'judgment', key: 'ose.rules', value: 'referee' })
  const [changed] = (await receiveUntil(client, (m) => m.type !== 'context')).slice(-1)
  assert.equal((changed!.settings as { judgment: { owner: string }[] }).judgment[0]!.owner, 'referee')
})

// Bad input: each message of this ticket with a missing field, a wrong type, null and a __proto__ key.

test('bad say, ask, answer and answer_judgment messages get the python replies and the server goes on', async (t) => {
  const { client } = await refereeClient(t, [])
  const replies: [unknown, string][] = []
  const cases: Record<string, unknown>[] = [
    { type: 'answer' },
    { type: 'answer', id: null, answer: null },
    { type: 'answer', id: ['p1'], answer: 'confirm' },
    { type: 'answer', id: '__proto__', answer: 'confirm' },
    { type: 'answer_judgment', id: 5, answer: {} },
    { type: 'answer_judgment', id: 'j1' },
  ]
  for (const message of cases) {
    client.send(message)
    const reply = (await client.receive()) as Message
    replies.push([message, reply.type === 'error' ? (reply.message) : reply.type])
  }

  assert.deepEqual(replies.map(([, reply]) => reply), [
    "no pending proposal 'None'",
    "no pending proposal 'None'",
    "no pending proposal '['p1']'",
    "no pending proposal '__proto__'",
    "no pending judgment call '5'",
    "no pending judgment call 'j1'",
  ])
  client.send({ type: 'say', text: null })
  const said = await receiveTurn(client)
  assert.deepEqual(said[0], { type: 'player', text: '' })
})

test('bad set_setting messages get the python replies and the server goes on', async (t) => {
  const client = await (await serveApp(t, oseEngine(t))).connect()
  await client.receive()
  const cases: Record<string, unknown>[] = [
    { type: 'set_setting' },
    { type: 'set_setting', section: null, key: null, value: null },
    { type: 'set_setting', section: ['confirm'], key: 'ose.search', value: 'auto' },
    { type: 'set_setting', section: 'confirm', value: 'auto' },
    { type: 'set_setting', section: 'confirm', key: 5, value: 'auto' },
    { type: 'set_setting', section: 'confirm', key: 'ose.search' },
    { type: 'set_setting', section: 'confirm', key: 'ose.search', value: JSON.parse('{"__proto__": 1}') },
    { type: 'set_setting', section: '__proto__', key: '__proto__', value: 'auto' },
    { type: 'set_setting', section: 'referee', key: 'budget', value: true },
    { type: 'set_setting', section: 'referee', key: 'budget', value: '60000' },
    { type: 'set_setting', section: 'judgment', key: 'ose.rules', value: 'nobody' },
    { type: 'set_setting', section: 'ose', key: 'constructor', value: 'on' },
  ]
  const replies: unknown[] = []
  for (const message of cases) {
    client.send(message)
    replies.push(await client.receive())
  }

  assert.deepEqual(replies.map((r) => (r as Message).message), [
    "no campaign setting section 'None'",
    "no campaign setting section 'None'",
    "no campaign setting section '['confirm']'",
    "no procedure 'None'",
    "no procedure '5'",
    'confirm level must be one of auto, confirm, got None',
    "confirm level must be one of auto, confirm, got {'__proto__': 1}",
    "no campaign setting section '__proto__'",
    'budget must be a positive whole number of tokens, got True',
    "budget must be a positive whole number of tokens, got '60000'",
    "a judgment call owner must be one of ask (ask me), referee (Referee decides), got 'nobody'",
    "no campaign setting section 'ose'",
  ])
  client.send({ type: 'set_setting', section: 'referee', key: 'budget', value: 80000 })
  const changed = (await client.receive()) as Extract<ServerMessage, { type: 'settings' }>
  assert.deepEqual(changed.settings.referee, { model: 'sonnet', effort: 'low', budget: 80000 })
})
