/**
 * `ScriptedReferee`, ported from `referee/scripted.py`: a Referee fake that plays scripted turns for tests. It runs
 * each scripted tool call through the same path guard and engine tools as the Agent SDK adapter.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute } from 'node:path'
import type { CampaignPaths } from '../campaign.ts'
import type { Engine } from '../engine.ts'
import { HarnessError } from '../errors.ts'
import { isFileSystemError, OSError, pyDict, pyDumps, pyGet, pyOSErrorText, pyReadTextStrict, pyReplace, pyStr, truthy, type PyValue, pyPath } from '../python.ts'
import { REFEREE_DEFAULTS } from '../settings.ts'
import { contextPart, promptParts, sessionOpening, turnPrompt, type ContextPart, type Referee, type TurnInput, type TurnKind } from './base.ts'
import { done, text, toolResult, toolStart, type RefereeEvent, type ToolResultEvent } from './events.ts'
import { ENGINE_TOOL_PREFIX } from './guard.ts'
import { RefereeTools, turnState } from './tools.ts'

export interface Say {
  kind: 'say'
  text: string
}
export interface Call {
  kind: 'call'
  tool: string
  input: Record<string, unknown>
}
export interface Pause {
  kind: 'pause'
  seconds: number
}
export interface Fail {
  kind: 'fail'
  error: string
}
/** The turn ends with `tokens` in the context, and later turns keep that reading. */
export interface Tokens {
  kind: 'tokens'
  tokens: number
}
export type Step = Say | Call | Pause | Fail | Tokens

export function Say(text: string): Say {
  return { kind: 'say', text }
}

export function Call(tool: string, input: Record<string, unknown> = {}): Call {
  return { kind: 'call', tool, input }
}

export function Pause(seconds: number): Pause {
  return { kind: 'pause', seconds }
}

export function Fail(error: string): Fail {
  return { kind: 'fail', error }
}

/**
 * Build turns from JSON: each step is `{"say": text}`, `{"pause": seconds}`, `{"fail": error}`, `{"tokens": n}`, or
 * `{"call": ...}`.
 */
export function turnsFromJson(turns: Record<string, unknown>[][]): Step[][] {
  return turns.map((turn) => turn.map(stepFromJson))
}

function stepFromJson(step: Record<string, unknown>): Step {
  if ('say' in step) return Say(step.say as string)
  if ('pause' in step) return Pause(Number(step.pause))
  if ('fail' in step) return Fail(pyStr(step.fail))
  if ('tokens' in step) return { kind: 'tokens', tokens: step.tokens as number }
  const call = step.call as Record<string, unknown>
  return Call(call.tool as string, pyGet(call, 'input', pyDict()) as Record<string, unknown>)
}

const sleep = (seconds: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, seconds * 1000))

export class ScriptedReferee implements Referee {
  private readonly tools: RefereeTools
  private readonly turns: Step[][]
  private calls = 0
  private conversations = 1
  private conversation = 1
  private fresh = true
  private turnContextParts: ContextPart[] = []

  turnsSeen: TurnInput[] = []
  closed = false
  model: string = REFEREE_DEFAULTS.model
  effort: string = REFEREE_DEFAULTS.effort
  compacts = 0
  contextTokens: number | null = null

  constructor(engine: Engine, paths: CampaignPaths, turns: Step[][] = []) {
    mkdirSync(paths.vault, { recursive: true })
    mkdirSync(paths.referee, { recursive: true })
    this.tools = new RefereeTools(engine, paths)
    this.turns = turns.map((turn) => [...turn])
  }

  async *turn(playerInput: string, digest: string | null = null, kind: TurnKind = 'play'): AsyncGenerator<RefereeEvent> {
    const writeUp = kind === 'write-up'
    this.tools.turn = kind
    const snapshot = turnState(this.tools.engine, kind)
    const opening = writeUp || this.fresh ? sessionOpening(this.tools.paths, snapshot.session) : null
    if (!writeUp) this.fresh = false
    const prompt = turnPrompt(playerInput, snapshot, opening, digest)
    this.turnsSeen.push({
      playerInput,
      snapshot,
      prompt,
      conversation: writeUp ? ++this.conversations : this.conversation,
      model: this.model,
      effort: this.effort,
      digest,
    })
    this.turnContextParts = promptParts(playerInput, snapshot, opening, null, digest)
    const steps = this.turns.length > 0 ? this.turns.shift()! : []
    for (const step of steps) {
      if (step.kind === 'say') yield text(step.text)
      else if (step.kind === 'pause') await sleep(step.seconds)
      else if (step.kind === 'tokens') this.contextTokens = step.tokens
      else if (step.kind === 'fail') {
        yield done(step.error)
        return
      } else {
        this.calls += 1
        const callId = `scripted-${this.calls}`
        const label = this.tools.label(step.tool, step.input)
        yield toolStart(callId, step.tool, step.input, label)
        const result = this.run(callId, step)
        const got = 'error' in result ? result.error : (result.output ?? '')
        this.turnContextParts.push(contextPart(label, typeof got === 'string' ? got : pyDumps(got as PyValue)))
        yield result
      }
    }
    yield done()
  }

  close(): Promise<void> {
    this.closed = true
    return Promise.resolve()
  }

  newSession(): Promise<void> {
    this.conversation = ++this.conversations
    this.fresh = true
    return Promise.resolve()
  }

  setModel(model: string): Promise<void> {
    this.model = model
    return Promise.resolve()
  }

  setEffort(effort: string): Promise<void> {
    this.effort = effort
    return Promise.resolve()
  }

  compact(): Promise<void> {
    this.compacts += 1
    return Promise.resolve()
  }

  contextUsage(): Promise<number | null> {
    return Promise.resolve(this.contextTokens)
  }

  turnContext(): ContextPart[] {
    return [...this.turnContextParts]
  }

  private run(callId: string, call: Call): ToolResultEvent {
    const reason = this.tools.denial(call.tool, call.input)
    if (reason) return toolResult(callId, call.tool, { ok: false, denied: true, error: reason })
    if (call.tool.startsWith(ENGINE_TOOL_PREFIX)) {
      try {
        const outcome = this.tools.runEngine(call.tool, call.input)
        return toolResult(callId, call.tool, { ok: true, output: outcome.output, events: outcome.events })
      } catch (error) {
        if (error instanceof HarnessError) return toolResult(callId, call.tool, { ok: false, error: error.message })
        throw error
      }
    }
    // Glob and Grep do nothing. The guard checked that Read, Write and Edit have a string path and Edit its strings.
    const target = this.path(pyGet(call.input, 'file_path', '') as string)
    try {
      if (call.tool === 'Read') return toolResult(callId, call.tool, { ok: true, output: pyReadTextStrict(target) })
      if (call.tool === 'Write') {
        mkdirSync(dirname(target), { recursive: true })
        writeFileSync(target, call.input.content as string)
      }
      if (call.tool === 'Edit') {
        const count = truthy(pyGet(call.input, 'replace_all') as PyValue) ? -1 : 1
        writeFileSync(target, pyReplace(pyReadTextStrict(target), call.input.old_string as string, call.input.new_string as string, count))
      }
    } catch (error) {
      if (!isFileSystemError(error)) throw error
      throw new OSError(pyOSErrorText(error, target), { cause: error })
    }
    return toolResult(callId, call.tool, { ok: true, output: 'ok' })
  }

  /** The file that a vault-relative or absolute `raw` names, as `Path` joins it in Python: `''` is the vault. */
  private path(raw: string): string {
    return isAbsolute(raw) ? raw : pyPath(this.tools.paths.vault, raw)
  }
}
