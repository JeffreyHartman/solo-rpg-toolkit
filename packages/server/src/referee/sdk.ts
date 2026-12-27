/**
 * `AgentSdkReferee`, ported from `referee/sdk.py`: the Referee on the Claude Agent SDK, signed in with the player's
 * plan. The options follow ADR 0002. The SDK version is pinned in `package.json`. On every upgrade, check that
 * `memoryFiles` in the context usage is still empty.
 */
import { query, type Options, type Query, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, statSync } from 'node:fs'

import type { CampaignPaths } from '../campaign.ts'
import type { Citation } from '@solo-rpg/shared/protocol'
import type { Engine } from '../engine.ts'
import { HarnessError } from '../errors.ts'
import { HIDDEN_MARK } from '../playerview.ts'
import { pyDumps, pyReadTextStrict, pyStr, type PyValue, pyPath } from '../python.ts'
import { isOpen } from '../sessions.ts'
import { REFEREE_DEFAULTS } from '../settings.ts'
import { contextPart, promptParts, sessionOpening, turnPrompt, type ContextPart, type Referee, type TurnKind } from './base.ts'
import { done, notice, text, toolResult, toolStart, type RefereeEvent } from './events.ts'
import { ENGINE_TOOL_PREFIX, FILE_TOOLS } from './guard.ts'
import { engineServer, wireSchema, type ToolReply, type WireTool } from './mcp.ts'
import { Conversations } from './conversations.ts'
import { RefereeTools, turnState, type EngineTool, type ToolOutcome } from './tools.ts'

/** The Agent SDK Referee session loaded something the Referee must not have. */
export class RefereeConfigError extends HarnessError {}

/** `close` ran while the Referee connected a conversation, so the turn does not send its prompt. */
export class RefereeClosedError extends HarnessError {}

/** The CLI process of the Referee ended in the middle of a response. */
export class RefereeProcessError extends HarnessError {}

/** The SDK reported that a compact failed. */
export class CompactError extends HarnessError {}

/** A saved Referee conversation has no file to resume from. */
export class ConversationMissingError extends HarnessError {}

/**
 * The variables that a parent Claude Code session sets. The Python SDK removed `CLAUDECODE` and set its own entry
 * point, and the TypeScript SDK sets `sdk-ts` only when no entry point is inherited.
 */
const INHERITED_MARKERS = new Set(['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT'])

export const LOGIN_EXPIRED =
  "The Referee's Claude login expired. Run `claude` once in a terminal to renew it, then send your message again."

export const LOGIN_EXPIRED_MID_TURN =
  "The Referee's Claude login expired partway through the turn. The engine kept what already happened. " +
  'Run `claude` once in a terminal to renew the login, then continue.'

/** What the context usage of a connection gives: the tokens in the conversation, and the memory files it loaded. */
export interface ContextUsage {
  totalTokens?: number
  memoryFiles?: unknown[]
}

/**
 * The connection to one Referee conversation, with the methods of the Python SDK's `ClaudeSDKClient` that the Referee
 * calls. `receiveResponse` yields the messages of one prompt, up to and with its result message.
 */
export interface RefereeClient {
  connect(): Promise<void>
  query(prompt: string): Promise<void>
  receiveResponse(): AsyncIterable<SDKMessage>
  disconnect(): Promise<void>
  setModel(model: string): Promise<void>
  getContextUsage(): Promise<ContextUsage>
}

export type ClientFactory = (options: Options) => RefereeClient

