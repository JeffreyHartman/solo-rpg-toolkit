/**
 * Tests for `AgentSdkReferee` with a fake client in place of the Claude CLI, ported from
 * `tests/test_harness_referee_sdk.py`. They check the SDK options of ADR 0002 and how SDK messages become Referee
 * events. They never start the real SDK.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { HookCallback, McpSdkServerConfigWithInstance, Options, SDKMessage, SessionStore } from '@anthropic-ai/claude-agent-sdk'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { Engine } from '../src/engine.ts'
import { partyArea } from '../src/mapstate.ts'
import type { TurnKind } from '../src/referee/base.ts'
import { Conversations } from '../src/referee/conversations.ts'
import type { RefereeEvent } from '../src/referee/events.ts'
import { AgentSdkReferee, RefereeClosedError, RefereeConfigError, type ContextUsage, type RefereeClient } from '../src/referee/sdk.ts'
import { HAND_MADE_MAP, makeCampaign, NO_WANDERING_PLUGINS, reopen, serveApp, tempFolder } from './fixtures.ts'

const ENV = { PATH: '/usr/bin', HOME: '/home/player' }

type ScriptItem = SDKMessage | ((options: Options) => Promise<SDKMessage | null>)

/** Holds a fake client in `connect`: the client calls `enter`, then waits for `passed`. */
interface ConnectGate {
  enter(): void
  passed: Promise<void>
}

/**
 * Plays back SDK messages, and runs engine tool handlers when a script asks. Like the SDK, it mirrors each prompt to
 * `options.sessionStore` under the conversation id. The clients of one referee share `script`, so a new connection
 * plays the next turn.
 */
class FakeClient implements RefereeClient {
  readonly options: Options
  readonly script: ScriptItem[][]
  readonly memoryFiles: unknown[]
  readonly queries: string[] = []
  connected = false
  disconnected = false
  readonly models: string[] = []
  totalTokens = 3700
  private readonly failConnect: Error | null
  private readonly gate: ConnectGate | null

  constructor(options: Options, script: ScriptItem[][], memoryFiles: unknown[] = [], failConnect: Error | null = null, gate: ConnectGate | null = null) {
    this.options = options
    this.script = script
    this.memoryFiles = memoryFiles
    this.failConnect = failConnect
    this.gate = gate
  }

  async connect(): Promise<void> {
    if (this.gate !== null) {
      this.gate.enter()
      await this.gate.passed
    }
    if (this.failConnect !== null) throw this.failConnect
    this.connected = true
  }

  getContextUsage(): Promise<ContextUsage> {
    return Promise.resolve({ totalTokens: this.totalTokens, memoryFiles: this.memoryFiles })
  }

  setModel(model: string): Promise<void> {
    this.models.push(model)
    return Promise.resolve()
  }

  async query(prompt: string): Promise<void> {
    this.queries.push(prompt)
    const store = this.options.sessionStore
    if (store !== undefined) {
      const conversation = this.options.resume ?? this.options.sessionId!
      await store.append({ projectKey: 'p', sessionId: conversation }, [{ type: 'user', uuid: randomUUID(), message: { content: prompt } }])
    }
  }

  async *receiveResponse(): AsyncGenerator<SDKMessage> {
    for (const step of this.script.shift()!) {
      const item = typeof step === 'function' ? await step(this.options) : step
      if (item !== null) yield item
    }
  }

  disconnect(): Promise<void> {
    this.disconnected = true
    return Promise.resolve()
  }
}

function delta(chunk: string): SDKMessage {
  const event = { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: chunk } }
  return { type: 'stream_event', event, parent_tool_use_id: null, uuid: 'u', session_id: 's' } as unknown as SDKMessage
}

function assistant(...blocks: Record<string, unknown>[]): SDKMessage & { error?: string } {
  return { type: 'assistant', message: { content: blocks, model: 'sonnet' }, parent_tool_use_id: null, uuid: 'u', session_id: 's' } as unknown as SDKMessage
}

function toolUse(id: string, name: string, input: Record<string, unknown>): SDKMessage {
  return assistant({ type: 'tool_use', id, name, input })
}

function toolResultMessage(id: string, isError = false, content: unknown = 'ok'): SDKMessage {
  const message = { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] }
  return { type: 'user', message, parent_tool_use_id: null } as unknown as SDKMessage
}

function result(isError = false): SDKMessage {
  return { type: 'result', subtype: 'success', duration_ms: 1, duration_api_ms: 1, is_error: isError, num_turns: 1, session_id: 's' } as unknown as SDKMessage
}

