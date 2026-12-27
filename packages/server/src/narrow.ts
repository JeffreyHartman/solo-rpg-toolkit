/** The checks that give a value of unknown type a type. */
import type { PyValue } from './python.ts'

/** Whether `value`, a value that JSON can hold, is an object and not a list. */
export function isDict(value: unknown): value is Record<string, PyValue> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Whether `value` is one of the values of `list`. */
export function isOneOf<T>(list: readonly T[], value: unknown): value is T {
  return (list as readonly unknown[]).includes(value)
}
