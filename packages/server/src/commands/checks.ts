/**
 * The check requests that no plugin answers (ADR 0018). The engine keeps such a `check_requested` in
 * `state.check_requests` as `{id, member, step, reason, source}`, and wakes the Referee with the id. The Referee rules
 * on it with `{type: "resolve_check", request, outcome, reason}`, where `outcome` is success or failure: one "Referee
 * ruling" mechanics card, then `check_resolved` for the module that asked.
 */
import type { CommandFamily, CommandRun } from './command.ts'
import { IllegalActionError } from '../errors.ts'
import type { CheckRequest, EngineEvent } from '../events.ts'
import { member } from '../party.ts'
import { pyOr, pyRepr, pyStr, pyStrip } from '../python.ts'
import { nextId, type Event, type State } from '../state.ts'

export const CHECK_REQUESTED = 'check_requested'
export const RESOLVE_CHECK = 'resolve_check'

export const RESOLVE_CHECK_OUTCOMES = [
  { id: 'success', label: 'Success', tone: 'good' },
  { id: 'failure', label: 'Failure', tone: 'bad' },
]

/** A check request that waits for the Referee's ruling. */
export type HeldCheck = CheckRequest & { id: string }

function heldChecks(state: State): HeldCheck[] {
  return (state.check_requests ??= []) as HeldCheck[]
}

/** Keep a `check_requested` event that no plugin answers until the Referee rules on it, and return its id. */
export function holdCheck(state: State, event: EngineEvent<'check_requested'>): string {
  const { member: who, step, reason, source } = event
  const id = nextId(state, 'r')
  heldChecks(state).push({ id, member: who, step, reason, source })
  return id
}

/** The check request `id` that waits for a ruling. An unknown id throws `IllegalActionError` that lists the ids. */
export function heldCheck(state: State, id: unknown): HeldCheck {
  const held = heldChecks(state)
  const found = held.find((c) => c.id === id)
  if (found !== undefined) return found
  const ids = held.map((c) => c.id).join(', ') || 'none'
  throw new IllegalActionError(`no check request ${pyRepr(id ?? null)} waits for a ruling; the requests are ${ids}`)
}

/** How a ruling names a request, for example "Brannoc's hard check". */
export function checkName(state: State, request: CheckRequest): string {
  return `${member(state, request.member).name}'s ${request.step.replace('_', ' ')} check`
}

function resolveCheck(run: CommandRun): Event[] {
  const { state, command } = run
  const found = heldCheck(state, command.request)
  const outcome = command.outcome
  if (outcome !== 'success' && outcome !== 'failure') {
    throw new IllegalActionError(`the outcome of a check is success or failure, got ${pyRepr(outcome ?? null)}`)
  }
  const reason = pyStrip(pyStr(pyOr(command.reason, '')))
  if (!reason) throw new IllegalActionError('a ruling on a check needs a reason')
  const held = heldChecks(state)
  held.splice(held.indexOf(found), 1)
  const { id: _id, ...request } = found
  const card: Event = {
    type: 'mechanics', procedure: RESOLVE_CHECK, outcome, dice: '', rolls: [], total: null, reason,
    text: `The Referee rules on ${checkName(state, request)}: ${outcome}. Reason: ${reason}`,
  }
  return [card, { type: 'check_resolved', request, outcome }]
}

export const checkCommands: CommandFamily = { [RESOLVE_CHECK]: resolveCheck }