function runEngineTool(id: string, name: string, args: Record<string, unknown>): ScriptItem {
  return async (options) => {
    await callEngineTool(options, id, name, args)
    return null
  }
}

function hookOf(options: Options): HookCallback {
  return options.hooks!.PreToolUse![0]!.hooks[0]!
}

function runHook(toolName: string, toolInput: Record<string, unknown>, toolId: string): ScriptItem {
  return async (options) => {
    await hookOf(options)({ tool_name: toolName, tool_input: toolInput, hook_event_name: 'PreToolUse' } as never, toolId, { signal: new AbortController().signal })
    return null
  }
}

function campaign(t: TestContext): string {
  return makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['ose'] })
}

function openEngine(root: string): Engine {
  return reopen(root, undefined, NO_WANDERING_PLUGINS)
}

interface Made {
  referee: AgentSdkReferee
  clients: FakeClient[]
}

/**
 * An `AgentSdkReferee` on fake clients. With `failResume`, a client that resumes throws it on connect. With `gate`, each
 * client waits in `connect` for the gate.
 */
function makeReferee(engine: Engine, turns: ScriptItem[][], options: { memoryFiles?: unknown[]; failResume?: Error; gate?: ConnectGate } = {}): Made {
  const clients: FakeClient[] = []
  const script = [...turns]
  const referee = new AgentSdkReferee(engine, engine.paths, {
    env: ENV,
    clientFactory: (sdkOptions) => {
      const failure = sdkOptions.resume ? (options.failResume ?? null) : null
      clients.push(new FakeClient(sdkOptions, script, options.memoryFiles, failure, options.gate ?? null))
      return clients.at(-1)!
    },
  })
  return { referee, clients }
}

async function runTurn(referee: AgentSdkReferee, text = 'I look around.', kind?: TurnKind): Promise<RefereeEvent[]> {
  const events: RefereeEvent[] = []
  for await (const event of referee.turn(text, null, kind)) events.push(event)
  return events
}

/** One turn of play as the server runs it: the player's text opens the session's raw log first. */
function play(engine: Engine, referee: AgentSdkReferee, text = 'I look around.'): Promise<RefereeEvent[]> {
  engine.logChat('Player', text)
  return runTurn(referee, text)
}

async function engineTools(options: Options) {
  return (await withEngineClient(options, (client) => client.listTools())).tools
}

function callEngineTool(options: Options, id: string, name: string, args: Record<string, unknown>) {
  return withEngineClient(options, (client) => client.callTool({ name, arguments: args, _meta: { 'claudecode/toolUseId': id } }))
}

/** What `use` gives with a client of the MCP server `engine` in `options`, the way the CLI reaches it. */
async function withEngineClient<T>(options: Options, use: (client: Client) => Promise<T>): Promise<T> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '1.0.0' })
  await (options.mcpServers!.engine as McpSdkServerConfigWithInstance).instance.connect(serverSide)
  await client.connect(clientSide)
  try {
    return await use(client)
  } finally {
    await client.close()
  }
}

test('options load no user settings and turn off memory and auto compact', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [[result()]])
  await runTurn(referee)
  const options = clients[0]!.options

  assert.deepEqual(options.settingSources, [])
  assert.equal(options.env!.CLAUDE_CODE_DISABLE_AUTO_MEMORY, '1')
  assert.equal(options.env!.DISABLE_AUTO_COMPACT, '1')
  assert.deepEqual(options.tools, ['Read', 'Write', 'Edit', 'Glob', 'Grep'])
  for (const name of ['mcp__engine__create_character', 'mcp__engine__judgment_call', 'mcp__engine__move', 'mcp__engine__propose', 'mcp__engine__state']) {
    assert.ok(options.allowedTools!.includes(name), name)
  }
  assert.equal(options.cwd, engine.paths.vault)
  assert.deepEqual(options.additionalDirectories, [engine.paths.referee])
  assert.deepEqual([options.model, options.effort], ['sonnet', 'low'])
  assert.ok((options.systemPrompt as string).includes('OSE'))
  assert.ok((options.systemPrompt as string).includes(engine.paths.referee))
  assert.ok(options.sessionStore instanceof Conversations)
  assert.deepEqual([options.strictMcpConfig, options.permissionMode, options.includePartialMessages], [true, 'acceptEdits', true])
  assert.equal(options.sessionStoreFlush, 'eager')
  assert.deepEqual(Object.keys(options.mcpServers!), ['engine'])
  assert.deepEqual((await engineTools(options)).map((tool) => `mcp__engine__${tool.name}`), options.allowedTools)
})

