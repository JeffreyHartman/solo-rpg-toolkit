/**
 * The value checks of one sheet cell, shared by `set_field` (`commands/fieldedits.ts`) and the data of an item kind
 * (`item-kinds.ts`). Each throws `IllegalActionError` for a value that its field spec does not take.
 */
import { DerivedFieldError, IllegalActionError } from './errors.ts'
import type { FieldSpec } from './fields.ts'
import { isWholeNumber, pyDict, pyGet, pyInt, pyRepr, pyStr, pyStrip, type PyValue } from './python.ts'

/** The parts of a track value. */
export const TRACK_PARTS = ['value', 'max']

export function cellValue(sub: FieldSpec, label: string, value: unknown): unknown {
  if (sub.type !== 'track') {
    const checkedValue = checkValue(sub, label, value)
    return typeof checkedValue === 'string' ? pyStrip(checkedValue) : checkedValue
  }
  const keys = isDict(value) ? Object.keys(value) : []
  if (!isDict(value) || keys.length !== TRACK_PARTS.length || !TRACK_PARTS.every((k) => keys.includes(k))) {
    throw new IllegalActionError(`${label} is a value and a max, got ${pyRepr(value)}`)
  }
  const number = wholeNumber(label, value.value)
  const top = wholeNumber(label, value.max)
  const low = sub.min ?? 0
  if (!(low <= number && number <= top)) throw new IllegalActionError(`${label} must be from ${low} to ${top}, got ${number}`)
  return pyDict<PyValue>([['value', number], ['max', top]])
}

export function emptyCell(sub: FieldSpec): PyValue {
  if (sub.type === 'track') {
    const low = sub.min ?? 0
    return pyDict<PyValue>([['value', low], ['max', low]])
  }
  if (sub.type === 'integer' && sub.default !== null) return sub.default
  if (sub.type === 'integer') return 0
  if (sub.type === 'boolean') return false
  if (sub.type === 'choice') return sub.choices[0] ?? ''
  return ''
}

export function setTrack(subject: Record<string, unknown>, spec: FieldSpec, part: unknown, value: unknown, raiseMax: boolean): [unknown, unknown, string] {
  if (!TRACK_PARTS.includes(part as string)) {
    throw new IllegalActionError(`a track edit sets its value or its max, not ${pyRepr(part)}`)
  }
  if (part === 'max' && spec.maxDerived) {
    throw new DerivedFieldError(`the maximum of ${spec.label} is calculated by the ruleset; nobody edits it`)
  }
  const track = pyGet(subject, spec.key, null)
  if (!isDict(track)) throw new IllegalActionError(`${spec.label} is not set`)
  const number = wholeNumber(spec.label, value)
  const low = spec.min ?? 0
  if (number < low) throw new IllegalActionError(`${spec.label} must be at least ${low}, got ${number}`)
  const old = pyDict(Object.entries(track))
  if (part === 'value') {
    if (number > (track.max as number) && raiseMax && !spec.maxDerived) track.max = number
    if (number > (track.max as number)) {
      throw new IllegalActionError(`${spec.label} must be at most ${pyStr(track.max)}, got ${number}`)
    }
    track.value = number
  } else {
    track.max = number
    track.value = Math.min(track.value as number, number)
  }
  return [old, pyDict(Object.entries(track)), spec.label]
}

export function checkValue(spec: FieldSpec, label: string, value: unknown): unknown {
  if (spec.type === 'integer') return wholeNumber(label, value)
  if (spec.type === 'boolean') {
    if (typeof value !== 'boolean') throw new IllegalActionError(`${label} is yes or no, got ${pyRepr(value)}`)
    return value
  }
  if (spec.type === 'choice') {
    if (typeof value !== 'string' || !spec.choices.includes(value)) {
      throw new IllegalActionError(`${label} must be one of ${spec.choices.join(', ')}, got ${pyRepr(value)}`)
    }
    return value
  }
  if (typeof value !== 'string') throw new IllegalActionError(`${label} is text, got ${pyRepr(value)}`)
  return value
}

/** `command.get(key)`: a missing key reads as null. */
export function given(command: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(command, key) ? command[key] : null
}

/** Python's `type(value) is int`, or `int(value.strip())` of a string. A boolean is not a whole number. */
export function wholeNumber(label: string, value: unknown): number {
  if (isWholeNumber(value)) return value
  if (typeof value === 'string') {
    const number = pyInt(pyStrip(value))
    if (number !== null) return number
  }
  throw new IllegalActionError(`${label} is a whole number, got ${pyRepr(value)}`)
}

export function shownValue(value: unknown): string {
  if (isDict(value)) {
    const keys = Object.keys(value)
    if (keys.length === 2 && TRACK_PARTS.every((k) => keys.includes(k))) return `${pyStr(value.value)}/${pyStr(value.max)}`
  }
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  return value === null || value === undefined || value === '' ? 'not set' : pyStr(value)
}

export function isDict(value: unknown): value is Record<string, PyValue> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
