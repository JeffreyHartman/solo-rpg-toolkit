/**
 * Tests for the prompts and the tool result text of `referee/sdk.ts`, some against saved values
 * (`test/data/sdk-values.json`), and for the engine server of `referee/mcp.ts` with its check of tool arguments.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { Citation } from '@solo-rpg/shared/protocol'
import { pyDict } from '../src/python.ts'
import { validationError } from '../src/referee/mcp.ts'
import { AgentSdkReferee, basePrompt, contentText, ruleIndexPrompt, systemPrompt, withoutShadowWarning } from '../src/referee/sdk.ts'
import { ENGINE_TOOLS } from '../src/referee/tools.ts'
import { oseEngine } from './fixtures.ts'

const VALUES = JSON.parse(readFileSync(new URL('./data/sdk-values.json', import.meta.url), 'utf8')) as {
  rule_index: [[string, Citation][], string][]
  content_text: [unknown, string][]
}

test('the system prompt joins the base prompt, the rule index, the guides and the conventions note with blank lines', (t) => {
  const engine = oseEngine(t)
  const conventions = readFileSync(join(engine.paths.vault, 'Conventions.md'), 'utf8')
  const citations = pyDict<Citation>(VALUES.rule_index[1]![0])

  const prompt = systemPrompt(['Guide one.', 'Guide two.'], engine.paths, citations)

  assert.equal(prompt, [basePrompt(engine.paths.referee), VALUES.rule_index[1]![1], 'Guide one.', 'Guide two.', conventions].join('\n\n'))
})

test('the rule index lists each rule with its pages', () => {
  for (const [entries, expected] of VALUES.rule_index) assert.equal(ruleIndexPrompt(pyDict(entries)), expected)
})

const TOOL_SCHEMA = {
  type: 'object',
  properties: {
    to: { type: 'string' },
    size: { type: 'array', items: { type: 'number' } },
    kind: { type: 'string', enum: ['inn', 'shop'] },
    target: { type: ['object', 'null'], properties: { map: { type: 'string' } }, additionalProperties: false },
    count: { type: 'integer' },
    secret: { type: 'boolean' },
  },
  required: ['to'],
}

test('arguments that fit the schema of a tool are accepted', () => {
  const full = { to: 'hall', size: [1, 2.5], kind: 'inn', target: { map: 'm1' }, count: 2, secret: true, unknown: 1 }

  for (const args of [{ to: 'hall' }, full, { to: 'hall', target: null }]) assert.equal(validationError(TOOL_SCHEMA, args), null)
})

for (const [keyword, args, message] of [
  ['type', { to: 3 }, "3 is not of type 'string'"],
  ['type, a whole number', { to: 'hall', count: 1.5 }, "1.5 is not of type 'integer'"],
  ['type, true or false', { to: 'hall', secret: 1 }, "1 is not of type 'boolean'"],
  ['type, one of two', { to: 'hall', target: 'm1' }, "'m1' is not of type 'object', 'null'"],
  ['type of the arguments', [], "[] is not of type 'object'"],
  ['required', { kind: 'inn' }, "'to' is a required property"],
  ['items', { to: 'hall', size: [1, 'x'] }, "'x' is not of type 'number'"],
  ['enum', { to: 'hall', kind: 'pub' }, "'pub' is not one of ['inn', 'shop']"],
  ['properties of an inner object', { to: 'hall', target: { map: 5 } }, "5 is not of type 'string'"],
  ['additionalProperties', { to: 'hall', target: { map: 'm1', area: 'a', id: 1 } }, "Additional properties are not allowed ('area', 'id' were unexpected)"],
] as const) {
  test(`arguments that break the schema of a tool get a message that names the problem [${keyword}]`, () => {
    assert.equal(validationError(TOOL_SCHEMA, args), message)
  })
}

test('the text of a tool result content is read as _content_text reads it', () => {
  for (const [content, expected] of VALUES.content_text) assert.equal(contentText(content), expected)
})

test('the SDK process gets this process environment with memory and auto compact turned off', (t) => {
  const engine = oseEngine(t)
  const referee = new AgentSdkReferee(engine, engine.paths, { env: { PATH: '/usr/bin', DISABLE_AUTO_COMPACT: '0' } })

  assert.deepEqual(referee.options().env, { PATH: '/usr/bin', DISABLE_AUTO_COMPACT: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' })
})

/** An MCP client connected to the `engine` server of `server`, as the CLI connects to it. */
async function mcpClient(t: TestContext, server: McpSdkServerConfigWithInstance): Promise<Client> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
  await server.instance.connect(serverSide)
  const client = new Client({ name: 'test', version: '1' })
  await client.connect(clientSide)
  t.after(() => client.close())
  return client
}

