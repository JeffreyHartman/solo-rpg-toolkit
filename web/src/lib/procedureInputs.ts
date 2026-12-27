import type { CreationInput } from '@solo-rpg/shared/protocol'

/** The values of a procedure form, by input name. A number input gives a number, or null when it is empty. */
export type InputValues = Record<string, string | number | null>

/** True when every required input has a value. */
export function filledIn(inputs: CreationInput[], values: InputValues): boolean {
  return inputs.every((i) => !i.required || String(values[i.name] ?? '').trim() !== '')
}

/** The `inputs` of the `procedure` command, with each integer as a number. */
export function commandInputs(inputs: CreationInput[], values: InputValues): Record<string, string | number> {
  return Object.fromEntries(inputs.map((i) => {
    const value = values[i.name] ?? ''
    return [i.name, i.type === 'integer' ? Number(value) : value]
  }))
}
