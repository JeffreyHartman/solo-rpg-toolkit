/**
 * The checked inputs and target of a procedure that is about to run, ported from `prepare` of `proposals.py`.
 *
 * TODO(#153): replace this stand-in with the port of the whole module.
 */
import { IllegalActionError } from './errors.ts'
import { byCodePoint, pyDict, pyRepr, pyStrip, pyStr, type PyDict, type PyValue } from './python.ts'
import type { CommandContext, Procedure, Registry, Target } from './registry.ts'
import type { State } from './state.ts'

const SET_BY: Record<string, string> = { referee: 'the Referee', player: 'the player' }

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
  setBy: 'player' | 'referee',
  ctx: CommandContext,
  fallback: Target | null = null,
): [PyDict<PyValue>, Target | null] {
  const given = pyDict(Object.entries(raw))
  const target = Object.hasOwn(given, 'target') ? (given.target ?? null) : null
  delete given.target
  const inputs = checkInputs(procedure, given)
  if (!procedure.target) {
    if (target !== null) throw new IllegalActionError(`${procedure.name} rolls against no target number`)
    return [inputs, null]
  }
  for (const source of registry.targetSources[procedure.name] ?? []) {
    const found = source(state, inputs, ctx)
    if (found !== null) {
      if (target !== null) {
        throw new IllegalActionError(`the target number of ${procedure.name} comes from ${found.source}, not from an input`)
      }
      return [inputs, { value: found.value, source: found.source, editable: false }]
    }
  }
  if (target === null && fallback !== null) return [inputs, { ...fallback }]
  if (target === null) {
    throw new IllegalActionError(
      `${procedure.name} needs a target number: no plugin data gives one, so pass a 'target' input`,
    )
  }
  const value = asInt('target', target)
  return [inputs, { value, source: `proposal input, set by ${SET_BY[setBy]}`, editable: true }]
}

function checkInputs(procedure: Procedure, raw: PyDict<PyValue>): PyDict<PyValue> {
  const unknown = Object.keys(raw).filter((key) => !Object.hasOwn(procedure.inputs, key)).sort(byCodePoint)
  if (unknown.length) {
    const names = Object.keys(procedure.inputs)
    const takes = names.length ? `it takes ${names.join(', ')}` : 'it takes no inputs, so pass {}'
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
    if (Object.hasOwn(spec, 'choices') && !(spec.choices as PyValue[]).includes(value)) {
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
  if (typeof value === 'number') return Math.trunc(value)
  if (typeof value === 'string') {
    const text = pyStrip(value)
    if (!/^[+-]?\d+(?:_\d+)*$/.test(text)) {
      throw new IllegalActionError(`${name} must be a whole number, got ${pyRepr(value)}`)
    }
    return Math.trunc(Number(text.replaceAll('_', '')))
  }
  throw new IllegalActionError(`${name} must be a whole number, got ${pyRepr(value)}`)
}