test('the judgment call tool declares every argument it reads', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee } = makeReferee(engine, [])
  const tool = (await engineTools(referee.options())).find((t) => t.name === 'judgment_call')!

  assert.deepEqual(new Set(Object.keys(tool.inputSchema.properties as object)), new Set(['category', 'question', 'suggestion', 'reason', 'options']))
})

test('the map tools require a reason and the system prompt holds the map rules', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee } = makeReferee(engine, [])
  const options = referee.options()
  const prompt = options.systemPrompt as string
  const tools = new Map((await engineTools(options)).map((tool) => [tool.name, tool.inputSchema]))

  for (const name of ['source', 'map', 'reason']) assert.ok((tools.get('make_map')!.required as string[]).includes(name), name)
  assert.deepEqual(tools.get('place_party')!.required, ['map', 'area', 'reason'])
  assert.ok(prompt.includes('Areas that touch are open to each other'))
  assert.ok(prompt.includes('Areas do not overlap'))
  assert.ok(prompt.includes('A wall between two areas needs a gap, with a door connection across it'))
})

test('the system prompt holds the vault conventions note as the owner left it', async (t) => {
  const engine = openEngine(campaign(t))
  const conventions = join(engine.paths.vault, 'Conventions.md')
  writeFileSync(conventions, readFileSync(conventions, 'utf8') + '\n- Name every tavern after a bird.\n')
  const { referee, clients } = makeReferee(engine, [[result()]])
  await runTurn(referee)

  assert.ok((clients[0]!.options.systemPrompt as string).includes('Name every tavern after a bird.'))
})

test('the pre tool use hook is the path guard', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [[result()]])
  await runTurn(referee)
  const hook = hookOf(clients[0]!.options)
  const decide = (toolInput: Record<string, unknown>) =>
    hook({ tool_name: 'Write', tool_input: toolInput } as never, 't1', { signal: new AbortController().signal })

  const denied = (await decide({ file_path: 'State.md', content: 'x' })) as { hookSpecificOutput: { permissionDecision: string } }
  const allowed = await decide({ file_path: 'NPCs/Mag.md', content: 'x' })

  assert.equal(denied.hookSpecificOutput.permissionDecision, 'deny')
  assert.deepEqual(allowed, {})
})

test('can use tool denies every permission prompt', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [[result()]])
  await runTurn(referee)

  const decision = await clients[0]!.options.canUseTool!('Read', { file_path: '/etc/hostname' }, { signal: new AbortController().signal } as never)

  assert.deepEqual(decision, { behavior: 'deny', message: 'The harness allows no permission prompts (Read).' })
})

test('loaded memory files stop the referee', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [[result()]], { memoryFiles: [{ path: 'MEMORY.md', type: 'AutoMem' }] })

  await assert.rejects(runTurn(referee), (error: Error) => error instanceof RefereeConfigError && error.message.includes('MEMORY.md'))
  assert.ok(clients[0]!.disconnected)
})

test('loaded memory files stop a resumed conversation too', async (t) => {
  const root = campaign(t)
  const engine = openEngine(root)
  const before = makeReferee(engine, [[result()]])
  await play(engine, before.referee)
  await before.referee.close()
  const { referee, clients } = makeReferee(openEngine(root), [[result()]], { memoryFiles: ['MEMORY.md'] })

  await assert.rejects(runTurn(referee), RefereeConfigError)
  assert.equal(clients.length, 1)
  assert.equal(clients[0]!.options.resume, before.clients[0]!.options.sessionId)
  assert.ok(clients[0]!.disconnected)
})

test('streamed text and a tool call become referee events', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [[
    delta('Checking the door.'),
    toolUse('t1', 'mcp__engine__move', { to: 'hall' }),
    runEngineTool('t1', 'move', { to: 'hall' }),
    toolResultMessage('t1'),
    delta('You enter the hall.'),
    assistant({ type: 'text', text: 'You enter the hall.' }),
    result(),
  ]])

  const events = await runTurn(referee)

  assert.deepEqual(events.map((e) => e.type), ['text', 'tool_start', 'tool_result', 'text', 'done'])
  assert.equal((events[1] as { label: string }).label, 'Moving to an area')
  assert.deepEqual((events[2] as { events: { type: string }[] }).events.map((e) => e.type), ['area_revealed', 'wake', 'moved', 'time_passed'])
  assert.equal(partyArea(engine.state()), 'hall')
  assert.ok(clients[0]!.queries[0]!.endsWith('I look around.'))
  assert.ok(clients[0]!.queries[0]!.includes('"area": "gate"'))
})