test('the engine server lists the engine tools, the time tools and the plugin command tools and runs one with its output as json.dumps text', async (t) => {
  const engine = oseEngine(t)
  const options = new AgentSdkReferee(engine, engine.paths, { env: {} }).options()
  const client = await mcpClient(t, options.mcpServers!.engine as McpSdkServerConfigWithInstance)

  const listed = await client.listTools()
  const moved = await client.callTool({ name: 'move', arguments: { to: 'hall' }, _meta: { 'claudecode/toolUseId': 't1' } })

  assert.deepEqual(listed.tools.map((tool) => tool.name), [...ENGINE_TOOLS.map((tool) => tool.name), 'pass_time', 'set_time', 'ose-monster_action', 'ose-start_fight', 'ose-monster_hp'])
  assert.deepEqual(listed.tools.find((tool) => tool.name === 'judgment_call')!.inputSchema, ENGINE_TOOLS.find((tool) => tool.name === 'judgment_call')!.inputSchema)
  assert.equal(moved.isError, false)
  const textOut = (moved.content as { text: string }[])[0]!.text
  assert.ok(textOut.startsWith('{"events": [{"type": "area_revealed"'), textOut)
  assert.ok(textOut.endsWith('"map": "level-1", "area": "hall"}'), textOut)
})

interface ToolArguments {
  required: Record<string, unknown>
  optional?: Record<string, unknown>
  /** The arguments that take more than one type. */
  anyType?: string[]
  /** The arguments that take one of a fixed set of texts, each with all its texts. */
  choices?: Record<string, string[]>
  /** Values that are wrong only in a part or a detail, as `[argument, value]` pairs. */
  wrong?: [string, unknown][]
}

const AREA_FOGS = ['hidden', 'known', 'explored']

/** A value of the right type for each argument of each engine tool. */
const ARGUMENTS: Record<string, ToolArguments> = {
  state: { required: {} },
  propose: { required: { procedure: 'ose.search', inputs: {}, reason: 'r' } },
  judgment_call: { required: { category: 'c', question: 'q', suggestion: 's', reason: 'r', options: ['yes'] } },
  move: { required: {}, optional: { to: 'hall', link: 'stairs', connection: 'gate-hall' } },
  make_map: {
    required: { source: 'referee', map: 'cave', reason: 'r' },
    optional: {
      name: 'Cave', plugin: 'flextale', procedure: 'p', params: {}, size: [100, 100], grid: {}, ground: 'rock', facts: {}, stocker: 'ose',
      settlement: true, areas: AREA_FOGS.map((fog) => ({ id: fog, name: 'A', fog })), connections: [{}], links: [{}],
    },
    choices: { source: ['referee', 'generator'] },
    wrong: [['areas', [{ id: 'a', name: 'A', fog: 'other' }]], ['areas', [{ id: 'a', name: 'A', fog: 1 }]], ['areas', [{ id: 'a' }]], ['areas', [{ name: 'A' }]]],
  },
  place_party: { required: { map: 'cave', area: 'a', reason: 'r' } },
  token: {
    required: { change: 'place', reason: 'r' },
    optional: { kind: 'npc', ref: 'Odo', label: 'Odo', map: 'cave', area: 'a', id: 'npc-1' },
    choices: { change: ['place', 'move', 'remove'], kind: ['monster', 'npc'] },
  },
  set_map: {
    required: { change: 'fog', reason: 'r' },
    optional: {
      map: 'cave', area: 'a', fog: 'known', key: 'k', value: 1, record: 'Cave', connections: [{}], link: 'stairs', target: {}, time: {},
      connection: 'gate-hall', door: {}, stocker: 'ose', settlement: true,
    },
    anyType: ['area', 'value', 'link'],
    choices: {
      change: [
        'fog', 'fact', 'record', 'add_area', 'add_link', 'link_target', 'link_time', 'remove_link', 'door', 'settlement', 'stocker',
      ],
      fog: AREA_FOGS,
    },
  },
  create_character: { required: { inputs: {} } },
  edit: {
    required: { who: 'c1', change: 'hp', value: '-1', reason: 'r' },
    optional: { quantity: 1, kind: 'weapon', data: {}, correction: true },
    wrong: [['quantity', 1.5]],
  },
  out_of_character_note: { required: { text: 'x' } },
  read_rule: { required: { key: 'k' } },
  end_session: { required: {} },
}

/** A value that is not of the type of `value`: a list with a wrong item for a list, and a list for anything else. */
const wrongType = (value: unknown): unknown => (Array.isArray(value) ? [true] : [])

