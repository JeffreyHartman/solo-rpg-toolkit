/** The judgment call commands: `judgment`, which the Referee raises on its own, and `answer_judgment` of the player. */
import { IllegalActionError } from '../errors.ts'
import { pyGet, pyRepr, pyStr, pyStrip } from '../python.ts'
import { REFEREE, wake, type Event } from '../state.ts'
import type { CommandFamily, CommandRun } from './command.ts'
import { field, raiseJudgment, resumeProcedure, type JudgmentCard } from './procedures.ts'

function answerJudgment(run: CommandRun): Event[] {
  const { command } = run
  const pending = run.state.judgments!.pending as JudgmentCard[]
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
  const events = [answered, ...resumeProcedure(run, card.resume, card.category, answer, card.raised_by)]
  // A resumed procedure that raises the next judgment call wakes the Referee when that one is answered.
  const waiting = events.some((e) => e.type === 'judgment_call')
  if (card.raised_by === REFEREE && !waiting) events.push(wake(`the player answered the judgment call: ${card.question}`))
  return events
}

export const judgmentCommands: CommandFamily = {
  judgment: (run) => raiseJudgment(run, run.command, null, REFEREE),
  answer_judgment: answerJudgment,
}
