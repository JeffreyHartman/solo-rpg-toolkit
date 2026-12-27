/**
 * Tests for the session messages of `createApp`, with `ScriptedReferee`: New session, End session, the `end_session`
 * tool, starts with and without a recap, and owed write-ups. Ported from `tests/test_harness_server_sessions.py`.
 *
 * The context, budget, model, effort and compact tests of the same Python file are here too.
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { ServerMessage } from '@solo-rpg/shared/protocol'
import type { Engine } from '../src/engine.ts'
import type { TurnInput, TurnKind } from '../src/referee/base.ts'
import type { ToolResultEvent } from '../src/referee/events.ts'
import { Call, Fail, Say, ScriptedReferee, type Step } from '../src/referee/scripted.ts'
import { HAND_MADE_MAP, makeCampaign, NO_WANDERING_PLUGINS, reopen, serveApp, tempFolder, type Client, one } from './fixtures.ts'

const NOTE = 'Sessions/Session 001 - The Gate.md'
const NOTE_2 = 'Sessions/Session 002 - The Well.md'
const CLOSE = { label: 'Close without write-up', message: 'close_without_writeup' }

type Message = ServerMessage & Record<string, unknown>
type RefereeMessage = { type: 'referee'; event: Record<string, unknown> & { type: string } }

/** `make_campaign` and `open_engine` of `harness_fixtures.py`: OSE with no wandering checks, and no dice. */
function campaignEngine(t: TestContext, mapData = HAND_MADE_MAP): Engine {
  return reopen(makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['ose'], mapData }), undefined, NO_WANDERING_PLUGINS)
}

function refereeClient(t: TestContext, ...turns: Step[][]) {
  return servedReferee(t, campaignEngine(t), turns)
}

async function servedReferee(t: TestContext, engine: Engine, turns: Step[][]) {
  const referee = new ScriptedReferee(engine, engine.paths, turns)
  const served = await serveApp(t, engine, null, referee)
  return { served, referee, engine }
}

async function connect(served: { connect: () => Promise<Client> }): Promise<Client> {
  const client = await served.connect()
  await client.receive()
  return client
}

async function receiveUntil(client: Client, kind: string): Promise<Message[]> {
  const messages: Message[] = []
  do messages.push((await client.receive()) as Message)
  while (messages.at(-1)!.type !== kind)
  return messages
}

/** The messages up to the end of the Referee turn. */
async function receiveTurn(client: Client): Promise<Message[]> {
  const messages: Message[] = []
  do messages.push((await client.receive()) as Message)
  while (!(messages.at(-1)!.type === 'turn' && messages.at(-1)!.running === false))
  return messages
}

const refereeEvents = (messages: Message[]) => messages.filter((m): m is Message & RefereeMessage => m.type === 'referee').map((m) => m.event)
const texts = (messages: Message[]) => refereeEvents(messages).map((e) => e.text)

function writeNote(path: string, session: number): Step {
  return Call('Write', { file_path: path, content: `---\ntype: session\nsession: ${session}\n---\n# Notes\n` })
}

const WRITE_NOTE = Call('Write', { file_path: NOTE, content: '---\ntype: session\nsession: 1\n---\n# The Gate\n' })

const END_SESSION = Call('mcp__engine__end_session')

async function moveIntoTheHall(client: Client): Promise<void> {
  client.send({ type: 'act', command: { type: 'move', to: 'hall' } })
  await receiveTurn(client)
}

test('a context reading follows each turn with what the referee got', async (t) => {
  const { served, referee } = await refereeClient(t, [Say('Dust.')])
  referee.contextTokens = 4200
  const client = await connect(served)
  client.send({ type: 'say', text: 'I look around.' })
  const context = (await receiveUntil(client, 'context')).at(-1)!

  assert.deepEqual([context.tokens, context.over], [4200, false])
  assert.equal(context.budget, 60000)
  assert.deepEqual((context.parts as { label: string }[]).map((p) => p.label), ['Session opening', 'State snapshot', 'Player input'])
})

test('a reading over the budget warns and play goes on', async (t) => {
  const { served, referee } = await refereeClient(t, [Say('One.')], [Say('Two.')])
  referee.contextTokens = 90000
  const client = await connect(served)
  client.send({ type: 'say', text: 'first' })
  const warned = (await receiveUntil(client, 'context')).at(-1)!
  client.send({ type: 'say', text: 'second' })
  const messages = await receiveUntil(client, 'context')

  assert.equal(warned.over, true)
  assert.ok(texts(messages).includes('Two.'))
  assert.equal(referee.turnsSeen.length, 2)
})

