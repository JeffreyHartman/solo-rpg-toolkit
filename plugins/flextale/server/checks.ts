/**
 * The `flextale.trap_check` procedure: it asks the ruleset for a check against the open trap or obstacle with
 * `check_requested` (ADR 0018), and its trigger on `check_resolved` marks the trap resolved or failed.
 */
import type { InputSpec } from '@solo-rpg/shared/protocol'
import { IllegalActionError } from '../../../packages/server/src/errors.ts'
import { CHECK_STEPS, stepLabel, type CheckStep, type EngineEvent } from '../../../packages/server/src/events.ts'
import { member } from '../../../packages/server/src/party.ts'
import { pyDict } from '../../../packages/server/src/python.ts'
import { CONFIRM, type CommandHandler, type Registry, type Trigger } from '../../../packages/server/src/registry.ts'
import { PLAYER, wake, type State } from '../../../packages/server/src/state.ts'
import { withArticle } from '../../../packages/server/src/words.ts'
import { checkedOutcome, currentOutcomes, type Outcome } from './encounters.ts'
import { rowName } from './tabledata.ts'

const TRAP_CHECK = 'flextale.trap_check'

export function register(registry: Registry): void {
  registry.addProcedure(TRAP_CHECK, trapCheck, CONFIRM, {
    label: 'Check against the trap or obstacle',
    inputs: pyDict<InputSpec>([['member', { type: 'member', label: 'Character' }]]),
  })
  registry.addTrigger('check_resolved', resolveTrigger)
}

/** The first trap or obstacle of the party's area that still waits for a check, and a hidden trap only after all others. */
function openChallenge(state: State): Outcome | null {
  const open = currentOutcomes(state).filter((o) => o.status === 'open')
  return open.find((o) => !o.hidden) ?? open[0] ?? null
}

/**
 * The check step of a challenge. The DC modifier is a bonus on the roll from +3 to -3, and an edge of advantage makes
 * the check one step easier.
 */
function checkStep(challenge: Outcome): CheckStep {
  const modifier = challenge.dc!.modifier
  const base = modifier >= 2 ? 0 : modifier >= 0 ? 1 : Math.min(4, 1 - modifier)
  return CHECK_STEPS[Math.max(0, Math.min(4, base - challenge.edge))]!
}

/**
 * The player picks the ability or save from the reason, so the request shows the challenge to the player. A player who
 * starts the check while a Referee runs gets the same refusal for a hidden trap as for no trap.
 */
export const trapCheck: CommandHandler = (state, command, ctx) => {
  const challenge = openChallenge(state)
  if (challenge === null || (challenge.hidden && command.starter === PLAYER && ctx.refereeRuns)) throw new IllegalActionError('no trap or obstacle waits for a check')
  const who = member(state, (command.inputs as { member: string }).member)
  const step = checkStep(challenge)
  delete challenge.hidden
  challenge.checkers = [...(challenge.checkers ?? []), who.id]
  const row = challenge.detail!.result
  return [{
    type: 'check_requested', member: who.id, step, reason: `${who.name} faces the ${challenge.kind}: ${rowName(row).replace(/\.$/, '')}.`,
    source: TRAP_CHECK, table_text: row, text: `${who.name} makes ${withArticle(stepLabel(step))} check against the ${challenge.kind}.`,
  }]
}

const resolveTrigger: Trigger<EngineEvent<'check_resolved'>> = (state, event) => {
  if (event.request.source !== TRAP_CHECK) return []
  const challenge = checkedOutcome(state, event.request.member)
  if (challenge === undefined) return []
  delete challenge.checkers
  const success = event.outcome === 'success'
  challenge.status = success ? 'resolved' : 'failed'
  return success ? [] : [wake(`${member(state, event.request.member).name} fails the check against the ${challenge.kind}`)]
}