test('each engine tool has its arguments in the table of this file', () => {
  const listed = ENGINE_TOOLS.map((tool) => [tool.name, Object.keys(tool.inputSchema.properties as object).sort()])
  const table = Object.entries(ARGUMENTS).map(([name, { required, optional }]) => [name, Object.keys({ ...required, ...optional }).sort()])

  assert.deepEqual(listed, table)
})

for (const [name, { required, optional = {}, anyType = [], choices = {}, wrong = [] }] of Object.entries(ARGUMENTS)) {
  test(`the engine server checks the arguments of the tool ${name}`, async (t) => {
    const engine = oseEngine(t)
    const options = new AgentSdkReferee(engine, engine.paths, { env: {} }).options()
    const client = await mcpClient(t, options.mcpServers!.engine as McpSdkServerConfigWithInstance)
    const refused = async (args: Record<string, unknown>) => {
      const reply = await client.callTool({ name, arguments: args, _meta: { 'claudecode/toolUseId': 't1' } })
      return (reply.content as { text: string }[])[0]!.text.startsWith('Input validation error: ')
    }
    const all = { ...required, ...optional }

    assert.equal(await refused(required), false, 'the required arguments alone')
    assert.equal(await refused(all), false, 'every argument')
    for (const key of Object.keys(required)) {
      const { [key]: _left, ...rest } = all
      assert.equal(await refused(rest), true, `no ${key}`)
    }
    for (const [key, value] of Object.entries(all)) {
      assert.equal(await refused({ ...all, [key]: wrongType(value) }), !anyType.includes(key), `a wrong ${key}`)
      if (typeof value === 'string') assert.equal(await refused({ ...all, [key]: 'other' }), Object.hasOwn(choices, key), `another ${key}`)
    }
    for (const [key, texts] of Object.entries(choices)) {
      for (const text of texts) assert.equal(await refused({ ...all, [key]: text }), false, `${key} ${text}`)
    }
    for (const [key, value] of wrong) assert.equal(await refused({ ...all, [key]: value }), true, `${key} ${JSON.stringify(value)}`)
  })
}

test('the engine server answers an unknown tool, bad arguments and a refused tool with an error result', async (t) => {
  const engine = oseEngine(t)
  const options = new AgentSdkReferee(engine, engine.paths, { env: {} }).options()
  const client = await mcpClient(t, options.mcpServers!.engine as McpSdkServerConfigWithInstance)

  const unknown = await client.callTool({ name: 'fly', arguments: {} })
  const bad = await client.callTool({ name: 'out_of_character_note', arguments: { text: 3 }, _meta: { 'claudecode/toolUseId': 't1' } })
  const refused = await client.callTool({ name: 'move', arguments: { to: 'crypt' }, _meta: { 'claudecode/toolUseId': 't2' } })

  const textOf = (reply: typeof unknown) => [reply.isError, (reply.content as { text: string }[])[0]!.text]
  assert.deepEqual(textOf(unknown), [true, "Tool 'fly' not found"])
  assert.deepEqual(textOf(bad), [true, "Input validation error: 3 is not of type 'string'"])
  assert.equal(refused.isError, true)
  assert.ok((refused.content as { text: string }[])[0]!.text.includes('crypt'))
})

test('the warning that canUseTool is shadowed is dropped and other warnings still go out', async () => {
  const seen: string[] = []
  const listen = (warning: Error & { code?: string }) => seen.push(`${warning.code}: ${warning.message}`)
  process.on('warning', listen)

  const got = withoutShadowWarning(() => {
    process.emitWarning('engine tools skip canUseTool', { code: 'CLAUDE_SDK_CAN_USE_TOOL_SHADOWED' })
    process.emitWarning('something else', { code: 'OTHER' })
    return 7
  })
  process.emitWarning('after', { code: 'CLAUDE_SDK_CAN_USE_TOOL_SHADOWED' })
  await new Promise((resolve) => setImmediate(resolve))
  process.off('warning', listen)

  assert.equal(got, 7)
  assert.deepEqual(seen, ['OTHER: something else', 'CLAUDE_SDK_CAN_USE_TOOL_SHADOWED: after'])
})

test('the SDK process does not inherit the Claude Code markers of a parent session', (t) => {
  const engine = oseEngine(t)
  const referee = new AgentSdkReferee(engine, engine.paths, { env: { PATH: '/usr/bin', CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'cli' } })

  assert.deepEqual(referee.options().env, { PATH: '/usr/bin', DISABLE_AUTO_COMPACT: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' })
})
