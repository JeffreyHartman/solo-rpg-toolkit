/** The checks that give a value of unknown type a type. */

/** Whether `value` is one of the values of `list`. */
export function isOneOf<T>(list: readonly T[], value: unknown): value is T {
  return (list as readonly unknown[]).includes(value)
}
