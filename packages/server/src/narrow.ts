/** The checks that give a value of unknown type a type. */
import { pyDict, pyGet, type PyValue } from './python.ts'

/** Whether `value`, a value that JSON can hold, is an object and not a list. */
export function isDict(value: unknown): value is Record<string, PyValue> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** The object at `key` of `dict`, or a new empty one when `dict` holds no object there. */
export function dictAt(dict: Record<string, PyValue>, key: string): Record<string, PyValue> {
  const value = pyGet(dict, key)
  return isDict(value) ? value : pyDict()
}

/** Whether `value` is one of the values of `list`. */
export function isOneOf<T>(list: readonly T[], value: unknown): value is T {
  return (list as readonly unknown[]).includes(value)
}
