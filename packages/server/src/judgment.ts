/**
 * Judgment calls, ported from `judgment.py`: a step in a procedure that needs a human decision. A procedure handler
 * raises one by returning `judgmentRequest(...)` as its last event.
 */
import { pyDict } from './python.ts'
import { REFEREE, type Event } from './state.ts'

/** Owner of a category where the player answers each judgment call. */
export const ASK = 'ask'

/** The owners of a category: the player answers, or the Referee decides and the log records its reason. */
export const JUDGMENT_OWNERS = [ASK, REFEREE] as const

export const OWNER_LABELS: Record<string, string> = { [ASK]: 'ask me', [REFEREE]: 'Referee decides' }

export function emptyJudgments(): { pending: unknown[]; next_id: number } {
  return { pending: [], next_id: 1 }
}

/**
 * Ask the engine for a judgment call. Return it as the last event of a procedure handler. `suggestion` is the answer
 * the Referee would give and `reason` says why. `options` limits the answers. `data` comes back to the handler in
 * `command.judgment.data`, so keep it JSON-ready.
 */
export function judgmentRequest(
  category: string,
  question: string,
  options: { suggestion: string; reason: string; options?: string[]; data?: Record<string, unknown> },
): Event {
  return {
    type: 'judgment_request',
    category,
    question,
    suggestion: options.suggestion,
    reason: options.reason,
    options: [...(options.options ?? [])],
    data: pyDict(Object.entries(options.data ?? {})),
    text: question,
  }
}

/** The chat text of a pending judgment call. `label` is the label of its category, which the player reads. */
export function judgmentText(card: { question: string; suggestion: string }, label: string): string {
  return `Judgment call (${label}): ${card.question} The Referee suggests: ${card.suggestion}.`
}
