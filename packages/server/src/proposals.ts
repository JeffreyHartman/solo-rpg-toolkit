/**
 * Proposals, ported from `proposals.py`: a procedure with its inputs and target number, waiting for the player to
 * answer. The engine keeps pending proposals in `state.proposals.pending`.
 */
import { IllegalActionError } from './errors.ts'
import { byCodePoint, pyCopy, pyDict, pyGet, pyRepr, pyStr } from './python.ts'
import type { CommandContext, Procedure, Registry, Target } from './registry.ts'
import type { State } from './state.ts'

export const ANSWERS = ['confirm', 'change', 'reject'] as const
export const ANSWER_VERBS: Record<string, string> = { confirm: 'confirms', change: 'changes', reject: 'rejects' }

const SET_BY: Record<string, string> = { referee: 'the Referee', player: 'the player' }

export function emptyProposals(): { pending: unknown[]; next_id: number } {
  return { pending: [], next_id: 1 }
}

export function prepare(
  registry: Registry,
  procedure: Procedure,
  state: State,
  raw: Record<string, unknown>,
  setBy: 'referee' | 'player',
  ctx: CommandContext,
  fallback: Target | null = null,
): [Record<string, unknown>, Target | null] {
  const rest = pyDict(Object.entries(raw).filter(([key]) => key !== 'target'))
  const given = pyGet(raw, 'target', null) ?? undefined
  const inputs = checkInputs(procedure, rest)
  if (!procedure.target) {
    if (given !== undefined) throw new IllegalActionError(`${procedure.name} rolls against no target number`)
    return [inputs, null]
  }
  for (const source of registry.targetSources[procedure.name] ?? []) {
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

export function proposalText(proposal: {
  label: string
  inputs: Record<string, unknown>
  target: Target | null
  reason: string
}): string {
  const parts = Object.entries(proposal.inputs).map(([name, value]) => `${name} ${pyStr(value)}`).join(', ')
  let text = `Proposal: ${proposal.label}`
  if (parts) text += ` (${parts})`
  if (proposal.target) text += `, target ${proposal.target.value} from ${proposal.target.source}`
  return `${text}. Reason: ${proposal.reason}`
}

function checkInputs(procedure: Procedure, raw: Record<string, unknown>): Record<string, unknown> {
  const unknown = Object.keys(raw).filter((key) => !Object.hasOwn(procedure.inputs, key)).sort(byCodePoint)
  if (unknown.length) {
    const takes = Object.keys(procedure.inputs).length
      ? `it takes ${Object.keys(procedure.inputs).join(', ')}`
      : 'it takes no inputs, so pass {}'
    throw new IllegalActionError(`${procedure.name} has no input ${unknown.join(', ')}; ${takes}`)
  }
  const inputs = pyDict<unknown>()
  for (const [name, spec] of Object.entries(procedure.inputs)) {
    let value: unknown
    if (Object.hasOwn(raw, name)) value = raw[name]
    else if (Object.hasOwn(spec, 'default')) value = spec.default
    else throw new IllegalActionError(`${procedure.name} needs the input '${name}'`)
    if (spec.type === 'integer') value = asInt(name, value)
    else value = pyStr(value)
    if (spec.choices !== undefined && !spec.choices.some((choice) => choice === value)) {
      throw new IllegalActionError(`${procedure.name}: ${name} must be one of ${spec.choices.map((c) => pyStr(c)).join(', ')}`)
    }
    inputs[name] = value
  }
  return inputs
}

function asInt(name: string, value: unknown): number {
  if (typeof value === 'boolean') throw new IllegalActionError(`${name} must be a whole number`)
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new IllegalActionError(`${name} must be a whole number, got ${pyRepr(value)}`)
    return Math.trunc(value) + 0
  }
  // Python's int() takes surrounding space, a sign, and one underscore between two digits.
  if (typeof value === 'string' && /^\s*[+-]?\d+(_\d+)*\s*$/.test(value)) return Number(value.replaceAll('_', '').trim()) + 0
  throw new IllegalActionError(`${name} must be a whole number, got ${pyRepr(value)}`)
}