const OVER_BUDGET = {
  type: 'referee',
  event: { type: 'notice', text: "The Referee's context is over the budget.", offer: { label: 'Compact now', message: 'compact' } },
}

test('a turn that takes the context over the budget offers a compact once, and again after a compact', async (t) => {
  const { served, referee, engine } = await refereeClient(t)
  const client = await connect(served)
  const offersAfterTurnAt = async (tokens: number) => {
    referee.contextTokens = tokens
    client.send({ type: 'say', text: 'I wait.' })
    return (await receiveTurn(client)).filter((m) => m.type === 'referee' && m.event.type === 'notice')
  }

  assert.deepEqual(await offersAfterTurnAt(60_000), [])
  assert.deepEqual(await offersAfterTurnAt(61_200), [OVER_BUDGET])
  assert.deepEqual(await offersAfterTurnAt(64_000), [])
  assert.equal(referee.compacts, 0)
  referee.contextTokens = 18_400
  client.send({ type: 'compact' })
  await receiveUntil(client, 'context')
  await client.receive()
  assert.deepEqual(await offersAfterTurnAt(61_200), [OVER_BUDGET])
  assert.ok(!readFileSync(engine.paths.rawLog(1), 'utf8').includes('over the budget'))
})

test('a new connection gets the latest context reading', async (t) => {
  const { served, referee } = await refereeClient(t, [Say('Dust.')])
  referee.contextTokens = 4200
  const client = await served.connect()
  assert.equal(((await client.receive()) as Message).context, null)
  client.send({ type: 'say', text: 'I look around.' })
  await receiveUntil(client, 'context')
  const late = await served.connect()
  const hello = (await late.receive()) as Message

  assert.equal((hello.context as { tokens: number }).tokens, 4200)
})

test('model and effort changes reach the next turn in the same conversation', async (t) => {
  const { served, referee, engine } = await refereeClient(t, [Say('One.')], [Say('Two.')])
  const client = await connect(served)
  client.send({ type: 'say', text: 'first' })
  client.send({ type: 'set_setting', section: 'referee', key: 'model', value: 'opus' })
  client.send({ type: 'set_setting', section: 'referee', key: 'effort', value: 'high' })
  client.send({ type: 'say', text: 'second' })
  const messages = await receiveUntil(client, 'context')
  messages.push(...(await receiveUntil(client, 'context')))

  const [first, second] = referee.turnsSeen
  assert.deepEqual([first!.model, first!.effort], ['sonnet', 'low'])
  assert.deepEqual([second!.model, second!.effort], ['opus', 'high'])
  assert.equal(first!.conversation, second!.conversation)
  const settings = messages.filter((m) => m.type === 'settings').at(-1)!.settings as { referee: { model: string } }
  assert.equal(settings.referee.model, 'opus')
  assert.equal(engine.settings().referee.effort, 'high')
})

test('compact runs a manual compact and sends the new reading', async (t) => {
  const { served, referee } = await refereeClient(t)
  referee.contextTokens = 1100
  const client = await connect(served)
  client.send({ type: 'compact' })
  const context = (await receiveUntil(client, 'context')).at(-1)!

  assert.equal(referee.compacts, 1)
  assert.equal(context.tokens, 1100)
})

test('a budget change sends the reading against the new budget', async (t) => {
  const { served, referee } = await refereeClient(t, [Say('Dust.')])
  referee.contextTokens = 4200
  const client = await connect(served)
  client.send({ type: 'say', text: 'I look around.' })
  await receiveUntil(client, 'context')
  client.send({ type: 'set_setting', section: 'referee', key: 'budget', value: 4000 })
  const context = (await receiveUntil(client, 'context')).at(-1)!

  assert.deepEqual([context.tokens, context.budget, context.over], [4200, 4000, true])
})

