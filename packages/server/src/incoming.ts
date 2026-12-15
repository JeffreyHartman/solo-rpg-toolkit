/**
 * The browser messages that the server reads, typed against `ClientMessage` of `packages/shared/src/protocol.ts`, with
 * one Zod check for each message type.
 */
import type { ClientMessage } from '@solo-rpg/shared/protocol'
import { z } from 'zod'

export type MessageType = ClientMessage['type']

type Variant<T extends MessageType> = Extract<ClientMessage, { type: T }>
type FieldName<T extends MessageType> = Exclude<keyof Variant<T>, 'type'>

/**
 * A browser message of type `T`, with the field names of its `ClientMessage` variant. Each field is `unknown`: the
 * server reads it with Python's `dict.get` semantics, as `server.py` did, so a field of the wrong type gets the reply
 * of its handler.
 */
export type Incoming<T extends MessageType = MessageType> = T extends MessageType
  ? { readonly type: T } & { readonly [K in FieldName<T>]?: unknown }
  : never

// `Record<string, never>` for a type with no fields, as TypeScript checks no excess property against `{}`.
type Fields<T extends MessageType> = [FieldName<T>] extends [never] ? Record<string, never> : { [K in FieldName<T>]-?: true }

/** The fields of each message type. A field that `protocol.ts` renames, adds or removes is a compile error here. */
const FIELDS: { [T in MessageType]: Fields<T> } = {
  act: { command: true },
  say: { text: true },
  say_ooc: { text: true },
  ask: { cards: true },
  answer: { id: true, answer: true, inputs: true },
  answer_judgment: { id: true, answer: true },
  set_setting: { section: true, key: true, value: true },
  set_preferences: { layout: true, map_options: true, map_snap: true, theme: true, dice: true },
  resume_session: {},
  start_session: {},
  start_without_recap: {},
  compact: {},
  new_session: {},
  end_session: {},
  close_without_writeup: {},
  opening_turn: {},
  list_campaigns: {},
  new_campaign: { name: true, ruleset: true, generators: true, module: true, premise: true },
  open_campaign: { id: true },
  open_page: { source: true, key: true },
  books: {},
  browse: { path: true },
  choose_books: { importer: true, paths: true },
  check_books: { importer: true },
  import_books: { importer: true },
}

const SCHEMAS = new Map<string, z.ZodType>(Object.entries(FIELDS).map(([type, fields]) => [type, schema(type, Object.keys(fields))]))

/** A JSON object of type `type` that may hold `names`, each with any value. */
function schema(type: string, names: string[]): z.ZodType {
  const shape: Record<string, z.ZodType> = { type: z.literal(type) }
  for (const name of names) shape[name] = z.unknown().optional()
  return z.looseObject(shape)
}

/**
 * `value`, a JSON object, as the browser message that its `type` names, or null when no `ClientMessage` has that type.
 * Zod's output is a plain object, which puts integer-like keys first, so the checked input is returned.
 */
export function incoming(value: object & { type?: unknown }): Incoming | null {
  const check = typeof value.type === 'string' ? SCHEMAS.get(value.type) : undefined
  return check?.safeParse(value).success ? (value as Incoming) : null
}
