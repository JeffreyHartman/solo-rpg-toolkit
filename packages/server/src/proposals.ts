/**
 * Proposals, ported from `proposals.py`: a procedure with its inputs and target number, waiting for the player to
 * answer. The engine keeps pending proposals in `state.proposals.pending`.
 */
import { IllegalActionError } from './errors.ts'
import { byCodePoint, pyCopy, pyDict, pyEquals, pyGet, pyInt, pyRepr, pyStr, type PyDict, type PyValue } from './python.ts'
import { MEMBER_INPUT, type CommandContext, type Procedure, type Registry, type Target } from './registry.ts'
import { member } from './party.ts'
import type { State } from './state.ts'

export const ANSWERS = ['confirm', 'change', 'reject'] as const
export const ANSWER_VERBS: Record<string, string> = { confirm: 'confirms', change: 'changes', reject: 'rejects' }

const SET_BY: Record<string, string> = { referee: 'the Referee', player: 'the player' }

export function emptyProposals(): { pending: unknown[]; next_id: number } {
  return { pending: [], next_id: 1 }
}

/**
 * Check the inputs of a procedure and find its target number.
 *
 * `setBy` ("referee" or "player") names who gave a `target` input, for the target source. `fallback` is the target
 * to keep when no plugin data gives one and `raw` has no `target`. Throws `IllegalActionError` for a bad input, for
 * a `target` input when plugin data gives the target, and for a missing target.
 */
export function prepare(
  registry: Registry,
  procedure: Procedure,
  state: State,
  raw: Record<string, PyValue>,
  setBy: 'referee' | 'player',
  ctx: CommandContext,
  fallback: Target | null = null,
): [PyDict<PyValue>, Target | null] {
  const rest = pyDict(Object.entries(raw).filter(([key]) => key !== 'target'))
  const given = pyGet(raw, 'target', null) ?? undefined
  const inputs = checkInputs(procedure, state, rest)
  if (!procedure.target) {
    if (given !== undefined) throw new IllegalActionError(`${procedure.name} rolls against no target number`)
    return [inputs, null]
  }
  for (const source of pyGet(registry.targetSources, procedure.name) ?? []) {
    const found = source(state, inputs, ctx)
    if (found !== null) {
      if (given !== undefined) {
        throw new IllegalActionError(`the target number of ${procedure.name} comes from ${found.source}, not from an input`)
      }
      return [inputs, { value: found.value, source: found.source, editable: false }]
    }
  }
  if (given === undefined && fallback !== null) return [inputs, pyCopy(fallback)]
  if (given === undefined) {
    throw new IllegalActionError(`${procedure.name} needs a target number: no plugin data gives one, so pass a 'target' input`)
  }
  const value = asInt('target', given)
  return [inputs, { value, source: `proposal input, set by ${SET_BY[setBy]}`, editable: true }]
}

/** The log line of a proposal of `procedure`. A member input shows the member's name. */
export function proposalText(proposal: {
  label: string
  inputs: Record<string, unknown>
  target: Target | null
  reason: string
}, procedure: Procedure, state: State): string {
  const shown = (name: string, value: unknown) =>
    pyGet(procedure.inputs, name)?.type === MEMBER_INPUT ? member(state, value).name : pyStr(value)
  const parts = Object.entries(proposal.inputs).map(([name, value]) => `${name} ${shown(name, value)}`).join(', ')
  let text = `Proposal: ${proposal.label}`
  if (parts) text += ` (${parts})`
  if (proposal.target) text += `, target ${proposal.target.value} from ${proposal.target.source}`
  return `${text}. Reason: ${proposal.reason}`
}

function checkInputs(procedure: Procedure, state: State, raw: PyDict<PyValue>): PyDict<PyValue> {
  const unknown = Object.keys(raw).filter((key) => !Object.hasOwn(procedure.inputs, key)).sort(byCodePoint)
  if (unknown.length) {
    const takes = Object.keys(procedure.inputs).length
      ? `it takes ${Object.keys(procedure.inputs).join(', ')}`
      : 'it takes no inputs, so pass {}'
    throw new IllegalActionError(`${procedure.name} has no input ${unknown.join(', ')}; ${takes}`)
  }
  const inputs = pyDict<PyValue>()
  for (const [name, spec] of Object.entries(procedure.inputs)) {
    let value: PyValue
    if (Object.hasOwn(raw, name)) value = raw[name]!
    else if (Object.hasOwn(spec, 'default')) value = spec.default!
    else throw new IllegalActionError(`${procedure.name} needs the input '${name}'`)
    if (spec.type === 'integer') value = asInt(name, value)
    else value = pyStr(value)
    if (spec.type === MEMBER_INPUT) member(state, value)
    if (Object.hasOwn(spec, 'choices') && !(spec.choices as PyValue[]).some((c) => pyEquals(c, value))) {
      throw new IllegalActionError(
        `${procedure.name}: ${name} must be one of ${(spec.choices as PyValue[]).map((c) => pyStr(c)).join(', ')}`,
      )
    }
    inputs[name] = value
  }
  return inputs
}

function asInt(name: string, value: PyValue): number {
  if (typeof value === 'boolean') throw new IllegalActionError(`${name} must be a whole number`)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new IllegalActionError(`${name} must be a whole number, got ${pyRepr(value)}`)
    return Math.trunc(value) + 0
  }
  const parsed = typeof value === 'string' ? pyInt(value) : null
  if (parsed !== null) return parsed
  throw new IllegalActionError(`${name} must be a whole number, got ${pyRepr(value)}`)
}