test('a compact keeps the parts of the last turn in the new reading', async (t) => {
  const { served, referee } = await refereeClient(t, [Say('Dust.')])
  referee.contextTokens = 4200
  const client = await connect(served)
  client.send({ type: 'say', text: 'I look around.' })
  const before = (await receiveUntil(client, 'context')).at(-1)!
  referee.contextTokens = 900
  client.send({ type: 'compact' })
  const after = (await receiveUntil(client, 'context')).at(-1)!

  assert.equal(after.tokens, 900)
  assert.deepEqual(after.parts, before.parts)
})

test('a budget change before any reading sends no reading', async (t) => {
  const { served } = await refereeClient(t)
  const client = await connect(served)
  client.send({ type: 'set_setting', section: 'referee', key: 'budget', value: 4000 })
  await receiveUntil(client, 'settings')
  client.send({ type: 'list_campaigns' })

  assert.equal(((await client.receive()) as Message).type, 'library')
})

/** A `ScriptedReferee` whose `compact`, `setModel` and `setEffort` throw `failure`. */
class FailingReferee extends ScriptedReferee {
  failure = new Error('the CLI is gone')
  override compact(): Promise<void> {
    return Promise.reject(this.failure)
  }
  override setModel(): Promise<void> {
    return Promise.reject(this.failure)
  }
  override setEffort(): Promise<void> {
    return Promise.reject(this.failure)
  }
}

test('a failed compact sends its error to the sender', async (t) => {
  const engine = campaignEngine(t)
  const served = await serveApp(t, engine, null, new FailingReferee(engine, engine.paths))
  const client = await connect(served)
  client.send({ type: 'compact' })

  assert.deepEqual(await client.receive(), { type: 'error', message: 'Compact failed: the CLI is gone' })
})

test('a model or effort the referee cannot take sends an error to every connection and the setting stays saved', async (t) => {
  const engine = campaignEngine(t)
  const served = await serveApp(t, engine, null, new FailingReferee(engine, engine.paths))
  const client = await connect(served)
  const other = await connect(served)
  client.send({ type: 'set_setting', section: 'referee', key: 'effort', value: 'high' })

  assert.equal(((await other.receive()) as Message).type, 'settings')
  assert.deepEqual(await other.receive(), { type: 'error', message: 'The Referee could not change effort: the CLI is gone' })
  assert.equal(engine.settings().referee.effort, 'high')
})

test('new session starts the next session and a new conversation', async (t) => {
  const { served, referee, engine } = await refereeClient(t, [Say('You stand at the gate.')], [Say('Session two.')])
  const client = await connect(served)
  await moveIntoTheHall(client)
  client.send({ type: 'new_session' })
  const messages = await receiveUntil(client, 'session')
  client.send({ type: 'say', text: 'Where am I?' })
  await receiveUntil(client, 'context')

  assert.deepEqual([messages.at(-1)!.session, messages.at(-1)!.note], [2, null])
  assert.deepEqual((messages[0]!.events as { type: string }[]).map((e) => e.type), ['session_ended'])
  assert.equal(engine.state().session, 2)
  const opening = referee.turnsSeen.at(-1)!
  assert.equal(opening.conversation, referee.turnsSeen[0]!.conversation + 1)
  assert.ok(opening.prompt.includes('Session 2 starts') && opening.prompt.includes('"area": "hall"'))
})

test('end session has the referee write the clean note then starts the next session', async (t) => {
  const { served, referee, engine } = await refereeClient(t, [Say('The hall.')], [Say('Writing it up.'), WRITE_NOTE])
  const paths = engine.paths
  const client = await connect(served)
  await moveIntoTheHall(client)
  client.send({ type: 'end_session' })
  const messages = await receiveUntil(client, 'session')

  const request = referee.turnsSeen.at(-1)!.playerInput
  assert.ok(request.includes('Sessions/Raw/Session 001.md') && request.includes('Sessions/Session 001 - '))
  assert.ok(request.includes('NPCs/') && request.includes('Locations/'))
  assert.ok(existsSync(join(paths.vault, NOTE)))
  assert.deepEqual([messages.at(-1)!.session, messages.at(-1)!.note], [2, NOTE])
  assert.equal(engine.state().session, 2)
})

/** A campaign whose Long Hall has an unfound secret door, the north stair, with the party in the hall. */
function secretDoorEngine(t: TestContext): Engine {
  const [arch, stair] = HAND_MADE_MAP.connections
  const engine = campaignEngine(t, { ...HAND_MADE_MAP, connections: [arch!, { ...stair!, door: { state: 'closed', secret: 'hidden' } }] })
  engine.act({ type: 'move', to: 'hall' })
  return engine
}

