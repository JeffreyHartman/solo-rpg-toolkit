/** The proposal commands: `propose` of the Referee, and `answer_proposal` of the player. */
import type { Target } from '@solo-rpg/shared/protocol'
import { checkProcedure } from '../death.ts'
import { IllegalActionError } from '../errors.ts'
import { ANSWER_VERBS, ANSWERS, prepare, proposalText } from '../proposals.ts'
import { pyDict, pyOr, pyRepr, pyStr, type PyDict, type PyValue } from '../python.ts'
import { AUTO, type Procedure } from '../registry.ts'
import { PLAYER, REFEREE, wake, type Event, type State } from '../state.ts'
import type { CommandFamily, CommandRun } from './command.ts'
import { confirmLevel, field, findProcedure, runProcedure } from './procedures.ts'

/** A pending proposal card in `state.proposals.pending`. `target` is null for a procedure with no target number. */
interface ProposalCard {
  id: string
  procedure: string
  label: string
  inputs: PyDict<PyValue>
  /** The `type` of each input spec of the procedure, so the card knows a member input. */
  input_types: PyDict<PyValue>
  target: Target | null
  reason: string
}

/** Run an Auto procedure at once, or keep a Confirm one as a pending proposal. */
function propose(run: CommandRun): Event[] {
  const { command, registry } = run
  const procedure = findProcedure(registry, command.procedure, REFEREE)
  const raw = pyOr(command.inputs, pyDict()) as Record<string, PyValue>
  checkProcedure(run.state, procedure.name, raw, registry.creationProcedure)
  const [inputs, target] = prepare(procedure, run.state, raw, REFEREE, run.context)
  if (confirmLevel(registry, run.settings, procedure.name) === AUTO) return runProcedure(run, procedure, inputs, target, REFEREE)
  return keepProposal(run.state, procedure, inputs, target, field(command, 'reason'))
}

/** Keep `procedure` with its checked inputs and target as a pending proposal, for the player to answer. */
export function keepProposal(state: State, procedure: Procedure, inputs: PyDict<PyValue>, target: Target | null, reason: string): Event[] {
  const proposals = state.proposals!
  const proposal: ProposalCard = {
    id: `p${proposals.next_id}`,
    procedure: procedure.name,
    label: procedure.label,
    inputs,
    input_types: pyDict(Object.entries(procedure.inputs).map(([name, spec]) => [name, spec.type!])),
    target,
    reason,
  }
  proposals.next_id += 1
  proposals.pending.push(proposal)
  return [{ type: 'proposal', proposal, text: proposalText(proposal, procedure, state) }]
}

function answer(run: CommandRun): Event[] {
  const { command } = run
  const pending = run.state.proposals!.pending as ProposalCard[]
  const proposal = pending.find((p) => p.id === command.id)
  if (proposal === undefined) throw new IllegalActionError(`no pending proposal '${pyStr(command.id)}'`)
  const reply = command.answer
  if (typeof reply !== 'string' || !(ANSWERS as readonly string[]).includes(reply)) {
    throw new IllegalActionError(`answer must be one of ${ANSWERS.join(', ')}, got ${pyRepr(reply)}`)
  }
  pending.splice(pending.indexOf(proposal), 1)
  const procedure = findProcedure(run.registry, proposal.procedure)
  const verb = ANSWER_VERBS[reply]!
  const answered: Event = {
    type: 'proposal_answered',
    id: proposal.id,
    answer: reply,
    text: `The player ${verb} the proposal: ${proposal.label}.`,
  }
  const woken = wake(`the player ${verb} the proposal: ${proposal.label}`)
  if (reply === 'reject') return run.withTriggers([answered, woken])
  let { inputs, target } = proposal
  if (reply === 'change') {
    const changes = pyDict(Object.entries(pyOr(command.inputs, pyDict()) as Record<string, PyValue>))
    const fallback = target !== null && target.editable ? target : null
    // The card sends every field back, so an unchanged target keeps its source.
    if (fallback !== null && pyStr(changes.target) === pyStr(fallback.value)) delete changes.target
    const merged = pyDict([...Object.entries(inputs), ...Object.entries(changes)])
    ;[inputs, target] = prepare(procedure, run.state, merged, PLAYER, run.context, fallback)
  }
  // The Referee started the procedure, so a judgment call that a trigger of its events raises wakes it when answered.
  const events = run.withTriggers([answered, ...runProcedure(run, procedure, inputs, target, REFEREE)], REFEREE)
  if (!events.some((e) => e.type === 'judgment_call')) events.push(woken)
  return events
}

export const proposalCommands: CommandFamily = {
  propose,
  answer_proposal: answer,
}
