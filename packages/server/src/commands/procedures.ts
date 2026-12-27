/**
 * The `procedure` command, and the run of a registered procedure that the proposal and judgment call families share.
 * A procedure run can raise a judgment call, and the answer to that call runs the procedure again from the answer.
 */
import type { Target } from '@solo-rpg/shared/protocol'
import { checkProcedure } from '../death.ts'
import { ActorError, IllegalActionError, PluginError, UnknownCommandError } from '../errors.ts'
import { ASK, judgmentText } from '../judgment.ts'
import { prepare } from '../proposals.ts'
import { pyDict, pyGet, pyList, pyOr, pyRepr, pyStr, type PyDict, type PyValue } from '../python.ts'
import type { Procedure, Registry } from '../registry.ts'
import type { CampaignSettings } from '../settings.ts'
import { PLAYER, REFEREE, type Actor, type Event } from '../state.ts'
import type { CommandFamily, CommandRun } from './command.ts'

/**
 * A pending judgment call card in `state.judgments.pending`. `resume` is null for a call the Referee raised on its
 * own, and `raised_by` is the actor that started the procedure.
 */
export interface JudgmentCard {
  id: string
  category: string
  question: string
  /** Null for a call that a plugin raised with no Referee to suggest an answer. */
  suggestion: string | null
  reason: string
  options: string[]
  resume: Resume | null
  raised_by: string
}

/** What a judgment call keeps so that its procedure goes on from the answer. */
export interface Resume {
  procedure: string
  inputs: PyDict<PyValue>
  target: Target | null
  data: unknown
}

/** What a procedure run and a judgment call need of a command run. */
export type JudgmentRun = Pick<CommandRun, 'state' | 'registry' | 'settings' | 'context'>

/** Python's `str(dict.get(key) or "")`. */
export function field(dict: Record<string, unknown>, key: string): string {
  return pyStr(pyOr(dict[key], ''))
}

/** The registered procedure `name`. With `actor`, refuse it unless the actor is one of its starters. */
export function findProcedure(registry: Registry, name: unknown, actor: Actor | null = null): Procedure {
  const key = pyOr(name, '')
  const procedure = typeof key === 'string' && Object.hasOwn(registry.procedures, key) ? registry.procedures[key] : undefined
  if (procedure === undefined) throw new UnknownCommandError(`no plugin registers procedure '${pyStr(name)}'`)
  if (actor !== null && !procedure.starters.includes(actor)) {
    throw new ActorError(`only the ${procedure.starters.join(' or ')} can start '${procedure.label}'`)
  }
  return procedure
}

/** The confirm level from the campaign settings, or the procedure's default. A hand-edited file can hold any value. */
export function confirmLevel(registry: Registry, settings: CampaignSettings, procedure: string): PyValue {
  return settings.get('confirm', procedure, findProcedure(registry, procedure).confirm)
}

/** Who decides a judgment call category, from the campaign settings: "ask" (the player, the default) or "referee". */
export function judgmentOwner(settings: CampaignSettings, category: string): PyValue {
  return settings.get('judgment', category, ASK)
}

/**
 * Run a procedure. Only a mechanics card whose `procedure` is the name of this procedure gets the target, and a card
 * that sets its own target keeps the keys it sets. A handler that ends with a `judgment_request` event raises a
 * judgment call. `judgment` is the answer when the handler goes on from one, `starter` is the actor that started
 * the procedure, and `typed` is the numbers that the player typed in the creation form.
 */
export function runProcedure(
  run: JudgmentRun,
  procedure: Procedure,
  inputs: PyDict<PyValue>,
  target: Target | null,
  starter: string,
  judgment: Record<string, unknown> | null = null,
  typed: unknown = null,
): Event[] {
  const command: Record<string, unknown> = { type: 'procedure', name: procedure.name, inputs, starter }
  const given = target === null ? null : pyDict<PyValue>([['value', target.value], ['source', target.source]])
  if (given !== null) command.target = given
  if (judgment !== null) command.judgment = judgment
  if (typed !== null) command.typed = typed
  checkProcedure(run.state, procedure.name, inputs, run.registry.creationProcedure)
  const events = procedure.handler(run.state, command, run.context)
  if (given !== null) {
    for (const event of events) {
      if (event.type !== 'mechanics' || event.procedure !== procedure.name) continue
      const own = pyGet(event, 'target', pyDict()) as PyDict<PyValue>
      event.target = pyDict([...Object.entries(given), ...Object.entries(own)])
    }
  }
  if (events.length && events[events.length - 1]!.type === 'judgment_request') {
    const request = events.pop()!
    const resume: Resume = { procedure: procedure.name, inputs, target, data: request.data }
    events.push(...raiseJudgment(run, request, resume, starter))
  }
  return events
}