/** The state part of a turn prompt. */
const promptState = (turn: TurnInput): unknown => JSON.parse(/<state>\n(.*)\n<\/state>/.exec(turn.prompt)![1]!)

test('the write up runs in a new conversation with the player view of the state', async (t) => {
  const engine = secretDoorEngine(t)
  const { served, referee } = await servedReferee(t, engine, [[Say('Dust.')], [WRITE_NOTE]])
  const client = await connect(served)
  client.send({ type: 'say', text: 'I look around.' })
  await receiveTurn(client)
  const shown = engine.playerState()
  client.send({ type: 'end_session' })
  await receiveUntil(client, 'session')

  const [played, writeUp] = referee.turnsSeen
  assert.ok(played!.prompt.includes('north stair'))
  assert.notEqual(writeUp!.conversation, played!.conversation)
  assert.ok(writeUp!.prompt.includes('<session>'))
  assert.deepEqual(promptState(writeUp!), shown)
  assert.ok(!writeUp!.prompt.includes('north stair'))
})

test('the recap gets the player view of the state and the next turn the full state', async (t) => {
  const engine = secretDoorEngine(t)
  engine.newSession()
  const { served, referee } = await servedReferee(t, engine, [])
  const client = await connect(served)
  client.send({ type: 'start_session' })
  await receiveTurn(client)
  const [shown, full] = [engine.playerState(), engine.state()]
  client.send({ type: 'say', text: 'I look around.' })
  await receiveTurn(client)

  const [recap, first] = referee.turnsSeen
  assert.deepEqual(promptState(recap!), shown)
  assert.deepEqual(promptState(first!), full)
})

test('the end session request names where the party stands and the length of the raw log', async (t) => {
  const { served, referee, engine } = await refereeClient(t, [Say('The hall.')], [WRITE_NOTE])
  const client = await connect(served)
  await moveIntoTheHall(client)
  const lines = readFileSync(engine.paths.rawLog(1), 'utf8').trimEnd().split('\n').length
  client.send({ type: 'end_session' })
  await receiveUntil(client, 'session')

  const request = referee.turnsSeen.at(-1)!.playerInput
  assert.ok(request.includes('Long Hall') && request.includes('Hand-made keep'), request)
  assert.ok(request.includes(`${lines} lines`), request)
})

test('the recap request names where the party stands', async (t) => {
  const { served, referee } = await closedSession1(t, [])
  const client = await connect(served)
  client.send({ type: 'start_session' })
  await receiveTurn(client)

  const request = referee.turnsSeen[0]!.playerInput
  assert.ok(request.includes('Long Hall') && request.includes('Hand-made keep'), request)
})

test('a write up that only calls end session runs once more', async (t) => {
  const { served, referee, engine } = await refereeClient(t, [Say('The hall.')], [END_SESSION, Say('Goodbye.')], [WRITE_NOTE])
  const client = await connect(served)
  await moveIntoTheHall(client)
  client.send({ type: 'end_session' })
  const messages = await receiveTurn(client)

  const [, first, second] = referee.turnsSeen
  assert.ok(second!.playerInput.startsWith(first!.playerInput) && second!.playerInput.includes('no session note'))
  assert.equal(referee.turnsSeen.length, 3)
  assert.ok(!messages.some((m) => m.type === 'error'))
  assert.equal(messages.find((m) => m.type === 'session')!.note, NOTE)
  assert.equal(engine.state().session, 2)
})

test('two write ups without a note keep the session open, and play goes on in its conversation', async (t) => {
  const { served, referee, engine } = await refereeClient(t, [Say('The hall.')], [Say('I forgot.')], [Say('Again.')], [Say('Dust.')])
  const client = await connect(served)
  await moveIntoTheHall(client)
  client.send({ type: 'end_session' })
  const error = (await receiveTurn(client)).find((m) => m.type === 'error')!
  client.send({ type: 'say', text: 'I look around.' })
  await receiveTurn(client)

  assert.ok((error.message).includes('did not write the session note'))
  assert.deepEqual(error.offer, CLOSE)
  assert.equal(engine.state().session, 1)
  const conversations = referee.turnsSeen.map((turn) => turn.conversation)
  assert.equal(new Set(conversations.slice(0, 3)).size, 3)
  assert.equal(conversations[3], conversations[0])
  assert.ok(!referee.turnsSeen[3]!.prompt.includes('<session>'))
})

