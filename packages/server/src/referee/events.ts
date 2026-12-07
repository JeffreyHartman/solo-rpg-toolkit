/**
 * The Referee event stream that every adapter yields from `Referee.turn`, ported from `referee/events.py`.
 *
 * Each event is a JSON-ready object with a `type`:
 *   text         {text}                                  a chunk of streamed prose
 *   tool_start   {id, tool, input, label}                the Referee starts a tool call
 *   tool_result  {id, tool, ok, denied, output?, error?, events}
 *                                                        `events` are engine events the call caused
 *   notice       {text}                                  a harness note for the player, not narration
 *   done         {error?}                                the turn is over
 * Text before a `tool_start` in the same turn is a status line, not narration.
 */
import type { Event } from '../state.ts'

export type RefereeEvent =
  | { type: 'text'; text: string }
  | { type: 'tool_start'; id: string; tool: string; input: Record<string, unknown>; label: string }
  | ToolResultEvent
  | { type: 'notice'; text: string }
  | { type: 'done'; error?: string }

export interface ToolResultEvent {
  type: 'tool_result'
  id: string
  tool: string
  ok: boolean
  denied: boolean
  output?: unknown
  error?: string
  events: Event[]
}

export function text(chunk: string): RefereeEvent {
  return { type: 'text', text: chunk }
}

export function toolStart(toolUseId: string, tool: string, toolInput: Record<string, unknown>, label: string): RefereeEvent {
  return { type: 'tool_start', id: toolUseId, tool, input: toolInput, label }
}

export function toolResult(
  toolUseId: string,
  tool: string,
  options: { ok: boolean; output?: unknown; error?: string; denied?: boolean; events?: Event[] },
): ToolResultEvent {
  const result: ToolResultEvent = {
    type: 'tool_result',
    id: toolUseId,
    tool,
    ok: options.ok,
    denied: options.denied ?? false,
    events: [...(options.events ?? [])],
  }
  if (options.output !== undefined && options.output !== null) result.output = options.output
  if (options.error !== undefined && options.error !== null) result.error = options.error
  return result
}

export function notice(note: string): RefereeEvent {
  return { type: 'notice', text: note }
}

export function done(error?: string): RefereeEvent {
  return error ? { type: 'done', error } : { type: 'done' }
}