test('a tool call the guard denied is a denied result', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee } = makeReferee(engine, [[
    toolUse('t1', 'Read', { file_path: '/etc/hostname' }),
    runHook('Read', { file_path: '/etc/hostname' }, 't1'),
    toolResultMessage('t1', true, 'denied'),
    result(),
  ]])

  const events = await runTurn(referee)

  assert.equal((events[1] as { denied: boolean }).denied, true)
  assert.equal((events[1] as { ok: boolean }).ok, false)
})

test('a failed engine tool is a failed result with the engine message', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee } = makeReferee(engine, [[
    toolUse('t1', 'mcp__engine__move', { to: 'crypt' }),
    runEngineTool('t1', 'move', { to: 'crypt' }),
    toolResultMessage('t1', true),
    result(),
  ]])

  const events = await runTurn(referee)

  assert.equal((events[1] as { ok: boolean }).ok, false)
  assert.ok((events[1] as { error: string }).error.includes('crypt'))
})

for (const late of [false, true]) {
  test(`an outcome with no result ${late ? 'that arrives after its turn ended' : 'in its turn'} does not answer a call of the next turn`, async (t) => {
    const engine = openEngine(campaign(t))
    const move = runEngineTool('t1', 'move', { to: 'hall' })
    const { referee, clients } = makeReferee(engine, [
      [toolUse('t1', 'mcp__engine__move', { to: 'hall' }), ...(late ? [] : [move]), result()],
      [toolUse('t2', 'mcp__engine__move', {}), toolResultMessage('t2', true, "'to' is a required property"), result()],
    ])
    await runTurn(referee)
    if (late) await callEngineTool(clients[0]!.options, 't1', 'move', { to: 'hall' })

    const events = await runTurn(referee)

    assert.equal(partyArea(engine.state()), 'hall')
    const refused = events.find((e) => e.type === 'tool_result')!
    assert.deepEqual([refused.ok, refused.error, refused.events], [false, "'to' is a required property", []])
  })
}

test('two calls of one tool each get their own outcome, whichever result comes first', async (t) => {
  const { referee } = makeReferee(openEngine(campaign(t)), [[
    toolUse('t1', 'mcp__engine__move', { to: 'crypt' }),
    toolUse('t2', 'mcp__engine__move', { to: 'hall' }),
    runEngineTool('t1', 'move', { to: 'crypt' }),
    runEngineTool('t2', 'move', { to: 'hall' }),
    toolResultMessage('t2'),
    toolResultMessage('t1', true),
    result(),
  ]])

  const results = (await runTurn(referee)).filter((e) => e.type === 'tool_result')

  assert.deepEqual(results.map((e) => [e.id, e.ok]), [['t2', true], ['t1', false]])
})

test('the client connects once per session and closes', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [[result()], [result()]])

  await runTurn(referee)
  await runTurn(referee)
  await referee.close()

  assert.equal(clients.length, 1)
  assert.ok(clients[0]!.disconnected)
})

test('a new session starts a new conversation that opens from the vault', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [[result()], [result()], [result()]])

  await runTurn(referee, 'one')
  await runTurn(referee, 'two')
  await referee.newSession()
  await runTurn(referee, 'three')

  assert.equal(clients.length, 2)
  assert.ok(clients[0]!.disconnected)
  assert.ok(clients[0]!.queries[0]!.includes('<session>') && !clients[0]!.queries[1]!.includes('<session>'))
  assert.ok(clients[1]!.queries[0]!.includes('<session>') && clients[1]!.queries[0]!.endsWith('three'))
})

test('model and effort changes apply to the open conversation', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [[result()], [result()], [result()]])
  await runTurn(referee)

  await referee.setModel('opus')
  await referee.setEffort('high')
  await runTurn(referee)

  assert.equal(clients.length, 1)
  assert.deepEqual(clients[0]!.models, ['opus'])
  assert.equal(clients[0]!.queries[1], '/effort high')
  assert.ok(clients[0]!.queries[2]!.endsWith('I look around.'))
})

test('model and effort set before the first turn go into the options', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [[result()]])

  await referee.setModel('opus')
  await referee.setEffort('medium')
  await runTurn(referee)

  assert.deepEqual([clients[0]!.options.model, clients[0]!.options.effort], ['opus', 'medium'])
  assert.deepEqual(clients[0]!.models, [])
})

test('a new conversation keeps the changed model and effort', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [[result()], [result()], [result()]])
  await runTurn(referee)
  await referee.setModel('opus')
  await referee.setEffort('high')

  await referee.newSession()
  await runTurn(referee)

  assert.deepEqual([clients[1]!.options.model, clients[1]!.options.effort], ['opus', 'high'])
})

