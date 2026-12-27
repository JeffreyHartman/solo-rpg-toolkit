/**
 * The check requests that no plugin answers (ADR 0018). The engine keeps such a `check_requested` in
 * `state.check_requests` as `{id, member, step, reason, source}`, and wakes the Referee with the id. The Referee
 * resolves it with `{type: "resolve_check", request, outcome, reason}`, where `outcome` is success or failure: one
 * mechanics card, then `check_resolved` for the module that asked.
 */
import { reasonOf, type CommandFamily, type CommandRun } from './command.ts'
import { IllegalActionError } from '../errors.ts'
import type { KeptCheck } from '@solo-rpg/shared/protocol'
import { CHECK_OUTCOMES, stepLabel, type CheckRequest, type EngineEvent } from '../events.ts'
import { member } from '../party.ts'
import { pyRepr } from '../python.ts'
import { nextId, noRoll, type Event, type State } from '../state.ts'

export const CHECK_REQUESTED = 'check_requested'
export const RESOLVE_CHECK = 'resolve_check'

export function isCheckRequest(event: Event): event is Event & EngineEvent<'check_requested'> {
  return event.type === CHECK_REQUESTED
}

/** Keep a `check_requested` event that no plugin answers until the Referee resolves it, and return what the wake asks of it. */
export function keepUnanswered(state: State, event: EngineEvent<'check_requested'>): string {
  const { member: who, step, reason, source } = event
  const id = nextId(state, 'r')
  state.check_requests!.push({ id, member: who, step, reason, source })
  return `Resolve it with resolve_check, request ${id}.`
}

/** The kept check request `id`, or undefined. */
export function findKeptCheck(state: State, id: unknown): KeptCheck | undefined {
  return state.check_requests!.find((c) => c.id === id)
}

/** The kept check request `id`. An unknown id throws `IllegalActionError` that lists the ids. */
export function keptCheck(state: State, id: unknown): KeptCheck {
  const found = findKeptCheck(state, id)
  if (found !== undefined) return found
  const ids = state.check_requests!.map((c) => c.id).join(', ') || 'none'
  throw new IllegalActionError(`no check request ${pyRepr(id ?? null)} is kept; the kept requests are ${ids}`)
}

/** How the Referee's resolution names a request, for example "Brannoc's hard check". */
export function checkName(state: State, request: CheckRequest): string {
  return `${member(state, request.member).name}'s ${stepLabel(request.step)} check`
}

function resolveCheck(run: CommandRun): Event[] {
  const { state, command } = run
  const found = keptCheck(state, command.request)
  const outcome = CHECK_OUTCOMES.find((o) => o === command.outcome)
  if (outcome === undefined) {
    throw new IllegalActionError(`the outcome of a check is ${CHECK_OUTCOMES.join(' or ')}, got ${pyRepr(command.outcome ?? null)}`)
  }
  const reason = reasonOf(command, 'resolve_check')
  const kept = state.check_requests!
  kept.splice(kept.indexOf(found), 1)
  const { id: _id, ...request } = found
  const card: Event = {
    type: 'mechanics', procedure: RESOLVE_CHECK, outcome, ...noRoll(), reason,
    text: `The Referee resolves ${checkName(state, request)}: ${outcome}. Reason: ${reason}`,
  }
  return [card, { type: 'check_resolved', request, outcome }]
}

export const checkCommands: CommandFamily = { [RESOLVE_CHECK]: resolveCheck }