/** The base rules of the Referee's system prompt, with the folder of its secret notes. */
export function basePrompt(referee: string): string {
  return `You are the Referee of a solo tabletop RPG campaign. One player plays the party.

- Speak as a game master at the table, never as an agent describing its own work. Narrate in second person, in two to four short paragraphs, then stop and let the player act. Do not write "I searched" or "I checked your pack".
- When you must say something about the harness itself, such as a tool you lack or a rule the engine cannot run, call \`mcp__engine__out_of_character_note\`. In a turn of play the player sees it collapsed. Keep it out of narration.
- The player may send an out-of-character message, about the game and not an action of the character. When it states an interpretation, for example of a meaning roll, take that interpretation as a fact of the fiction and do not roll again.
- The engine owns all mechanical state and every die roll. Never invent a die result, a damage number, an HP change, or a position change. Change mechanical state only with the \`mcp__engine__*\` tools.
- Run the world as a human game master would. When the outcome is obvious, decide and act with no roll: a cornered goblin attacks, a shopkeeper sells a torch, a frightened NPC runs. When the outcome is uncertain, use a procedure if one fits, so the dice give the result weight. When the outcome is uncertain and no procedure fits, change the state with \`mcp__engine__edit\` (items, a lit torch or lantern, HP, maximum HP, the AC modifier, conditions); for HP pass dice such as -1d6 and the engine rolls them. A missing procedure never stops play. This covers the world only: the player's own choices for their character stay with the player.
- Every edit needs a one-line reason; the player sees it on the mechanics card and can dispute it.
- When the player's free text needs a roll, call \`mcp__engine__propose\` with a procedure, its inputs, and a one-line reason. The \`mcp__engine__state\` tool lists the procedures and their inputs. Pass a \`target\` input only when no data gives the target number; the engine refuses one that data gives. A Confirm proposal waits for the player, so call \`mcp__engine__propose\` first, with no narration before it, and end your turn after the call with no text. Narrate the result in the turn after the player answers.
- The player sees the mechanics cards. Do not restate what a mechanics card already shows, for example "the wandering check came up empty".
- Never tell the player a monster's hit points or any other number that the player's character cannot see. Describe the wound instead.
- When a decision is a judgment call (the rules leave it open, and the player may want to decide), call \`mcp__engine__judgment_call\` with a category from \`mcp__engine__state\`, the question, your suggested answer, and the reason. When the player owns the category, a card waits for the answer: end your turn. When the Referee owns it, the result holds the decision, which you then narrate.
- Make a new map with \`mcp__engine__make_map\` and put the party on it with \`mcp__engine__place_party\`. A staircase or an entrance between two maps is a link, a one-way way out of an area to an area of another map; give the return its own link, and the party takes a link with \`mcp__engine__move\`. Give maps variety: caves, towns, ships and wilds, with irregular shapes, terrain, features, and labeled connections such as "rope bridge", not rows of plain rooms. Areas that touch are open to each other. A wall between two areas needs a gap, with a door connection across it. Areas do not overlap, so a bridge cuts a river into two areas. An area with no connection, such as a chasm, never holds the party; it becomes known when an area that touches it becomes explored. When the world changes a map after you made it, call \`mcp__engine__set_map\`: a rumor makes an area known, a door slams or locks, a tunnel collapses and a link goes away, or a link with no target gets the map you made for it.
- When you add monsters or an NPC to the world yourself, place a token with \`mcp__engine__token\`, and move or remove it as the world changes. One monster token stands for one group, with a label such as "3 goblins". An NPC token's ref is the name of its record. An encounter procedure places its own monster tokens.
- When the player asks to stop for now, call \`mcp__engine__end_session\` and end your turn. The harness then asks you to write the session note.
- Each player message starts with a fresh <state> snapshot from the engine. Trust it over anything you remember.
- Before a tool call, write at most one short status line, or nothing. Write the narration after the last tool call.
- Your working directory is the campaign vault, an Obsidian folder of markdown records with YAML frontmatter and [[wikilinks]]. Read records to learn the story, and write records for new NPCs, places, threads, and clues.
- The engine writes \`State.md\` and everything in \`Sessions/Raw/\`. Read them, but never write or edit them.
- Keep secrets the player must not see yet (unfound traps, hidden plans) in the referee folder: ${referee}
- The engine writes the Referee log of each session in the referee folder, \`logs/Session NNN.md\`: one line for each hidden event, which the raw log leaves out. Open it only when the story needs an earlier hidden event again, and never write or edit it.
- A line that ends with "${HIDDEN_MARK}", and whatever the state marks as hidden, is a secret until the party finds it. Keep it out of all that the player reads: narration, out-of-character answers and notes, the questions and reasons on cards, every record in the vault, and the session note. Give no hint of it. When the player asks what is hidden, or whether anything is, say only what the party has found, in the words that you would use if nothing were hidden.
- You can reach only the vault and the referee folder. You have no shell and no web.
`
}

