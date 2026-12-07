/**
 * The in-process MCP server `engine` that gives the engine tools to the Agent SDK Referee, as `create_sdk_mcp_server`
 * and `tool` of the Python `claude_agent_sdk` build it. The TypeScript SDK's `createSdkMcpServer` takes Zod shapes, so
 * this server answers `tools/list` with the JSON Schema that the Python SDK sends, and checks the arguments of
 * `tools/call` with the messages of Python's `jsonschema`.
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
  handler: (args: Record<string, unknown>) => Promise<ToolReply>
}

/** The JSON Schema of each shorthand type name of the engine tools, as `_python_type_to_json_schema` gives it. */
const SHORTHAND: Record<string, Schema> = {
  str: { type: 'string' },
  int: { type: 'integer' },
  float: { type: 'number' },
  bool: { type: 'boolean' },
  dict: { type: 'object' },
  list: { type: 'array' },
  'list[str]': { type: 'array', items: { type: 'string' } },
}

/**
 * The JSON Schema of an engine tool's `inputSchema`, as `_build_input_schema` builds it: a schema with a string `type`
 * and `properties` stays as it is. Any other object maps each key to the schema of its shorthand type, and every key is
 * required. An unknown shorthand is a string, as in Python.
 */
export function wireSchema(declared: Schema): Schema {
  if (typeof declared.type === 'string' && Object.hasOwn(declared, 'properties')) return declared
  const properties: Record<string, Schema> = {}
  for (const [name, type] of Object.entries(declared)) {
    properties[name] = Object.hasOwn(SHORTHAND, type as string) ? SHORTHAND[type as string]! : { type: 'string' }
  }
  return { type: 'object', properties, required: Object.keys(properties) }
}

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
  instance.server.setRequestHandler(CallToolRequestSchema, async (request) => runTool(byName, request.params.name, request.params.arguments ?? {}))
  const config: McpSdkServerConfigWithInstance = { type: 'sdk', name, instance }
  servedTools.set(config, tools)
  return config
}

type CallToolInput = { type: 'object'; properties?: Record<string, object>; required?: string[] }

/**
 * Run the tool `name`, as `run_tool` of the Python SDK does: an unknown tool, invalid arguments, and an exception of
 * the handler each come back as an error result the model reads.
 */
export async function runTool(tools: Map<string, WireTool>, name: string, args: Record<string, unknown>): Promise<CallToolResult> {
  const tool = tools.get(name)
  if (tool === undefined) return errorResult(`Tool '${name}' not found`)
  try {
    const invalid = validationError(tool.inputSchema, args)
    if (invalid !== null) return errorResult(`Input validation error: ${invalid}`)
    const reply = await tool.handler(args)
    return { content: reply.content, isError: reply.isError ?? false }
  } catch (caught) {
    return errorResult(caught instanceof Error ? caught.message : String(caught))
  }
}

function errorResult(message: string): CallToolResult {
  return { content: [{ type: 'text', text: message }], isError: true }
}

interface SchemaError {
  depth: number
  message: string
}

/**
 * The message of `jsonschema.validate(value, schema)` for a value that fails, or null. Of the errors, `best_match`
 * picks the first one with the shortest path. This checks the keywords that the engine tools use: `type`,
 * `properties`, `required`, `items`, `enum` and `additionalProperties`.
 */
export function validationError(schema: Schema, value: unknown): string | null {
  const errors: SchemaError[] = []
  collect(schema, value, 0, errors)
  if (errors.length === 0) return null
  const shortest = Math.min(...errors.map((e) => e.depth))
  return errors.find((e) => e.depth === shortest)!.message
}

function collect(schema: Schema, value: unknown, depth: number, errors: SchemaError[]): void {
  for (const [keyword, rule] of Object.entries(schema)) {
    if (keyword === 'type') {
      const types = Array.isArray(rule) ? (rule as string[]) : [rule as string]
      if (!types.some((type) => isType(value, type))) {
        errors.push({ depth, message: `${pyRepr(value)} is not of type ${types.map((type) => pyRepr(type)).join(', ')}` })
      }
    } else if (keyword === 'properties' && isObject(value)) {
      for (const [name, sub] of Object.entries(rule as Record<string, Schema>)) {
        if (Object.hasOwn(value, name)) collect(sub, value[name], depth + 1, errors)
      }
    } else if (keyword === 'required' && isObject(value)) {
      for (const name of rule as string[]) {
        if (!Object.hasOwn(value, name)) errors.push({ depth, message: `${pyRepr(name)} is a required property` })
      }
    } else if (keyword === 'items' && Array.isArray(value)) {
      for (const item of value) collect(rule as Schema, item, depth + 1, errors)
    } else if (keyword === 'enum' && !(rule as unknown[]).some((choice) => jsonEqual(choice, value))) {
      errors.push({ depth, message: `${pyRepr(value)} is not one of ${pyRepr(rule)}` })
    } else if (keyword === 'additionalProperties' && rule === false && isObject(value)) {
      const known = Object.keys(schema.properties ?? {})
      const extra = Object.keys(value).filter((name) => !known.includes(name))
      if (extra.length > 0) {
        const names = extra.map((name) => pyRepr(name)).join(', ')
        errors.push({ depth, message: `Additional properties are not allowed (${names} ${extra.length === 1 ? 'was' : 'were'} unexpected)` })
      }
    }
  }
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The type check of `jsonschema`'s Draft 2020-12 checker. A bool is no number, and a whole float is an integer. */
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

function jsonEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}
