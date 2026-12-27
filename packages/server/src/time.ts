/**
 * Engine time (ADR 0013): `state.time` is one whole count of seconds since the campaign started. The ruleset declares
 * its time units as lengths in seconds (`Registry.setTimeUnits`).
 *
 * Pass time moves time forward and emits one `time_passed` event,
 * `{type: "time_passed", from, to, seconds, crossed: {<unit key>: count}, rested?, link_time?, text}`, which triggers act on.
 * `crossed` counts the boundaries of each unit between `from` and `to`: from 590 to 1790, two dungeon turn boundaries.
 * Set time puts time at any value of 0 or more and emits one `time_set`, `{type: "time_set", from, to, text}`, which no
 * trigger acts on.
 */
import { IllegalActionError, PluginError } from './errors.ts'
import { isWholeNumber, pyDict, pyRepr, type PyDict } from './python.ts'
import type { Event, State } from './state.ts'

export const TIME_PASSED = 'time_passed'
export const TIME_SET = 'time_set'

/** A ruleset time unit as `setTimeUnits` takes it. `plural` defaults to the label with an "s". */
export interface TimeUnitData {
  label: string
  seconds: number
  plural?: string
}

/** A declared time unit: its key (`turn`), its label (`dungeon turn`) and plural, and its length in seconds. */
export interface TimeUnit {
  key: string
  label: string
  plural: string
  seconds: number
}

/** What a caller gives a pass: the event text in place of the engine's, and whether the party rested through it or it is a link time. */
export interface PassOptions {
  text?: string
  rested?: boolean
  linkTime?: boolean
}

const UNIT_KEY = /^[a-z][a-z0-9_]*$/

/** Check and order the units of `setTimeUnits`. Throws `PluginError` for a bad key, label or length. */
export function parseTimeUnits(data: PyDict<TimeUnitData>): TimeUnit[] {
  const entries = Object.entries(data)
  if (!entries.length) throw new PluginError('the time units need at least one unit')
  return entries.map(([key, unit]) => {
    if (!UNIT_KEY.test(key)) throw new PluginError(`time unit '${key}' needs a key of lower-case letters, digits and _`)
    if (typeof unit.label !== 'string' || !unit.label.trim()) throw new PluginError(`time unit '${key}' needs a label`)
    if (!isWholeNumber(unit.seconds) || unit.seconds <= 0) {
      throw new PluginError(`time unit '${key}' needs a positive whole number of seconds, got ${pyRepr(unit.seconds ?? null)}`)
    }
    return { key, label: unit.label, plural: unit.plural ?? `${unit.label}s`, seconds: unit.seconds }
  })
}

/** The engine time of `state`. A campaign saved before engine time reads as 0. */
export function timeOf(state: State): number {
  return state.time ?? 0
}

/** The keys of `units`, each with its label when they differ: "round, turn (dungeon turn), day". */
export function unitKeys(units: readonly TimeUnit[]): string {
  return units.map((u) => (u.key === u.label ? u.key : `${u.key} (${u.label})`)).join(', ')
}

/** `amount` of the unit with key `unit` in seconds. Throws `IllegalActionError` that lists the unit keys for an unknown key. */
export function toSeconds(units: readonly TimeUnit[], amount: number, unit: string): number {
  const found = units.find((u) => u.key === unit)
  if (found === undefined) throw new IllegalActionError(`no time unit '${unit}' (units: ${unitKeys(units) || 'none'})`)
  return amount * found.seconds
}

/** The seconds of `{amount, unit}`, a whole amount of the unit with key `unit`, as a command gives a time. */
export function amountSeconds(units: readonly TimeUnit[], { amount, unit }: Record<string, unknown>): number {
  if (!isWholeNumber(amount)) throw new IllegalActionError(`the amount of time is a whole number, got ${pyRepr(amount ?? null)}`)
  return toSeconds(units, amount, typeof unit === 'string' ? unit : pyRepr(unit ?? null))
}

/** `seconds` as a count of the longest unit that divides it, for example "48 dungeon turns", or else in seconds. */
export function describeSeconds(seconds: number, units: readonly TimeUnit[]): string {
  const unit = seconds === 0 ? undefined : [...units].sort((a, b) => b.seconds - a.seconds).find((u) => seconds % u.seconds === 0)
  if (unit === undefined) return `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`
  const count = seconds / unit.seconds
  return `${count} ${count === 1 ? unit.label : unit.plural}`
}

/** The count of boundaries of each unit from `from` to `to`, by unit key. */
export function crossed(from: number, to: number, units: readonly TimeUnit[]): Record<string, number> {
  return pyDict(units.map((u) => [u.key, Math.floor(to / u.seconds) - Math.floor(from / u.seconds)]))
}

/** Move `state.time` forward by `seconds` and return the `time_passed` event. */
export function passTime(state: State, seconds: number, units: readonly TimeUnit[], options: PassOptions = {}): Event {
  if (!isWholeNumber(seconds) || seconds <= 0) {
    throw new IllegalActionError(`time passes by a positive whole number of seconds, got ${pyRepr(seconds)}`)
  }
  const from = timeOf(state)
  const to = from + seconds
  state.time = to
  const event: Event = { type: TIME_PASSED, from, to, seconds, crossed: crossed(from, to, units) }
  if (options.rested) event.rested = true
  if (options.linkTime) event.link_time = true
  const amount = describeSeconds(seconds, units)
  event.text = options.text ?? `${amount} ${amount.startsWith('1 ') ? 'passes' : 'pass'}.`
  return event
}

/** Put `state.time` at `time` and return the `time_set` event. */
export function setTime(state: State, time: number, units: readonly TimeUnit[]): Event {
  if (!isWholeNumber(time) || time < 0) {
    throw new IllegalActionError(`the time is a whole number of seconds, 0 or more, got ${pyRepr(time)}`)
  }
  const from = timeOf(state)
  state.time = time
  return { type: TIME_SET, from, to: time, text: `The time is set to ${describeSeconds(time, units)}.` }
}