test('end session before any play returns an error', async (t) => {
  const { served, referee } = await refereeClient(t)
  const client = await connect(served)
  client.send({ type: 'end_session' })
  const error = (await receiveUntil(client, 'error')).at(-1)!

  assert.ok((error.message as string).includes('no play'))
  assert.deepEqual(referee.turnsSeen, [])
})

test('session controls with no referee return an error', async (t) => {
  const client = await connect(await serveApp(t, campaignEngine(t)))
  client.send({ type: 'compact' })
  const error = await client.receive()

  assert.equal(error.type, 'error')
})

test('the raw log holds the player text and the narration so a chat only session can end', async (t) => {
  const { served, engine } = await refereeClient(
    t,
    [Say('Checking.'), Call('mcp__engine__state'), Say('Dust '), Say('swirls.\n\nA crow calls.')],
    [Say('Writing it up.'), WRITE_NOTE, Say('Wrote the note.')],
  )
  const rawLog = engine.paths.rawLog(1)
  const client = await connect(served)
  client.send({ type: 'say', text: 'I look around.' })
  await receiveUntil(client, 'context')
  const logged = readFileSync(rawLog, 'utf8')
  client.send({ type: 'end_session' })
  const messages = await receiveUntil(client, 'session')

  assert.ok(logged.includes('- Player: I look around.\n'))
  assert.ok(logged.includes('- Referee: Dust swirls.\n\n  A crow calls.\n'))
  assert.ok(!logged.includes('Checking.'))
  assert.ok(!readFileSync(rawLog, 'utf8').includes('Wrote the note.'))
  assert.deepEqual([messages.at(-1)!.session, messages.at(-1)!.note], [2, NOTE])
})

test('the referee end session tool runs the end session flow', async (t) => {
  const { served, referee, engine } = await refereeClient(
    t,
    [END_SESSION, Say('We stop here.')],
    [WRITE_NOTE, END_SESSION, Say('Wrote it.')],
  )
  const client = await connect(served)
  client.send({ type: 'say', text: "Let's stop for tonight." })
  const messages = await receiveUntil(client, 'session')

  const first = refereeEvents(messages).filter((e) => e.type === 'tool_result')[0]!
  assert.equal(first.ok, true)
  assert.ok(referee.turnsSeen[1]!.playerInput.includes('Sessions/Raw/Session 001.md'))
  assert.equal(referee.turnsSeen.length, 2)
  assert.deepEqual([messages.at(-1)!.session, messages.at(-1)!.note], [2, NOTE])
  assert.equal(engine.state().session, 2)
})

/** The tool results of one turn of `kind` that takes `steps`. */
async function toolResults(engine: Engine, kind: TurnKind, ...steps: Step[]): Promise<ToolResultEvent[]> {
  const referee = new ScriptedReferee(engine, engine.paths, [steps])
  const results: ToolResultEvent[] = []
  for await (const event of referee.turn('Done.', null, kind)) if (event.type === 'tool_result') results.push(event)
  return results
}

test('the end session tool refuses a session with no play', async (t) => {
  const engine = campaignEngine(t)
  const refused = one(await toolResults(engine, 'play', END_SESSION))

  assert.ok(refused.ok === false && refused.error!.includes('no play'))
  assert.equal(engine.state().session, 1)
})

test('in a write up the end session tool says to write the note, also when the session that starts has no play', async (t) => {
  const answered = one(await toolResults(campaignEngine(t), 'write-up', END_SESSION))

  assert.deepEqual(answered.output, { status: 'The session is already ending. Write the session note now.' })
})

for (const kind of ['recap', 'write-up'] as const) {
  test(`a ${kind} reaches no secret through its tools`, async (t) => {
    const engine = secretDoorEngine(t)
    const secret = join(engine.paths.referee, 'Area 4 secret.md')
    writeFileSync(secret, 'A door hides behind the tapestry.')
    const take = Call('mcp__engine__edit', { who: 'c1', change: 'add_item', value: 'rope', reason: 'It hangs on a hook.' })
    const [unchanged, , state, read, searched] = await toolResults(
      engine, kind, Call('mcp__engine__state'), take, Call('mcp__engine__state'), Call('Read', { file_path: secret }), Call('Grep', { pattern: 'door', path: engine.paths.referee }),
    )

    assert.equal((unchanged!.output as { state: unknown }).state, 'Unchanged: the <state> block of this turn still holds.')
    assert.deepEqual((state!.output as { state: unknown }).state, engine.playerState())
    assert.deepEqual([read!.denied, searched!.denied], [true, true])
  })
}