test('compact asks for a summary with no hidden fact and waits for it', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [[result()], [result()]])
  await runTurn(referee)

  await referee.compact()

  assert.match(clients[0]!.queries.at(-1)!, /^\/compact Leave every fact that is hidden from the player out of the summary/)
  assert.deepEqual(clients[0]!.script, [])
})

test('after a compact, the state tool of the next turn says that the state block of that turn holds', async (t) => {
  const readState = [
    toolUse('t1', 'mcp__engine__state', {}), runEngineTool('t1', 'state', {}), toolResultMessage('t1'), result(),
  ]
  const { referee } = makeReferee(openEngine(campaign(t)), [[result()], [result()], readState])
  await runTurn(referee)
  await referee.compact()

  const events = await runTurn(referee)

  const { output } = events.find((e) => e.type === 'tool_result')!
  assert.equal((output as { state: unknown }).state, 'Unchanged: the <state> block of this turn still holds.')
})

/** The chat line that the server sends for a compact after a turn that ends at 61,200 tokens, which leaves `after`. */
async function compactLine(t: TestContext, after: number): Promise<unknown> {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [[result()], [() => {
    clients[0]!.totalTokens = after
    return Promise.resolve(null)
  }, result()]])
  await runTurn(referee)
  clients[0]!.totalTokens = 61_200
  return compactOverTheServer(t, engine, referee)
}

async function compactOverTheServer(t: TestContext, engine: Engine, referee: AgentSdkReferee): Promise<unknown> {
  const client = await (await serveApp(t, engine, null, referee)).connect()
  await client.receive()
  client.send({ type: 'compact' })
  assert.equal((await client.receive()).type, 'context')
  return client.receive()
}

test('a compact that shrinks the context reports both sizes', async (t) => {
  assert.deepEqual(await compactLine(t, 18_400), { type: 'referee', event: { type: 'notice', text: 'Compacted: 61.2k to 18.4k tokens.' } })
})

test('a compact that does not shrink the context says so', async (t) => {
  assert.deepEqual(await compactLine(t, 61_200), {
    type: 'referee', event: { type: 'notice', text: 'The compact did not shrink the context (61.2k tokens).' },
  })
})

test('a compact that the SDK could not run sends its reason, and the next turn gets its own reply', async (t) => {
  const engine = openEngine(campaign(t))
  const failed = { type: 'system', subtype: 'status', status: null, compact_result: 'failed', compact_error: 'the plan limit is reached' } as unknown as SDKMessage
  const { referee } = makeReferee(engine, [[result()], [failed, result()], [delta('Dust.'), result()]])
  await runTurn(referee)
  const client = await (await serveApp(t, engine, null, referee)).connect()
  await client.receive()
  client.send({ type: 'compact' })

  assert.deepEqual(await client.receive(), { type: 'error', message: 'Compact failed: the plan limit is reached' })
  assert.deepEqual((await runTurn(referee))[0], { type: 'text', text: 'Dust.' })
})

test('a compact with no open conversation says that there is nothing to compact', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [])

  assert.deepEqual(await compactOverTheServer(t, engine, referee), {
    type: 'referee',
    event: { type: 'notice', text: "Nothing to compact yet. The next turn opens the Referee's conversation." },
  })
  assert.deepEqual(clients, [])
})

test('the context reading is none until the conversation starts', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [[result()]])
  assert.equal(await referee.contextUsage(), null)

  await runTurn(referee)
  clients[0]!.totalTokens = 12345

  assert.equal(await referee.contextUsage(), 12345)
})

test('the turn context lists what the referee got with sizes', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [
    [
      toolUse('t1', 'mcp__engine__move', { to: 'hall' }),
      runEngineTool('t1', 'move', { to: 'hall' }),
      toolResultMessage('t1', false, [{ type: 'text', text: 'moved to hall' }]),
      result(),
    ],
    [result()],
  ])

  await runTurn(referee, 'I walk east.')
  const first = referee.turnContext()
  await runTurn(referee, 'I wait.')
  const second = referee.turnContext()

  assert.deepEqual(first.map((p) => p.label), ['System prompt', 'Session opening', 'State snapshot', 'Player input', 'Moving to an area'])
  assert.equal(first[0]!.text, clients[0]!.options.systemPrompt)
  assert.deepEqual(first[3], { label: 'Player input', chars: 'I walk east.'.length, text: 'I walk east.', kind: 'input' })
  assert.equal(first[4]!.text, 'moved to hall')
  assert.ok(first.every((p) => p.chars === [...p.text].length))
  assert.deepEqual(second.map((p) => p.label), ['System prompt', 'State snapshot', 'Player input'])
})