/** Who decides a call of `category`: its owner in the campaign settings, or the player while no Referee runs. */
function decider(run: JudgmentRun, category: string): PyValue {
  return run.context.refereeRuns ? judgmentOwner(run.settings, category) : ASK
}

/**
 * Keep a pending card when the player decides the call, or log the Referee's decision and go on. `raisedBy` is
 * the actor that started the procedure, or the Referee for its own judgment call.
 */
export function raiseJudgment(run: JudgmentRun, request: Record<string, unknown>, resume: Resume | null, raisedBy: string): Event[] {
  const category = field(request, 'category')
  if (!Object.hasOwn(run.registry.judgmentCategories, category)) {
    const known = Object.keys(run.registry.judgmentCategories).join(', ') || 'none registered'
    throw new IllegalActionError(`no judgment call category '${category}' (known: ${known})`)
  }
  const options = pyList(pyOr(request.options, [])).map((o) => pyStr(o))
  // Only a call raised while no Referee runs may come with no suggestion.
  const suggestion = request.suggestion === null && !run.context.refereeRuns ? null : field(request, 'suggestion')
  if (suggestion === '') throw new IllegalActionError('a judgment call needs a suggestion')
  if (suggestion !== null && options.length && !options.includes(suggestion)) {
    throw new IllegalActionError(`the suggestion must be one of ${options.join(', ')}, got ${pyRepr(suggestion)}`)
  }
  const question = field(request, 'question')
  const reason = field(request, 'reason')
  if (decider(run, category) === REFEREE) {
    // The Referee runs, so the call has a suggestion.
    const answer = field(request, 'suggestion')
    const decided: Event = {
      type: 'judgment_decided',
      category,
      question,
      answer,
      reason,
      text: `The Referee decided (${run.registry.judgmentCategories[category]!}): ${question} Answer: ${answer}. Reason: ${reason}`,
    }
    return [decided, ...resumeProcedure(run, resume, category, answer, raisedBy)]
  }
  const judgments = run.state.judgments!
  const card: JudgmentCard = {
    id: `j${judgments.next_id}`, category, question, suggestion, reason, options, resume, raised_by: raisedBy,
  }
  judgments.next_id += 1
  judgments.pending.push(card)
  return [{ type: 'judgment_call', judgment: card, text: judgmentText(card, run.registry.judgmentCategories[category]!) }]
}

/** Run the procedure of `resume` again with the answer to its judgment call, or nothing for a call with no procedure. */
export function resumeProcedure(run: JudgmentRun, resume: Resume | null, category: string, answer: string, starter: string): Event[] {
  if (resume === null) return []
  return runProcedure(run, findProcedure(run.registry, resume.procedure), resume.inputs, resume.target, starter, {
    category,
    answer,
    data: resume.data,
  })
}

/**
 * The events of a trigger or responder, with a last `judgment_request` raised as a judgment call. The request names in
 * `resume` the procedure that goes on from the answer. `raisedBy` is the actor of the command.
 */
export function raiseAnswerJudgment(run: JudgmentRun, events: Event[], raisedBy: string): Event[] {
  if (events.at(-1)?.type !== 'judgment_request') return events
  const request = events.pop()!
  const named = request.resume as { procedure?: unknown; inputs?: PyDict<PyValue> } | undefined
  if (named === undefined || typeof named.procedure !== 'string') {
    throw new PluginError(`the judgment call '${field(request, 'question')}' of a trigger or responder names no procedure to resume`)
  }
  const procedure = findProcedure(run.registry, named.procedure)
  const resume: Resume = { procedure: procedure.name, inputs: named.inputs ?? pyDict(), target: null, data: request.data }
  return [...events, ...raiseJudgment(run, request, resume, raisedBy)]
}

export const procedureCommands: CommandFamily = {
  procedure: (run) => {
    const procedure = findProcedure(run.registry, run.command.name, run.actor)
    const raw = pyOr(run.command.inputs, pyDict()) as Record<string, PyValue>
    const [inputs, target] = prepare(procedure, run.state, raw, PLAYER, run.context)
    return runProcedure(run, procedure, inputs, target, run.actor, null, run.command.typed ?? null)
  },
}