test('start session ends a conversation left over from a closed session', async (t) => {
  const { served, referee } = await refereeClient(t, [Say('A recap.')], [Say('You stand at the gate.')])
  for await (const _event of referee.turn('Tell the story so far.'));
  const client = await connect(served)
  client.send({ type: 'start_session' })
  await receiveUntil(client, 'history')
  client.send({ type: 'say', text: 'I knock.' })
  await receiveUntil(client, 'context')

  const [leftover, first] = referee.turnsSeen
  assert.equal(first!.conversation, leftover!.conversation + 1)
  assert.ok(first!.prompt.includes('<session>'))
})

const QUIET_MOVES = [
  '- The party moves from Long Hall to Gatehouse. Day 1, turn 3.',
  '- The party moves from Gatehouse to Long Hall. Day 1, turn 4.',
]

/** A campaign whose session 1 ended with two quiet moves the Referee did not see, and a Referee for session 2. */
async function closedSession1(t: TestContext, turns: Step[][], note = false) {
  const client = await refereeClient(t, ...turns)
  const { engine } = client
  engine.act({ type: 'move', to: 'hall' })
  engine.moveCursor()
  engine.act({ type: 'move', to: 'gate' })
  engine.act({ type: 'move', to: 'hall' })
  if (note) writeFileSync(join(engine.paths.vault, NOTE), '---\ntype: session\nsession: 1\n---\n# The Gate\n')
  engine.newSession()
  return client
}

test('start a new session shows the session card then a recap with the current model', async (t) => {
  const { served, referee } = await closedSession1(t, [[Say('Last time, you reached the hall.')]])
  const client = await connect(served)
  client.send({ type: 'set_setting', section: 'referee', key: 'model', value: 'opus' })
  await receiveUntil(client, 'settings')
  client.send({ type: 'start_session' })
  const history = (await receiveUntil(client, 'history')).at(-1)!
  const messages = await receiveTurn(client)

  const entries = history.entries as { events: Record<string, unknown>[] }[]
  const card = entries.at(-1)!.events[0]!
  assert.deepEqual([card.type, card.session, card.area], ['session_started', 2, 'Long Hall'])
  assert.deepEqual(refereeEvents(messages).filter((e) => e.type === 'text').map((e) => e.text), ['Last time, you reached the hall.'])
  assert.equal(referee.turnsSeen.length, 1)
  assert.equal(referee.turnsSeen[0]!.model, 'opus')
  assert.ok(referee.turnsSeen[0]!.playerInput.includes('3 to 6 sentences'))
})

test('the recap reads the previous session note', async (t) => {
  const { served, referee } = await closedSession1(t, [], true)
  const client = await connect(served)
  client.send({ type: 'start_session' })
  await receiveTurn(client)

  assert.ok(referee.turnsSeen[0]!.playerInput.includes(NOTE))
  assert.ok(!referee.turnsSeen[0]!.playerInput.includes('Sessions/Raw/'))
})

test('the recap reads the raw log when the previous session has no note', async (t) => {
  const { served, referee } = await closedSession1(t, [])
  const client = await connect(served)
  client.send({ type: 'start_session' })
  await receiveTurn(client)

  assert.ok(referee.turnsSeen[0]!.playerInput.includes('Sessions/Raw/Session 001.md'))
})

test('after a recap and no play the session stays closed', async (t) => {
  const { served, engine } = await closedSession1(t, [[Say('Last time, you reached the hall.')]])
  const client = await connect(served)
  client.send({ type: 'start_session' })
  await receiveTurn(client)
  const late = await served.connect()
  const screen = (await late.receive() as Message).campaign as { offers: { label: string }[] }

  assert.ok(!existsSync(engine.paths.rawLog(2)))
  assert.ok(!readFileSync(engine.paths.chatHistory, 'utf8').includes('Last time'))
  assert.deepEqual(screen.offers.map((o) => o.label), ['Start a new session', 'Start without recap'])
})