test('a new conversation is saved in the campaign folder as it happens', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [[result()]])

  await play(engine, referee)

  const options = clients[0]!.options
  assert.equal(options.resume, undefined)
  assert.equal(options.sessionStoreFlush, 'eager')
  const saved = join(engine.paths.conversations, `${options.sessionId}.jsonl`)
  assert.ok(readFileSync(saved, 'utf8').includes('I look around.'))
})

test('after a restart the open session resumes its conversation', async (t) => {
  const root = campaign(t)
  const engine = openEngine(root)
  const before = makeReferee(engine, [[result()]])
  await play(engine, before.referee)
  await before.referee.close()

  const after = makeReferee(openEngine(root), [[result()]])
  await runTurn(after.referee, 'Where was I?')

  assert.equal(after.clients[0]!.options.resume, before.clients[0]!.options.sessionId)
  assert.equal(after.clients[0]!.options.sessionId, undefined)
  assert.ok(!after.clients[0]!.queries[0]!.includes('<session>'))
  assert.equal(after.referee.turnContext()[1]!.label, 'State snapshot')
})

test('a resume that fails starts a new conversation and tells the player', async (t) => {
  const root = campaign(t)
  const engine = openEngine(root)
  const before = makeReferee(engine, [[result()]])
  await play(engine, before.referee)
  await before.referee.close()
  const lost = before.clients[0]!.options.sessionId

  const after = makeReferee(openEngine(root), [[result()]], { failResume: new Error('no such session') })
  const events = await runTurn(after.referee, 'Where was I?')

  assert.deepEqual(after.clients.map((c) => c.options.resume), [lost, undefined])
  assert.ok(![undefined, lost].includes(after.clients[1]!.options.sessionId))
  assert.equal(events[0]!.type, 'notice')
  const text = (events[0] as { text: string }).text
  assert.ok(text.includes('session 1') && text.includes('no such session'))
  assert.ok(after.clients[1]!.queries[0]!.includes('<session>'))
  assert.ok(existsSync(join(engine.paths.conversations, `${lost}.jsonl`)))
})

test('after a failed resume the next restart resumes the new conversation', async (t) => {
  const root = campaign(t)
  const engine = openEngine(root)
  const before = makeReferee(engine, [[result()]])
  await play(engine, before.referee)
  await before.referee.close()
  const failed = makeReferee(openEngine(root), [[result()]], { failResume: new Error('lost') })
  await runTurn(failed.referee)
  await failed.referee.close()

  const after = makeReferee(openEngine(root), [[result()]])
  const events = await runTurn(after.referee)

  assert.equal(after.clients[0]!.options.resume, failed.clients[1]!.options.sessionId)
  assert.deepEqual(events.map((e) => e.type), ['done'])
})

test('a saved conversation whose file is gone does not resume', async (t) => {
  const root = campaign(t)
  const engine = openEngine(root)
  const before = makeReferee(engine, [[result()]])
  await play(engine, before.referee)
  await before.referee.close()
  unlinkSync(join(engine.paths.conversations, `${before.clients[0]!.options.sessionId}.jsonl`))

  const after = makeReferee(openEngine(root), [[result()]])
  const events = await runTurn(after.referee)

  assert.deepEqual(after.clients.map((c) => c.options.resume), [undefined])
  assert.ok((events[0] as { text: string }).text.includes('file is missing'))
})

test('a new session starts a new conversation and the closed one stays on disk', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [[result()], [result()]])
  await play(engine, referee)
  const closed = clients[0]!.options.sessionId

  engine.newSession()
  await referee.newSession()
  await play(engine, referee)

  assert.equal(clients[1]!.options.resume, undefined)
  assert.notEqual(clients[1]!.options.sessionId, closed)
  assert.ok(existsSync(join(engine.paths.conversations, `${closed}.jsonl`)))
})

test('a write up runs in its own conversation with the player view, and play resumes the session conversation', async (t) => {
  const [arch, stair] = HAND_MADE_MAP.connections
  const mapData = { ...HAND_MADE_MAP, connections: [arch!, { ...stair!, door: { state: 'closed' as const, secret: 'hidden' as const } }] }
  const engine = openEngine(makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['ose'], mapData, start: 'hall' }))
  const { referee, clients } = makeReferee(engine, [[result()], [result()], [result()]])
  await play(engine, referee)
  await runTurn(referee, 'Write the note.', 'write-up')
  await play(engine, referee, 'I go on.')

  const [session, writeUp, after] = clients.map((c) => c.options)
  assert.deepEqual([writeUp!.resume, after!.resume], [undefined, session!.sessionId])
  assert.notEqual(writeUp!.sessionId, session!.sessionId)
  assert.ok(clients[0]!.disconnected && clients[1]!.disconnected)
  assert.deepEqual(clients.map((c) => c.queries[0]!.includes('north stair')), [true, false, true])
})