/** The rule index part of the system prompt. */
function rulesPrompt(example: string, lines: string): string {
  return `The rule index lists the rules that you can cite, by key. Read a rule with \`mcp__engine__read_rule\` before you rule on it. When narration rests on a rule, link it as [[rule:<key>]], for example [[rule:${example}]]; the player sees a link that opens the rule. Use only keys from this list:
${lines}`
}

export class AgentSdkReferee implements Referee {
  private readonly tools: RefereeTools
  private readonly conversations: Conversations
  private model: string
  private effort: string
  private readonly clientFactory: ClientFactory
  private readonly env: Readonly<Record<string, string | undefined>>
  private client: RefereeClient | null = null
  private closes = 0
  private readonly denied = new Map<string, string>()
  private readonly outcomes = new Map<string, (ToolOutcome | HarnessError)[]>()
  private readonly started = new Map<string, string>()
  private readonly labels = new Map<string, string>()
  private fresh = true
  private conversation = ''
  private pendingNotice: string | null = null
  private turnContextParts: ContextPart[] = []
  private systemPromptText = ''

  /**
   * `env` is the environment of the SDK's CLI process, with the memory and compact variables added and the markers of
   * a parent Claude Code session removed. The SDK replaces the process environment with the `env` option, so the entry
   * point passes in its own environment, which the Python SDK merges.
   */
  constructor(
    engine: Engine,
    paths: CampaignPaths,
    options: { env: Readonly<Record<string, string | undefined>>; model?: string; effort?: string; clientFactory?: ClientFactory },
  ) {
    mkdirSync(paths.vault, { recursive: true })
    mkdirSync(paths.referee, { recursive: true })
    this.tools = new RefereeTools(engine, paths)
    this.conversations = new Conversations(paths)
    this.model = options.model ?? REFEREE_DEFAULTS.model
    this.effort = options.effort ?? REFEREE_DEFAULTS.effort
    this.clientFactory = options.clientFactory ?? ((sdkOptions) => new SdkClient(sdkOptions))
    this.env = options.env
  }

  /** The SDK options of a conversation: it resumes the saved conversation `resume`, or starts a new one. */
  options(resume: string | null = null): Options {
    const server = engineServer('engine', this.tools.engineToolList.map((tool) => this.mcpTool(tool)))
    const paths = this.tools.paths
    const env: Record<string, string | undefined> = {}
    for (const [name, value] of Object.entries(this.env)) {
      if (!INHERITED_MARKERS.has(name)) env[name] = value
    }
    env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = '1'
    env.DISABLE_AUTO_COMPACT = '1'
    return {
      systemPrompt: systemPrompt(this.tools.guides, paths, this.tools.engine.ruleCitations()),
      settingSources: [],
      env,
      tools: [...FILE_TOOLS],
      allowedTools: this.tools.engineToolNames,
      mcpServers: { engine: server },
      strictMcpConfig: true,
      cwd: paths.vault,
      additionalDirectories: [paths.referee],
      permissionMode: 'acceptEdits',
      hooks: { PreToolUse: [{ hooks: [(input, toolUseId) => Promise.resolve(this.preToolUse(input as unknown as HookInput, toolUseId))] }] },
      canUseTool: denyAll,
      model: this.model,
      effort: this.effort as Options['effort'],
      includePartialMessages: true,
      ...(resume === null ? { sessionId: randomUUID() } : { resume }),
      sessionStore: this.conversations,
      sessionStoreFlush: 'eager',
    }
  }

  /** Run one turn. A write-up closes the session's conversation, which the next turn resumes, and its own one at the end. */
  async *turn(playerInput: string, digest: string | null = null, kind: TurnKind = 'play'): AsyncGenerator<RefereeEvent> {
    if (kind !== 'write-up') {
      yield* this.run(playerInput, digest, kind)
      return
    }
    await this.close()
    try {
      yield* this.run(playerInput, digest, kind)
    } finally {
      await this.close()
    }
  }

