/**
 * Judgment calls, ported from `judgment.py`: a step in a procedure that needs a human decision. A procedure handler,
 * trigger or responder raises one by returning `judgmentRequest(...)` as its last event.
 */
import { pyDict, type PyValue } from './python.ts'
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
 * Ask the engine for a judgment call. Return it as the last event of a procedure handler, trigger or responder.
 * `suggestion` is the answer the Referee would give and `reason` says why. A null `suggestion` asks the player with no
 * suggestion, even in a category that the Referee owns, for a call that no Referee is there to answer. `options` limits the answers. `data` comes
 * back to the handler in `command.judgment.data`, so keep it JSON-ready. A trigger or responder names in `resume` the
 * procedure that runs with the answer, and its inputs. A procedure handler needs none, because its own procedure goes
 * on.
 */
export function judgmentRequest(
  category: string,
  question: string,
  options: {
    suggestion: string | null
    reason: string
    options?: string[]
    data?: Record<string, unknown>
    resume?: { procedure: string; inputs: Record<string, PyValue> }
  },
): Event {
  const resume = options.resume === undefined ? {} : { resume: { procedure: options.resume.procedure, inputs: pyDict(Object.entries(options.resume.inputs)) } }
  return {
    type: 'judgment_request',
    category,
    question,
    suggestion: options.suggestion,
    reason: options.reason,
    options: [...(options.options ?? [])],
    data: pyDict(Object.entries(options.data ?? {})),
    ...resume,
    text: question,
  }
}

/** The chat text of a pending judgment call. `label` is the label of its category, which the player reads. */
export function judgmentText(card: { question: string; suggestion: string | null }, label: string): string {
  const text = `Judgment call (${label}): ${card.question}`
  return card.suggestion === null ? text : `${text} The Referee suggests: ${card.suggestion}.`
}