test('unseen events from the previous session reach the referee after the recap', async (t) => {
  const { served, referee } = await closedSession1(t, [[Say('Last time...')], [Say('You listen.')]])
  const client = await connect(served)
  client.send({ type: 'start_session' })
  await receiveTurn(client)
  client.send({ type: 'say', text: 'I listen at the door.' })
  await receiveTurn(client)

  const [recap, first] = referee.turnsSeen
  assert.equal(recap!.digest, null)
  assert.equal(first!.conversation, recap!.conversation)
  assert.deepEqual(first!.digest!.split('\n').slice(1), QUIET_MOVES)
})

test('start without recap shows the session card and starts no referee turn', async (t) => {
  const { served, referee } = await closedSession1(t, [])
  const client = await connect(served)
  client.send({ type: 'start_without_recap' })
  const history = (await receiveUntil(client, 'history')).at(-1)!
  client.send({ type: 'say', text: 'I listen at the door.' })
  await receiveTurn(client)

  const entries = history.entries as { events: { type: string }[] }[]
  assert.equal(entries.at(-1)!.events[0]!.type, 'session_started')
  assert.equal(referee.turnsSeen.length, 1)
  const first = one(referee.turnsSeen)
  assert.equal(first.playerInput, 'I listen at the door.')
  assert.ok(first.prompt.includes('<session>'))
  assert.deepEqual(first.digest!.split('\n').slice(1), QUIET_MOVES)
})

const FAILED_WRITE_UPS: [string, Step[]][] = [['write_up0', [Fail('You have hit your plan limit.')]], ['write_up1', [Say('I forgot.')]]]

for (const [id, writeUp] of FAILED_WRITE_UPS) {
  test(`a failed write up shows the error with close without write up [${id}]`, async (t) => {
    const { served, engine } = await refereeClient(t, [Say('The hall.')], writeUp)
    const client = await connect(served)
    await moveIntoTheHall(client)
    client.send({ type: 'end_session' })
    const error = (await receiveUntil(client, 'error')).at(-1)!

    assert.deepEqual(error.offer, CLOSE)
    assert.equal(engine.state().session, 1)
  })
}

test('close without write up closes the session and records the owed write up', async (t) => {
  const { served, engine } = await refereeClient(t, [Say('The hall.')], [Fail('You have hit your plan limit.')])
  const client = await connect(served)
  await moveIntoTheHall(client)
  client.send({ type: 'end_session' })
  await receiveUntil(client, 'error')
  client.send({ type: 'close_without_writeup' })
  const messages = await receiveUntil(client, 'session')

  const session = messages.at(-1)!
  assert.deepEqual([session.session, session.note], [2, null])
  const campaign = session.campaign as { offers: { message: string }[] }
  assert.deepEqual(campaign.offers.map((o) => o.message), ['start_session', 'start_without_recap'])
  const ended = messages.filter((m) => m.type === 'events')
  assert.equal(ended.length, 1)
  assert.deepEqual((ended[0]!.events as { type: string }[]).map((e) => e.type), ['session_ended'])
  assert.equal(engine.state().session, 2)
  assert.deepEqual(engine.owedWriteups(), [1])
})

test('close without write up with no play returns an error', async (t) => {
  const { served, engine } = await refereeClient(t)
  const client = await connect(served)
  client.send({ type: 'close_without_writeup' })
  const error = (await receiveUntil(client, 'error')).at(-1)!

  assert.ok((error.message as string).includes('no play'))
  assert.deepEqual(engine.owedWriteups(), [])
})

/** A campaign whose first `sessions` sessions closed without a write-up, and a Referee for the next start. */
async function owing(t: TestContext, turns: Step[][], sessions = 1) {
  const client = await refereeClient(t, ...turns)
  const { engine } = client
  for (let n = 0; n < sessions; n++) {
    engine.act({ type: 'move', to: engine.state().session % 2 ? 'hall' : 'gate' })
    engine.closeWithoutWriteup()
  }
  return client
}