  /**
   * Run one turn on the open conversation, or on the one that `connect` opens. A turn that fails its login before any
   * tool ran is sent once more on a new connection. On resume the SDK copies the login without its refresh token, so the
   * copied access token expires after about an hour. A new connection copies the current login again. The CLI saves the
   * prompt of the failed attempt to the conversation, so the retry first drops what that attempt saved.
   */
  private async *run(playerInput: string, digest: string | null, kind: TurnKind): AsyncGenerator<RefereeEvent> {
    this.tools.turn = kind
    let opening: string | null = null
    let resume = kind !== 'write-up'
    for (const retry of [false, true]) {
      const client = await this.connect(resume)
      if (this.pendingNotice !== null) {
        yield notice(this.pendingNotice)
        this.pendingNotice = null
      }
      const snapshot = turnState(this.tools.engine, kind)
      const fresh = this.fresh
      if (fresh || opening !== null) opening = sessionOpening(this.tools.paths, snapshot.session)
      this.fresh = false
      this.turnContextParts = promptParts(playerInput, snapshot, opening, this.systemPromptText, digest)
      const conversation = this.conversation
      if (fresh && kind !== 'write-up') this.conversations.begin(snapshot.session, conversation)
      const saved = this.conversations.length(conversation)
      await client.query(turnPrompt(playerInput, snapshot, opening, digest))
      let toolRan = false
      let loginFailed = false
      for await (const message of client.receiveResponse()) {
        if (message.type === 'assistant' && message.error === 'authentication_failed') loginFailed = true
        if (loginFailed && message.type === 'result') continue
        for (const event of this.translate(message)) {
          toolRan ||= event.type === 'tool_start'
          yield event
        }
      }
      if (!loginFailed) return
      if (toolRan) {
        yield done(LOGIN_EXPIRED_MID_TURN)
        return
      }
      if (retry) {
        yield done(LOGIN_EXPIRED)
        return
      }
      await this.close()
      this.conversations.rewind(conversation, saved)
      resume = !fresh
    }
  }

  async close(): Promise<void> {
    this.closes += 1
    if (this.client !== null) {
      await this.client.disconnect()
      this.client = null
    }
  }

  /**
   * End the conversation. The next turn connects a new one, which opens from the vault. The next session is not open
   * yet, so the next connect does not resume.
   */
  newSession(): Promise<void> {
    return this.close()
  }

  async setModel(model: string): Promise<void> {
    this.model = model
    if (this.client !== null) await this.client.setModel(model)
  }

  async setEffort(effort: string): Promise<void> {
    this.effort = effort
    if (this.client !== null) await this.command(`/effort ${effort}`)
  }

  async compact(): Promise<void> {
    if (this.client === null) return
    for (const reply of await this.command('/compact')) {
      if (reply.type === 'system' && reply.subtype === 'status' && reply.compact_result === 'failed') {
        throw new CompactError(reply.compact_error ?? 'the SDK gave no reason')
      }
    }
  }

  /** Tokens in the open conversation, or null before the first turn of a session. */
  async contextUsage(): Promise<number | null> {
    if (this.client === null) return null
    return (await this.client.getContextUsage()).totalTokens ?? null
  }

  turnContext(): ContextPart[] {
    return [...this.turnContextParts]
  }

  /** Send `slashCommand` and return every reply to it, so that none is left for the next turn. */
  private async command(slashCommand: string): Promise<SDKMessage[]> {
    await this.client!.query(slashCommand)
    const replies: SDKMessage[] = []
    for await (const reply of this.client!.receiveResponse()) replies.push(reply)
    return replies
  }

