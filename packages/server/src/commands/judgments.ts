/** The judgment call commands: `judgment`, which the Referee raises on its own, and `answer_judgment` of the player. */
import { procedureRefusal } from '../death.ts'
import { IllegalActionError } from '../errors.ts'
import type { JudgmentCard } from '../judgment.ts'
import { pyGet, pyRepr, pyStr, pyStrip } from '../python.ts'
import { REFEREE, wake, type Event } from '../state.ts'
import type { CommandFamily, CommandRun } from './command.ts'
import { field, raiseJudgment, resumeProcedure } from './procedures.ts'

function answerJudgment(run: CommandRun): Event[] {
  const { command } = run
  const pending = run.state.judgments!.pending
  const card = pending.find((c) => c.id === command.id)
  if (card === undefined) throw new IllegalActionError(`no pending judgment call '${pyStr(command.id)}'`)
  const answer = pyStrip(field(command, 'answer'))
  if (!answer) throw new IllegalActionError('a judgment call needs an answer')
  if (card.options.length && !card.options.includes(answer)) {
    throw new IllegalActionError(`the answer must be one of ${card.options.join(', ')}, got ${pyRepr(answer)}`)
  }
  pending.splice(pending.indexOf(card), 1)
  const answered: Event = {
    type: 'judgment_answered',
    id: card.id,
    category: card.category,
    answer,
    text: `The player answered (${pyGet(run.registry.judgmentCategories, card.category) ?? card.category}): ${card.question} Answer: ${answer}.`,
  }
  const events = [answered, ...resumeOrLapse(run, card, answer)]
  // A resumed procedure that raises the next judgment call wakes the Referee when that one is answered.
  const waiting = events.some((e) => e.type === 'judgment_call')
  if (card.raised_by === REFEREE && !waiting) events.push(wake(`the player answered the judgment call: ${card.question}`))
  return events
}

/** Resume the procedure of `card` with `answer`, or let it lapse when a death since the call refuses it. */
function resumeOrLapse(run: CommandRun, card: JudgmentCard, answer: string): Event[] {
  const resume = card.resume
  const refusal = resume && procedureRefusal(run.state, resume.procedure, resume.inputs, run.registry.creationProcedure)
  if (!refusal) return resumeProcedure(run, resume, card.category, answer, card.raised_by)
  return [{ type: 'judgment_lapsed', id: card.id, reason: refusal, text: `The call lapses: ${refusal}.` }]
}

export const judgmentCommands: CommandFamily = {
  judgment: (run) => raiseJudgment(run, run.command, null, REFEREE),
  answer_judgment: answerJudgment,
}