test('play resumes the session conversation after the write up process ended', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [[result()], [() => Promise.reject(new Error('the process ended'))], [result()]])
  await play(engine, referee)
  await assert.rejects(runTurn(referee, 'Write the note.', 'write-up'), /the process ended/)
  await play(engine, referee, 'I go on.')

  assert.equal(clients[2]!.options.resume, clients[0]!.options.sessionId)
})

test('a restart in a session with no play yet starts a new conversation', async (t) => {
  const root = campaign(t)
  const engine = openEngine(root)
  const before = makeReferee(engine, [[result()]])
  await play(engine, before.referee)
  engine.newSession()
  await before.referee.newSession()

  const after = makeReferee(openEngine(root), [[result()]])
  await runTurn(after.referee)

  assert.equal(after.clients[0]!.options.resume, undefined)
})

test('the system prompt lists the rule index and read rule is allowed', (t) => {
  const engine = openEngine(campaign(t))
  const options = makeReferee(engine, []).referee.options()

  assert.ok((options.systemPrompt as string).includes('- ose.doors: Doors (Old-School Essentials Classic Fantasy: Adventures, p. 12)'))
  assert.ok(options.allowedTools!.includes('mcp__engine__read_rule'))
})

function loginExpired(): SDKMessage & { error?: string } {
  return assistant({ type: 'text', text: 'Failed to authenticate. API Error: 401 OAuth access token has expired' })
}

/** Saves the error line that the CLI writes to the transcript when a request fails. */
async function saveApiError(options: Options): Promise<null> {
  const conversation = options.resume ?? options.sessionId!
  const line = { type: 'assistant', uuid: `err-${conversation}`, isApiErrorMessage: true }
  await (options.sessionStore as SessionStore).append({ projectKey: 'p', sessionId: conversation }, [line])
  return null
}

function authFailure(): ScriptItem[] {
  const message = loginExpired()
  message.error = 'authentication_failed'
  return [saveApiError, message, result(true)]
}

test('an expired login on a new conversation starts a new one again', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [authFailure(), [delta('You look around.'), result()]])

  const events = await play(engine, referee, 'I look around.')

  assert.deepEqual(events.map((e) => e.type), ['text', 'done'])
  assert.equal((events.at(-1) as { error?: string }).error, undefined)
  assert.ok(clients[0]!.disconnected)
  const failed = clients[0]!.options.sessionId
  const retried = clients[1]!.options.sessionId
  assert.equal(clients[1]!.options.resume, undefined)
  assert.notEqual(retried, failed)
  assert.equal(clients[1]!.queries[0], clients[0]!.queries[0])
  assert.ok(!existsSync(join(engine.paths.conversations, `${failed}.jsonl`)))
  assert.equal(new Conversations(engine.paths).of(1), retried)
})

test('an expired login on a resumed conversation saves the turn once', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [[result()], authFailure(), [delta('It opens.'), result()]])
  await play(engine, referee, 'I look around.')

  const events = await play(engine, referee, 'I open the door.')

  const conversation = clients[0]!.options.sessionId
  assert.deepEqual(events.map((e) => e.type), ['text', 'done'])
  assert.equal(clients[1]!.options.resume, conversation)
  const saved = readFileSync(join(engine.paths.conversations, `${conversation}.jsonl`), 'utf8')
  assert.equal(saved.split('I open the door.').length - 1, 1)
  assert.ok(!saved.includes('isApiErrorMessage'))
})

test('an expired login on the retry ends the turn with a login error', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [authFailure(), authFailure(), [result()]])

  const events = await play(engine, referee)

  assert.deepEqual(events.map((e) => e.type), ['done'])
  const error = (events[0] as { error: string }).error
  assert.ok(error.includes('login expired'))
  assert.ok(error.includes('Run `claude` once'))
  assert.equal(clients.length, 2)
})

test('an expired login after a tool ran does not send the turn again', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [[
    toolUse('t1', 'mcp__engine__move', { to: 'hall' }),
    runEngineTool('t1', 'move', { to: 'hall' }),
    toolResultMessage('t1'),
    ...authFailure(),
  ]])

  const events = await play(engine, referee)

  assert.deepEqual(events.map((e) => e.type), ['tool_start', 'tool_result', 'done'])
  const error = (events.at(-1) as { error: string }).error
  assert.ok(error.includes('expired partway through the turn'))
  assert.ok(!error.includes('send your message again'))
  assert.equal(clients.length, 1)
})

