/**
 * Judgment calls, ported from `judgment.py`: a step in a procedure that needs a human decision. A procedure handler,
 * trigger or responder raises one by returning `judgmentRequest(...)` as its last event.
 */
import type { JudgmentCall, JudgmentOwner, Target } from '@solo-rpg/shared/protocol'
import { pyDict, type PyDict, type PyValue } from './python.ts'
import { REFEREE, type Actor, type Event } from './state.ts'

/** Owner of a category where the player answers each judgment call. */
export const ASK = 'ask'

export const OWNER_LABELS: Record<JudgmentOwner, string> = { [ASK]: 'ask me', [REFEREE]: 'Referee decides' }

/**
 * A pending judgment call card in `state.judgments.pending`. `resume` is null for a call the Referee raised on its
 * own, and `raised_by` is the actor that started the procedure.
 */
export interface JudgmentCard extends JudgmentCall {
  resume: Resume | null
  raised_by: Actor
}

/** What a judgment call keeps so that its procedure goes on from the answer. */
export interface Resume {
  procedure: string
  inputs: PyDict<PyValue>
  target: Target | null
  data: unknown
}

export function emptyJudgments(): { pending: JudgmentCard[]; next_id: number } {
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