  /**
   * Connect the conversation: the saved one if `resumeSaved` and the current session is open, else a new one. A resume
   * that fails leaves a notice for the turn and connects a new conversation.
   */
  private async connect(resumeSaved: boolean): Promise<RefereeClient> {
    if (this.client === null) {
      const session = this.tools.engine.state().session
      const resumable = resumeSaved && isOpen(this.tools.paths, session)
      const resume = resumable ? this.conversations.of(session) : null
      if (resume !== null) {
        try {
          this.client = await this.open(resume)
        } catch (caught) {
          if (caught instanceof RefereeConfigError || caught instanceof RefereeClosedError) throw caught
          // Any failed resume falls back to a new conversation.
          this.pendingNotice =
            `The Referee could not resume its conversation of session ${session} (${errorText(caught)}). ` +
            'A new conversation starts, and the Referee reads the vault again.'
        }
      }
      this.client ??= await this.open(null)
    }
    return this.client
  }

  private async open(resume: string | null): Promise<RefereeClient> {
    if (resume !== null && !this.conversations.has(resume)) throw new ConversationMissingError('its saved file is missing')
    const options = this.options(resume)
    this.systemPromptText = options.systemPrompt as string
    const client = this.clientFactory(options)
    const closes = this.closes
    await client.connect()
    await this.disconnectIfClosed(client, closes)
    const usage = await client.getContextUsage()
    await this.disconnectIfClosed(client, closes)
    const loaded = usage.memoryFiles ?? []
    if (loaded.length > 0) {
      await client.disconnect()
      const names = loaded.map((m) => (isDict(m) ? pyStr(Object.hasOwn(m, 'path') ? m.path : m) : pyStr(m))).join(', ')
      throw new RefereeConfigError(`the Referee session loaded memory files: ${names}`)
    }
    this.fresh = resume === null
    this.conversation = resume ?? options.sessionId!
    return client
  }

  /** Disconnect `client` and throw if `close` ran after the count of closes was `closes`. */
  private async disconnectIfClosed(client: RefereeClient, closes: number): Promise<void> {
    if (this.closes === closes) return
    await client.disconnect()
    throw new RefereeClosedError('the Referee closed while it connected')
  }

  private translate(message: SDKMessage): RefereeEvent[] {
    if (message.type === 'stream_event') {
      const event = message.event
      if (isTopLevel(message) && event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
        return [text(event.delta.text)]
      }
    } else if (message.type === 'assistant') {
      if (!isTopLevel(message)) return []
      const started: RefereeEvent[] = []
      for (const block of message.message.content) {
        if (block.type !== 'tool_use') continue
        const input = block.input as Record<string, unknown>
        this.started.set(block.id, block.name)
        const label = this.tools.label(block.name, input)
        this.labels.set(block.id, label)
        started.push(toolStart(block.id, block.name, input, label))
      }
      return started
    } else if (message.type === 'user' && Array.isArray(message.message.content)) {
      const results = message.message.content.filter((block) => block.type === 'tool_result') as ToolResultBlock[]
      return results.map((block) => this.toolResultEvent(block))
    } else if (message.type === 'result') {
      const result = 'result' in message ? message.result : ''
      return [done(message.is_error ? result || 'the Referee turn failed' : undefined)]
    }
    return []
  }

  private toolResultEvent(block: ToolResultBlock): RefereeEvent {
    const toolUseId = block.tool_use_id
    const toolName = this.started.get(toolUseId) ?? ''
    this.started.delete(toolUseId)
    const label = this.labels.get(toolUseId) ?? toolName
    this.labels.delete(toolUseId)
    this.turnContextParts.push(contextPart(label, contentText(block.content)))
    const reason = this.denied.get(toolUseId)
    if (reason !== undefined) {
      this.denied.delete(toolUseId)
      return toolResult(toolUseId, toolName, { ok: false, denied: true, error: reason })
    }
    const queued = this.outcomes.get(toolName) ?? []
    if (toolName.startsWith(ENGINE_TOOL_PREFIX) && queued.length > 0) {
      const outcome = queued.shift()!
      if (outcome instanceof HarnessError) return toolResult(toolUseId, toolName, { ok: false, error: outcome.message })
      return toolResult(toolUseId, toolName, { ok: true, output: outcome.output, events: outcome.events })
    }
    const isError = block.is_error === true
    return toolResult(toolUseId, toolName, { ok: !isError, ...(isError ? { error: contentText(block.content) } : {}) })
  }