test('the system prompt holds the table manners from the playtest', (t) => {
  const engine = openEngine(campaign(t))
  const prompt = new AgentSdkReferee(engine, engine.paths, { env: ENV }).options().systemPrompt as string

  assert.ok(prompt.includes('Do not restate what a mechanics card already shows'))
  assert.ok(prompt.includes('Mention the light source only when it goes out next turn or goes out'))
  assert.ok(prompt.includes("Never tell the player a monster's hit points"))
  assert.ok(prompt.includes('Describe the wound instead'))
  assert.ok(prompt.includes('call `mcp__engine__propose` first, with no narration before it'))
  assert.ok(prompt.includes('end your turn after the call with no text'))
  assert.ok(prompt.includes('Narrate the result in the turn after the player answers'))
})

/** A gate for `connect`: `entered` settles when a client starts to connect, and the connect waits for `open`. */
function connectGate(): ConnectGate & { entered: Promise<void>; open: () => void } {
  let open = () => {}
  let entered = () => {}
  return {
    entered: new Promise<void>((resolve) => (entered = resolve)),
    enter: () => entered(),
    passed: new Promise<void>((resolve) => (open = resolve)),
    open: () => open(),
  }
}

test('a close during the first connect stops the turn before it sends the prompt', async (t) => {
  const engine = openEngine(campaign(t))
  const gate = connectGate()
  const { referee, clients } = makeReferee(engine, [[result()]], { gate })

  const turn = runTurn(referee)
  await gate.entered
  await referee.close()
  gate.open()

  await assert.rejects(turn, RefereeClosedError)
  assert.deepEqual(clients[0]!.queries, [])
  assert.ok(clients[0]!.disconnected)
  assert.equal(await referee.contextUsage(), null)
})

test('a close during a resume does not start a new conversation', async (t) => {
  const root = campaign(t)
  const engine = openEngine(root)
  const before = makeReferee(engine, [[result()]])
  await play(engine, before.referee)
  await before.referee.close()
  const gate = connectGate()
  const { referee, clients } = makeReferee(openEngine(root), [[result()]], { gate })

  const turn = runTurn(referee)
  await gate.entered
  await referee.close()
  gate.open()

  await assert.rejects(turn, RefereeClosedError)
  assert.equal(clients.length, 1)
  assert.equal(clients[0]!.options.resume, before.clients[0]!.options.sessionId)
  assert.ok(clients[0]!.disconnected)
})

test('a message with no parent tool use id is the referee own text and tool call', async (t) => {
  const engine = openEngine(campaign(t))
  const streamed = delta('You see a door.') as { parent_tool_use_id?: unknown }
  const called = toolUse('t1', 'Read', { file_path: 'NPCs/Mag.md' }) as { parent_tool_use_id?: unknown }
  delete streamed.parent_tool_use_id
  delete called.parent_tool_use_id
  const { referee } = makeReferee(engine, [[streamed as SDKMessage, called as SDKMessage, result()]])

  const events = await runTurn(referee)

  assert.deepEqual(events.map((e) => e.type), ['text', 'tool_start', 'done'])
})

test('the pre tool use hook denies a call that the guard cannot check', async (t) => {
  const engine = openEngine(campaign(t))
  symlinkSync('loop', join(engine.paths.vault, 'loop'))
  const { referee, clients } = makeReferee(engine, [[result()]])
  await runTurn(referee)
  const hook = hookOf(clients[0]!.options)

  const reply = (await hook({ tool_name: 'Read', tool_input: { file_path: 'loop/x.md' } } as never, 't1', { signal: new AbortController().signal })) as {
    hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string }
  }

  assert.equal(reply.hookSpecificOutput.permissionDecision, 'deny')
  assert.ok(reply.hookSpecificOutput.permissionDecisionReason.startsWith('The harness could not check this call: Symlink loop'))
})

test('the pre tool use hook denies a path with a nul character', async (t) => {
  const engine = openEngine(campaign(t))
  const { referee, clients } = makeReferee(engine, [[result()]])
  await runTurn(referee)
  const hook = hookOf(clients[0]!.options)

  const reply = await hook({ tool_name: 'Read', tool_input: { file_path: 'a\0b.md' } } as never, 't1', { signal: new AbortController().signal })

  assert.deepEqual(reply, {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'The harness could not check this call: embedded null character in path',
    },
  })
})
