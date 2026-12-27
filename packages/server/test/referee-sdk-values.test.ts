/**
 * Tests for the parts of `referee/sdk.ts` and `referee/mcp.ts` that must equal what the Python SDK Referee computes:
 * the prompts, the JSON Schema of each engine tool, the argument check messages of `jsonschema`, and the tool result
 * text. The values come from the Python harness (`test/data/sdk-values.json`).
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { Citation } from '@solo-rpg/shared/protocol'
import { CampaignPaths } from '../src/campaign.ts'
import { pyDict } from '../src/python.ts'
import { validationError, wireSchema } from '../src/referee/mcp.ts'
import { AgentSdkReferee, contentText, LOGIN_EXPIRED, LOGIN_EXPIRED_MID_TURN, ruleIndexPrompt, systemPrompt, withoutShadowWarning } from '../src/referee/sdk.ts'
import { ENGINE_TOOLS } from '../src/referee/tools.ts'
import { makeCampaign, NO_WANDERING_PLUGINS, reopen, tempFolder } from './fixtures.ts'

const VALUES = JSON.parse(readFileSync(new URL('./data/sdk-values.json', import.meta.url), 'utf8')) as {
  base_prompt: string
  rules_prompt: string
  login_expired: string
  login_expired_mid_turn: string
  wire_schemas: [string, Record<string, unknown>][]
  rule_index: [[string, Citation][], string][]
  validate: [Record<string, unknown>, unknown, string | null][]
  content_text: [unknown, string][]
}

function campaignEngine(t: TestContext) {
  return reopen(makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['ose'] }), undefined, NO_WANDERING_PLUGINS)
}

test('the system prompt starts with the base prompt of the Python Referee', (t) => {
  const paths = new CampaignPaths(join(tempFolder(t), 'none'))

  assert.equal(systemPrompt([], paths), VALUES.base_prompt.replace('{referee}', paths.referee))
})

test('the system prompt joins the base prompt, the rule index, the guides and the conventions note with blank lines', (t) => {
  const engine = campaignEngine(t)
  const conventions = readFileSync(join(engine.paths.vault, 'Conventions.md'), 'utf8')
  const citations = pyDict<Citation>(VALUES.rule_index[1]![0])

  const prompt = systemPrompt(['Guide one.', 'Guide two.'], engine.paths, citations)

  const base = VALUES.base_prompt.replace('{referee}', engine.paths.referee)
  assert.equal(prompt, [base, VALUES.rule_index[1]![1], 'Guide one.', 'Guide two.', conventions].join('\n\n'))
})

test('the login texts are those of the Python Referee', () => {
  assert.equal(LOGIN_EXPIRED, VALUES.login_expired)
  assert.equal(LOGIN_EXPIRED_MID_TURN, VALUES.login_expired_mid_turn)
})

test('the rule index lists each rule with its pages as the Python Referee does', () => {
  for (const [entries, expected] of VALUES.rule_index) assert.equal(ruleIndexPrompt(pyDict(entries)), expected)
})

test('each engine tool sends the JSON Schema that the Python SDK sends', () => {
  assert.deepEqual(ENGINE_TOOLS.map((tool) => [tool.name, wireSchema(tool.inputSchema)]), VALUES.wire_schemas)
})

test('bad tool arguments get the message of jsonschema', () => {
  for (const [schema, value, expected] of VALUES.validate) assert.equal(validationError(schema, value), expected, JSON.stringify(value))
})

/**
 * Each case of `best-match-values.json` sets two properties of a valid argument object to values of other types. The
 * messages come from `jsonschema.validate` of jsonschema 4.26.0.
 */
test('among errors at one depth bad tool arguments get the error that jsonschema best_match picks', () => {
  const schemas = new Map(VALUES.wire_schemas)
  const cases = JSON.parse(readFileSync(new URL('./data/best-match-values.json', import.meta.url), 'utf8')) as [string, unknown, string | null][]
  const differ = cases.filter(([tool, value, expected]) => validationError(schemas.get(tool)!, value) !== expected)

  assert.deepEqual(differ.slice(0, 3), [])
})

test('the text of a tool result content is read as _content_text reads it', () => {
  for (const [content, expected] of VALUES.content_text) assert.equal(contentText(content), expected)
})

test('the SDK process gets this process environment with memory and auto compact turned off', (t) => {
  const engine = campaignEngine(t)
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
  const engine = campaignEngine(t)
  const options = new AgentSdkReferee(engine, engine.paths, { env: {} }).options()
  const client = await mcpClient(t, options.mcpServers!.engine as McpSdkServerConfigWithInstance)

  const listed = await client.listTools()
  const moved = await client.callTool({ name: 'move', arguments: { to: 'hall' }, _meta: { 'claudecode/toolUseId': 't1' } })

  const python = new Map(VALUES.wire_schemas)
  assert.deepEqual(listed.tools.map((tool) => tool.name), [...ENGINE_TOOLS.map((tool) => tool.name), 'pass_time', 'set_time', 'ose-monster_action', 'ose-start_fight', 'ose-monster_hp'])
  assert.deepEqual(listed.tools.find((tool) => tool.name === 'judgment_call')!.inputSchema, python.get('judgment_call'))
  assert.equal(moved.isError, false)
  const textOut = (moved.content as { text: string }[])[0]!.text
  assert.ok(textOut.startsWith('{"events": [{"type": "area_revealed"'), textOut)
  assert.ok(textOut.endsWith('"map": "level-1", "area": "hall"}'), textOut)
})

test('the engine server answers an unknown tool, bad arguments and a refused tool with an error result', async (t) => {
  const engine = campaignEngine(t)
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
  const engine = campaignEngine(t)
  const referee = new AgentSdkReferee(engine, engine.paths, { env: { PATH: '/usr/bin', CLAUDECODE: '1', CLAUDE_CODE_ENTRYPOINT: 'cli' } })

  assert.deepEqual(referee.options().env, { PATH: '/usr/bin', DISABLE_AUTO_COMPACT: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' })
})