test('the next start runs the owed write up before the session card and the recap', async (t) => {
  const { served, referee, engine } = await owing(t, [[Say('Writing session 1.'), writeNote(NOTE, 1)], [Say('Last time, you reached the hall.')]])
  const client = await connect(served)
  client.send({ type: 'start_session' })
  const before = await receiveUntil(client, 'history')
  const messages = await receiveTurn(client)

  const [writeUp, recap] = referee.turnsSeen
  assert.ok(writeUp!.playerInput.includes('Sessions/Raw/Session 001.md'))
  assert.equal(writeUp!.digest, null)
  assert.ok(texts(before).includes('Writing session 1.'))
  const entries = before.at(-1)!.entries as { events: { type: string }[] }[]
  assert.equal(entries.at(-1)!.events[0]!.type, 'session_started')
  assert.ok(recap!.playerInput.includes(NOTE))
  assert.equal(recap!.conversation, writeUp!.conversation + 1)
  assert.ok(texts(messages).includes('Last time, you reached the hall.'))
  assert.deepEqual(engine.owedWriteups(), [])
})

test('an owed write up that only calls end session runs once more', async (t) => {
  const { served, referee, engine } = await owing(t, [[END_SESSION, Say('Goodbye.')], [writeNote(NOTE, 1)]])
  const client = await connect(served)
  client.send({ type: 'start_without_recap' })
  await receiveUntil(client, 'history')

  assert.equal(referee.turnsSeen.length, 2)
  assert.ok(referee.turnsSeen[1]!.playerInput.includes('no session note'))
  assert.deepEqual(engine.owedWriteups(), [])
})

test('start without recap runs the owed write up too', async (t) => {
  const { served, referee, engine } = await owing(t, [[writeNote(NOTE, 1)]])
  const client = await connect(served)
  client.send({ type: 'start_without_recap' })
  await receiveUntil(client, 'history')

  assert.equal(referee.turnsSeen.length, 1)
  assert.ok(referee.turnsSeen[0]!.playerInput.includes('Sessions/Raw/Session 001.md'))
  assert.deepEqual(engine.owedWriteups(), [])
})

test('two owed write ups run oldest first', async (t) => {
  const { served, referee, engine } = await owing(t, [[writeNote(NOTE, 1)], [writeNote(NOTE_2, 2)]], 2)
  const client = await connect(served)
  client.send({ type: 'start_session' })
  await receiveUntil(client, 'history')
  await receiveTurn(client)

  assert.equal(referee.turnsSeen.length, 3)
  const [first, second, recap] = referee.turnsSeen
  assert.ok(first!.playerInput.includes('Sessions/Raw/Session 001.md'))
  assert.ok(second!.playerInput.includes('Sessions/Raw/Session 002.md'))
  assert.ok(recap!.playerInput.includes(NOTE_2))
  assert.deepEqual(engine.owedWriteups(), [])
})

test('an owed write up that fails again stays owed and the recap reads its raw log', async (t) => {
  const { served, referee, engine } = await owing(t, [[Fail('You have hit your plan limit.')], [Say('Last time...')]])
  const client = await connect(served)
  client.send({ type: 'start_session' })
  await receiveUntil(client, 'history')
  const messages = await receiveTurn(client)

  assert.equal(referee.turnsSeen.length, 2)
  assert.ok(referee.turnsSeen[1]!.playerInput.includes('Sessions/Raw/Session 001.md'))
  assert.deepEqual(engine.owedWriteups(), [1])
  const notices = refereeEvents(messages).filter((e) => e.type === 'notice').map((e) => e.text)
  assert.ok(notices.some((n) => n.includes('session 1') && n.includes('stays owed')), JSON.stringify(notices))
})

test('a failed owed write up leaves the newer ones owed and the recap reads each raw log', async (t) => {
  const { served, referee, engine } = await owing(t, [[Say('I forgot.')], [Say('Again.')], [Say('Last time...')]], 2)
  const client = await connect(served)
  client.send({ type: 'start_session' })
  await receiveUntil(client, 'history')
  await receiveTurn(client)

  assert.equal(referee.turnsSeen.length, 3)
  const [writeUp, retry, recap] = referee.turnsSeen
  assert.ok(writeUp!.playerInput.includes('Sessions/Raw/Session 001.md'))
  assert.ok(retry!.playerInput.includes('Sessions/Raw/Session 001.md'))
  assert.ok(recap!.playerInput.includes('Sessions/Raw/Session 001.md'))
  assert.ok(recap!.playerInput.includes('Sessions/Raw/Session 002.md'))
  assert.deepEqual(engine.owedWriteups(), [1, 2])
})