  private mcpTool(engineTool: EngineTool): WireTool {
    const fullName = ENGINE_TOOL_PREFIX + engineTool.name
    const handler = (args: Record<string, unknown>): Promise<ToolReply> => {
      let outcome: ToolOutcome
      try {
        outcome = this.tools.runEngine(fullName, args)
      } catch (caught) {
        if (!(caught instanceof HarnessError)) throw caught
        // The tool result block does not carry this text back, so keep it for `toolResultEvent`.
        this.queue(fullName, caught)
        return Promise.resolve({ content: [{ type: 'text', text: caught.message }], isError: true })
      }
      this.queue(fullName, outcome)
      return Promise.resolve({ content: [{ type: 'text', text: pyDumps(outcome.output as PyValue) }] })
    }
    return { name: engineTool.name, description: engineTool.description, inputSchema: wireSchema(engineTool.inputSchema), handler }
  }

  private queue(fullName: string, outcome: ToolOutcome | HarnessError): void {
    const queued = this.outcomes.get(fullName)
    if (queued === undefined) this.outcomes.set(fullName, [outcome])
    else queued.push(outcome)
  }

  private preToolUse(input: HookInput, toolUseId: string | undefined): HookReply {
    const toolInput = input.tool_input
    let reason: string | null
    try {
      reason = this.tools.denial(input.tool_name, truthyInput(toolInput) ? (toolInput as Record<string, unknown>) : {})
    } catch (caught) {
      reason = `The harness could not check this call: ${errorText(caught)}`
    }
    if (reason === null) return {}
    if (toolUseId) this.denied.set(toolUseId, reason)
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }
  }
}

interface ToolResultBlock {
  tool_use_id: string
  content?: unknown
  is_error?: boolean
}

interface HookInput {
  tool_name: string
  tool_input?: unknown
}

type HookReply = {
  hookSpecificOutput?: { hookEventName: 'PreToolUse'; permissionDecision: 'deny'; permissionDecisionReason: string }
}

/** `tool_input or {}`: an input that Python reads as false gives the guard an empty dict. */
function truthyInput(value: unknown): boolean {
  return typeof value === 'object' && value !== null && Object.keys(value).length > 0
}

/** Whether the Referee itself, not a subagent, sent `message`. The Python SDK reads a missing id as None. */
function isTopLevel(message: { parent_tool_use_id?: string | null }): boolean {
  return (message.parent_tool_use_id ?? null) === null
}

function isDict(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function errorText(caught: unknown): string {
  return caught instanceof Error ? caught.message : pyStr(caught)
}

const denyAll: NonNullable<Options['canUseTool']> = (toolName) =>
  Promise.resolve({ behavior: 'deny', message: `The harness allows no permission prompts (${toolName}).` })

/** The part of the system prompt that lists the key and the title of each rule in `citations`, or `''`. */
export function ruleIndexPrompt(citations: Readonly<Record<string, Citation>>): string {
  const keys = Object.keys(citations)
  if (keys.length === 0) return ''
  const lines = keys.map((key) => {
    const cite = citations[key]!
    const pages = cite.pages
    const where = pages === null || pages === undefined ? 'no page' : `${pages.includes('-') ? 'pp.' : 'p.'} ${pages}`
    return `- ${key}: ${cite.section} (${cite.book}, ${where})`
  })
  return rulesPrompt(keys[0]!, lines.join('\n'))
}

/**
 * The Referee's system prompt: the base rules, the rule index of `citations`, each plugin's Referee guide, then the
 * vault's conventions note. The conventions note is read when the conversation opens, so the owner's edits apply from
 * the next conversation.
 */
export function systemPrompt(guides: readonly string[], paths: CampaignPaths, citations: Readonly<Record<string, Citation>> = {}): string {
  const conventions = pyPath(paths.vault, 'Conventions.md')
  const notes = isFile(conventions) ? [pyReadTextStrict(conventions)] : []
  const index = ruleIndexPrompt(citations)
  return [basePrompt(paths.referee), ...(index ? [index] : []), ...guides, ...notes].join('\n\n')
}

function isFile(path: string): boolean {
  return existsSync(path) && statSync(path).isFile()
}

/** The text of a tool result's content, as `_content_text` reads it: a string, or the text parts joined with a space. */
export function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .filter((part): part is Record<string, unknown> => typeof part === 'object' && part !== null && !Array.isArray(part))
      .map((part) => pyStr(Object.hasOwn(part, 'text') ? part.text : ''))
      .join(' ')
  }
  return ''
}

