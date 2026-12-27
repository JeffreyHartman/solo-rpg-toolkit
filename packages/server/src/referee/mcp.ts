/**
 * The in-process MCP server `engine` that gives the engine tools to the Agent SDK Referee. The SDK's own
 * `createSdkMcpServer` takes Zod shapes, so this server answers `tools/list` with the JSON Schema of each tool and
 * checks the arguments of `tools/call` against it.
 */
import type { McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { pyRepr } from '../python.ts'

type Schema = Record<string, unknown>

/** What a tool handler returns, as a handler of the Python SDK returns it: text content, and `isError` for a failure. */
export interface ToolReply {
  content: { type: 'text'; text: string }[]
  isError?: boolean
}

export interface WireTool {
  name: string
  description: string
  /** The JSON Schema that `tools/list` sends. */
  inputSchema: Schema
  /** `toolUseId` is the id of the call in the conversation, which its tool result block carries too. */
  handler: (args: Record<string, unknown>, toolUseId: string) => Promise<ToolReply>
}

/** The key of the tool use id in the `_meta` that the CLI sends with each `tools/call`. */
const TOOL_USE_ID = 'claudecode/toolUseId'

const servedTools = new WeakMap<object, WireTool[]>()

/** The tools of a server that `engineServer` made, for tests that call a handler as the CLI would. */
export function serverTools(server: object): WireTool[] {
  return servedTools.get(server) ?? []
}

/** The SDK server config of the MCP server `name` with `tools`, as `create_sdk_mcp_server` makes it. */
export function engineServer(name: string, tools: WireTool[]): McpSdkServerConfigWithInstance {
  const byName = new Map(tools.map((tool) => [tool.name, tool]))
  const instance = new McpServer({ name, version: '1.0.0' }, { capabilities: { tools: {} } })
  instance.server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: tools.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema as CallToolInput })),
  }))
  instance.server.setRequestHandler(CallToolRequestSchema, async ({ params }) =>
    runTool(byName, params.name, params.arguments ?? {}, params._meta?.[TOOL_USE_ID]))
  const config: McpSdkServerConfigWithInstance = { type: 'sdk', name, instance }
  servedTools.set(config, tools)
  return config
}

type CallToolInput = { type: 'object'; properties?: Record<string, object>; required?: string[] }

/**
 * Run the tool `name`, as `run_tool` of the Python SDK does: an unknown tool, invalid arguments, and an exception of
 * the handler each come back as an error result the model reads.
 */
export async function runTool(tools: Map<string, WireTool>, name: string, args: Record<string, unknown>, toolUseId: unknown): Promise<CallToolResult> {
  const tool = tools.get(name)
  if (tool === undefined) return errorResult(`Tool '${name}' not found`)
  if (typeof toolUseId !== 'string') return errorResult(`The call of '${name}' has no tool use id`)
  try {
    const invalid = validationError(tool.inputSchema, args)
    if (invalid !== null) return errorResult(`Input validation error: ${invalid}`)
    const reply = await tool.handler(args, toolUseId)
    return { content: reply.content, isError: reply.isError ?? false }
  } catch (caught) {
    return errorResult(caught instanceof Error ? caught.message : String(caught))
  }
}

function errorResult(message: string): CallToolResult {
  return { content: [{ type: 'text', text: message }], isError: true }
}

/**
 * The first problem of `value` by `schema`, or null. It checks the keywords that the engine tools use: `type`, `enum`,
 * `required`, `properties`, `additionalProperties` and `items`.
 */
export function validationError(schema: Schema, value: unknown): string | null {
  const types = schema.type === undefined ? [] : [schema.type].flat() as string[]
  if (types.length && !types.some((type) => isType(value, type))) {
    return `${pyRepr(value)} is not of type ${types.map((type) => pyRepr(type)).join(', ')}`
  }
  const choices = schema.enum as unknown[] | undefined
  if (choices !== undefined && !choices.includes(value)) return `${pyRepr(value)} is not one of ${pyRepr(choices)}`
  if (isObject(value)) return objectError(schema, value)
  if (Array.isArray(value) && schema.items !== undefined) return firstError(value.map((item) => [schema.items as Schema, item]))
  return null
}

function objectError(schema: Schema, value: Record<string, unknown>): string | null {
  const properties = (schema.properties ?? {}) as Record<string, Schema>
  const missing = ((schema.required ?? []) as string[]).find((name) => !Object.hasOwn(value, name))
  if (missing !== undefined) return `${pyRepr(missing)} is a required property`
  const extra = Object.keys(value).filter((name) => !Object.hasOwn(properties, name))
  if (schema.additionalProperties === false && extra.length) {
    const names = extra.map((name) => pyRepr(name)).join(', ')
    return `Additional properties are not allowed (${names} ${extra.length === 1 ? 'was' : 'were'} unexpected)`
  }
  const given = Object.entries(properties).filter(([name]) => Object.hasOwn(value, name))
  return firstError(given.map(([name, property]) => [property, value[name]]))
}

function firstError(checks: [Schema, unknown][]): string | null {
  for (const [schema, value] of checks) {
    const error = validationError(schema, value)
    if (error !== null) return error
  }
  return null
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isType(value: unknown, type: string): boolean {
  if (type === 'object') return isObject(value)
  if (type === 'array') return Array.isArray(value)
  if (type === 'string') return typeof value === 'string'
  if (type === 'integer') return typeof value === 'number' && Number.isInteger(value)
  if (type === 'number') return typeof value === 'number'
  if (type === 'boolean') return typeof value === 'boolean'
  if (type === 'null') return value === null
  return true
}
