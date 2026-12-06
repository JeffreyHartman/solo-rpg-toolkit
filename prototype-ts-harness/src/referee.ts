/**
 * The Referee on the TypeScript Agent SDK, with the options of ADR 0002 and one engine tool, `move`.
 * The slice runs one turn; it has no saved conversation, no digest and no streaming to the browser.
 */
import { realpathSync } from 'node:fs'
import { dirname, resolve, sep } from 'node:path'
import { createSdkMcpServer, query, tool, type HookCallback, type Options, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import type { CampaignPaths } from './campaign.ts'
import { type Engine, REFEREE, REFEREE_DEFAULTS } from './engine.ts'
import { HarnessError } from './errors.ts'
import { activeMapId, partyArea } from './mapstate.ts'
import type { Event } from './state.ts'

export const FILE_TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep']
export const ENGINE_TOOL_PREFIX = 'mcp__engine__'

export class RefereeConfigError extends HarnessError {}

const SYSTEM_PROMPT = `You are the Referee of a solo tabletop RPG campaign. One player plays the party.
- The engine owns all mechanical state. Change the party's position only with the \`mcp__engine__move\` tool.
- Narrate in second person, in one or two short paragraphs, after the last tool call.
- Your working directory is the campaign vault. You have no shell and no web.`

/** The `move` engine tool: a step to a connected area, or a link out of the party area, run as the Referee. */
function moveTool(engine: Engine, events: Event[]) {
  return tool(
    'move',
    'Move the party: a step to a connected area of the active map, or through a link out of the party area. Returns the events.',
    {
      to: z.string().optional().describe('A connected area of the active map, by area id.'),
      link: z.string().optional().describe('A link out of the party area, by link id. Give `to` or `link`, not both.'),
      connection: z.string().optional().describe('With `to`: the connection to take, by id, when two join the same areas.'),
    },
    async (args) => {
      const command = args.link ? { type: 'move', link: args.link } : { type: 'move', to: args.to, ...(args.connection ? { connection: args.connection } : {}) }
      try {
        const done = engine.act(command, REFEREE)
        events.push(...done)
        const state = engine.state()
        const output = { events: done, map: activeMapId(state), area: partyArea(state) }
        return { content: [{ type: 'text', text: JSON.stringify(output) }] }
      } catch (error) {
        if (!(error instanceof HarnessError)) throw error
        return { content: [{ type: 'text', text: error.message }], isError: true }
      }
    },
  )
}

/**
 * The reason to deny a file tool call, or null to allow it: the path must resolve inside the vault or the referee
 * folder, and a write must not touch `State.md` or `Sessions/Raw/`. A short port of `referee/guard.py`.
 */
export function guardReason(paths: CampaignPaths, toolName: string, input: Record<string, unknown>): string | null {
  if (toolName.startsWith(ENGINE_TOOL_PREFIX)) return null
  if (!FILE_TOOLS.includes(toolName)) return `The Referee has no ${toolName} tool.`
  const raw = toolName === 'Glob' || toolName === 'Grep' ? (input.path ?? paths.vault) : input.file_path
  if (typeof raw !== 'string' || !raw) return `${toolName} needs a path.`
  const pattern = input.pattern ?? input.glob
  if (typeof pattern === 'string' && pattern.split(/[\\/]/).includes('..')) return 'The Referee can reach only the vault and the referee folder.'
  const target = resolveLoose(resolve(paths.vault, raw))
  const inside = (folder: string) => target === folder || target.startsWith(folder + sep)
  const vault = resolveLoose(paths.vault)
  if (!inside(vault) && !inside(resolveLoose(paths.referee))) return 'The Referee can reach only the vault and the referee folder.'
  const engineWritten = target === resolve(vault, 'State.md') || inside(resolve(vault, 'Sessions', 'Raw'))
  if ((toolName === 'Write' || toolName === 'Edit') && engineWritten) return 'The engine writes this file; read it, but do not change it.'
  return null
}

/** `realpath` of `path`, or of its nearest existing parent with the rest appended, for a file that a Write will make. */
function resolveLoose(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    const parent = dirname(path)
    return parent === path ? path : resolve(resolveLoose(parent), path.slice(parent.length + 1))
  }
}

export function refereeOptions(engine: Engine, events: Event[]): Options {
  const paths = engine.paths
  const guard: HookCallback = async (input) => {
    if (input.hook_event_name !== 'PreToolUse') return {}
    const reason = guardReason(paths, input.tool_name, (input.tool_input ?? {}) as Record<string, unknown>)
    if (reason === null) return {}
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }
  }
  const settings = engine.settings().referee
  return {
    systemPrompt: SYSTEM_PROMPT,
    settingSources: [],
    // The TypeScript SDK replaces the whole environment with `env`; the Python SDK adds `env` to it.
    env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1', DISABLE_AUTO_COMPACT: '1' },
    tools: FILE_TOOLS,
    allowedTools: [`${ENGINE_TOOL_PREFIX}move`],
    mcpServers: { engine: createSdkMcpServer({ name: 'engine', tools: [moveTool(engine, events)] }) },
    strictMcpConfig: true,
    cwd: paths.vault,
    additionalDirectories: [paths.referee],
    permissionMode: 'acceptEdits',
    hooks: { PreToolUse: [{ hooks: [guard] }] },
    canUseTool: async (toolName) => ({ behavior: 'deny', message: `The harness allows no permission prompts (${toolName}).` }),
    model: settings.model ?? REFEREE_DEFAULTS.model,
    effort: settings.effort ?? REFEREE_DEFAULTS.effort,
    includePartialMessages: true,
  }
}

export interface TurnResult {
  narration: string
  events: Event[]
  memoryFiles: { path: string; type: string; tokens: number }[]
  tools: string[]
}

/** Run one Referee turn on `input`. Throws `RefereeConfigError`, before the turn runs, if the session loaded a memory file. */
export async function runTurn(engine: Engine, input: string): Promise<TurnResult> {
  const events: Event[] = []
  let release: () => void = () => {}
  const released = new Promise<void>((r) => (release = r))
  async function* prompt(): AsyncGenerator<SDKUserMessage> {
    await released
    yield { type: 'user', message: { role: 'user', content: input }, parent_tool_use_id: null }
  }
  const turn = query({ prompt: prompt(), options: refereeOptions(engine, events) })
  const usage = await turn.getContextUsage()
  if (usage.memoryFiles.length) {
    turn.close()
    throw new RefereeConfigError(`the Referee session loaded memory files: ${usage.memoryFiles.map((m) => m.path).join(', ')}`)
  }
  release()
  let narration = ''
  const tools: string[] = []
  for await (const message of turn) {
    if (message.type === 'assistant') {
      for (const block of message.message.content) {
        if (block.type === 'tool_use') {
          tools.push(block.name)
          narration = ''
        } else if (block.type === 'text') {
          narration += block.text
        }
      }
    }
    if (message.type === 'result') break
  }
  turn.close()
  return { narration: narration.trim(), events, memoryFiles: usage.memoryFiles, tools }
}