/**
 * An `AgentSdkReferee` connection on the real SDK: one `query` in streaming input mode, whose prompts come from
 * `query`. Its control requests answer `setModel` and `getContextUsage`.
 */
export class SdkClient implements RefereeClient {
  private readonly options: Options
  private readonly start: typeof query
  private readonly input = new PromptQueue()
  private running: Query | null = null
  private messages: AsyncIterator<SDKMessage> | null = null

  /** `start` is the SDK's `query`. Tests pass a fake. */
  constructor(options: Options, start: typeof query = query) {
    this.options = options
    this.start = start
  }

  async connect(): Promise<void> {
    this.running = withoutShadowWarning(() => this.start({ prompt: this.input, options: this.options }))
    this.messages = this.running[Symbol.asyncIterator]()
    await this.running.initializationResult()
  }

  query(prompt: string): Promise<void> {
    this.input.push({ type: 'user', message: { role: 'user', content: prompt }, parent_tool_use_id: null })
    return Promise.resolve()
  }

  async *receiveResponse(): AsyncGenerator<SDKMessage> {
    for (;;) {
      const next = await this.messages!.next()
      if (next.done) throw new RefereeProcessError('the Referee process ended before the turn finished')
      yield next.value
      if (next.value.type === 'result') return
    }
  }

  /** End the input and wait for the SDK's cleanup, which flushes the saved conversation and waits for the process. */
  async disconnect(): Promise<void> {
    this.input.end()
    const running = this.running
    this.running = null
    await running?.return(undefined)
  }

  setModel(model: string): Promise<void> {
    return this.running!.setModel(model)
  }

  getContextUsage(): Promise<ContextUsage> {
    return this.running!.getContextUsage()
  }
}

const SHADOWED = 'CLAUDE_SDK_CAN_USE_TOOL_SHADOWED'

/**
 * Run `start` with the SDK's warning that `canUseTool` is not called for the allowed engine tools dropped, as the
 * Python Referee ignores `CanUseToolShadowedWarning`. The engine tools skip `canUseTool` on purpose: the PreToolUse
 * hook gates every call. `query` emits the warning while it reads its options.
 */
export function withoutShadowWarning<T>(start: () => T): T {
  const emit = process.emitWarning.bind(process)
  const original: unknown = Reflect.get(process, 'emitWarning')
  process.emitWarning = ((warning: string | Error, options?: unknown, ...rest: unknown[]) => {
    if (typeof options === 'object' && options !== null && (options as { code?: unknown }).code === SHADOWED) return
    ;(emit as (...args: unknown[]) => void)(warning, options, ...rest)
  })
  try {
    return start()
  } finally {
    Reflect.set(process, 'emitWarning', original)
  }
}

/** The prompts of a streaming input `query`: each `push` gives the SDK one user message, and `end` ends the input. */
class PromptQueue implements AsyncIterable<SDKUserMessage> {
  private readonly waiting: SDKUserMessage[] = []
  private wake: (() => void) | null = null
  private ended = false

  push(message: SDKUserMessage): void {
    this.waiting.push(message)
    this.wake?.()
  }

  end(): void {
    this.ended = true
    this.wake?.()
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<SDKUserMessage> {
    for (;;) {
      if (this.waiting.length > 0) yield this.waiting.shift()!
      else if (this.ended) return
      else await new Promise<void>((resolve) => (this.wake = resolve))
      this.wake = null
    }
  }
}

