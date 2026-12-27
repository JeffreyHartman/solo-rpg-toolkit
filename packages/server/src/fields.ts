/**
 * Field specs, ported from `fields.py`: how a plugin describes the character sheet, the party and its campaign data
 * as data (ADR 0009). `parseFields` checks each spec dict and returns the `FieldSpec`s; `asJson` is the form the
 * browser gets, and `cellText` and `rowText` print the values of a field for the vault notes.
 *
 * A plugin writes each spec as a dict of the keys that follow, under its key, in display order:
 *
 * - `type`: one of `FIELD_TYPES`.
 * - `label`: what the sheet calls the field.
 * - `edit`: one of `EDIT_KINDS`, required: `free` (logged, no card), `correction` (a "Player edit" card with the old
 *   and the new value), or `derived` (the engine refuses an edit).
 * - `card`: true when the character card shows the field (default false).
 * - `choices`: a `choice` field: the list of allowed values.
 * - `parts`: a `group` field: `key -> label` of its named integers, in order. A `derived` group can hold text in place
 *   of each integer.
 * - `stacked`: a `group` field: true when the sheet draws each part on its own row (default false).
 * - `min`: a `track` field: the lowest value; a track's value in the state is `{value, max}`.
 * - `max_derived`: a `track` field: true when the ruleset calculates `max` (default false).
 * - `fields`: a `list` field: `key -> sub-field spec` of each row, in column order. A sub-field spec takes `type`
 *   (one of `ROW_TYPES`), `label`, and the `choices`, `min` and `max_derived` of its type, and no `edit`: the edit
 *   kind of the list covers every cell.
 * - `row_key`: a `list` field: the `string` or `integer` sub-field that names a row; two rows cannot share it.
 * - `roll`: the roll button: `{procedure, member?, part?}`, where `member` names the procedure input that gets the
 *   member's id, and `part`, on a `group` field only, the input that gets the key of the clicked part.
 */
import { PluginError } from './errors.ts'
import { isWholeNumber, byCodePoint, pyDict, pyRepr, pyStr, truthy, type PyDict, type PyValue } from './python.ts'

/** A spec dict as a plugin writes it. Its keys are the ones this module lists. */
export type FieldSpecData = Record<string, PyValue>

export const FIELD_TYPES = ['string', 'text', 'integer', 'boolean', 'choice', 'group', 'track', 'list'] as const
export const ROW_TYPES = ['string', 'integer', 'boolean', 'choice', 'track'] as const
export const EDIT_KINDS = ['free', 'correction', 'derived'] as const
const KEYS = ['type', 'label', 'edit', 'card', 'choices', 'parts', 'stacked', 'min', 'max_derived', 'fields', 'row_key', 'roll']
const ROLL_KEYS = ['procedure', 'member', 'part']
const ROW_KEYS = ['type', 'label', 'choices', 'min', 'max_derived', 'default']

/** One field of a sheet, as `parseFields` checked it. */
export class FieldSpec {
  /** A group's named integers as `[key, label]` pairs. */
  readonly parts: [string, string][]
  /** A list's sub-fields, in column order. Each carries the edit kind of the list. */
  readonly fields: FieldSpec[]
  /** The roll button as `[key, value]` pairs of `procedure`, `member` and `part`, or empty for none. */
  readonly roll: [string, string][]
  /** The value of an integer sub-field in a new list row that does not give one. Null means 0. */
  readonly default: number | null
  /** A list's sub-field that names a row; two rows cannot share it. */
  readonly rowKey: string | null
  /** The plugin that owns a campaign field, whose state lives under `state[plugin]`. Null for member and party fields. */
  readonly plugin: string | null
  readonly key: string
  readonly type: string
  readonly label: string
  readonly edit: string
  readonly card: boolean
  readonly choices: string[]
  readonly min: number | null
  readonly maxDerived: boolean
  readonly stacked: boolean

  constructor(
    key: string,
    type: string,
    label: string,
    edit: string,
    card: boolean,
    choices: string[] = [],
    parts: [string, string][] = [],
    min: number | null = null,
    maxDerived = false,
    plugin: string | null = null,
    fields: FieldSpec[] = [],
    rowKey: string | null = null,
    roll: [string, string][] = [],
    default_: number | null = null,
    stacked = false,
  ) {
    this.key = key
    this.type = type
    this.label = label
    this.edit = edit
    this.card = card
    this.choices = choices
    this.parts = parts
    this.min = min
    this.maxDerived = maxDerived
    this.plugin = plugin
    this.fields = fields
    this.rowKey = rowKey
    this.roll = roll
    this.default = default_
    this.stacked = stacked
  }

  subField(key: unknown): FieldSpec | undefined {
    return this.fields.find((f) => f.key === key)
  }

  /** The spec as the browser gets it, with only the keys of its type, in the order `as_json` writes them. */
  asJson(): PyDict<PyValue> {
    const out = pyDict<PyValue>([
      ['key', this.key],
      ['type', this.type],
      ['label', this.label],
      ['edit', this.edit],
      ['card', this.card],
    ])
    if (this.plugin !== null) out.plugin = this.plugin
    if (this.type === 'choice') out.choices = [...this.choices]
    if (this.type === 'group') out.parts = this.parts.map(([key, label]) => pyDict([['key', key], ['label', label]]))
    if (this.stacked) out.stacked = true
    if (this.type === 'track') {
      out.min = this.min
      out.max_derived = this.maxDerived
    }
    if (this.type === 'list') {
      out.row_key = this.rowKey
      out.fields = this.fields.map((f) => f.asJson())
    }
    if (this.default !== null) out.default = this.default
    if (this.roll.length) out.roll = pyDict(this.roll)
    return out
  }
}

/** One value of a `string`, `integer`, `boolean`, `choice` or `track` field as text, for example `3/5` or `yes`. */
export function cellText(spec: FieldSpec, value: PyValue): string {
  if (spec.type === 'track' && value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return `${pyStr(value.value)}/${pyStr(value.max)}`
  }
  if (spec.type === 'boolean') return truthy(value) ? 'yes' : 'no'
  return pyStr(value)
}

/** One row of the list `spec` on one line: its key, then each other cell, for example `Rope (Count 1, Wear 0/3)`. */
export function rowText(spec: FieldSpec, row: Record<string, PyValue>): string {
  const cells = spec.fields
    .filter((f) => f.key !== spec.rowKey && Object.hasOwn(row, f.key))
    .map((f) => `${f.label} ${cellText(f, row[f.key])}`)
  const key = pyStr(spec.rowKey === null ? '' : Object.hasOwn(row, spec.rowKey) ? row[spec.rowKey] : '')
  return cells.length ? `${key} (${cells.join(', ')})` : key
}

/**
 * Check each spec dict and return the `FieldSpec`s in order. Throws `PluginError` for the first bad one.
 * `specs` is `key -> spec` in display order.
 */
export function parseFields(specs: PyDict<FieldSpecData>, plugin: string | null = null): FieldSpec[] {
  return Object.entries(specs).map(([key, spec]) => parseOne(key, spec, plugin))
}

function parseOne(key: string, spec: FieldSpecData, plugin: string | null, rowOf: FieldSpec | null = null): FieldSpec {
  const where = rowOf === null ? `field '${key}'` : `field '${rowOf.key}', sub-field '${key}'`
  const fail = (problem: string): PluginError => new PluginError(`${where}: ${problem}`)

  const types: readonly string[] = rowOf === null ? FIELD_TYPES : ROW_TYPES
  const allowed = rowOf === null ? KEYS : ROW_KEYS
  const unknown = Object.keys(spec).filter((k) => !allowed.includes(k))
  if (unknown.length) throw fail(`unknown keys ${unknown.slice().sort(byCodePoint).join(', ')}`)
  const kind = spec.type
  if (!(types as readonly unknown[]).includes(kind)) {
    throw fail(`type ${pyRepr(kind)} is not one of ${types.join(', ')}`)
  }
  const label = spec.label
  if (typeof label !== 'string' || !label) throw fail('needs a label')
  if (rowOf === null && !Object.hasOwn(spec, 'edit')) {
    throw fail(`needs an edit kind, one of ${EDIT_KINDS.join(', ')}`)
  }
  const edit = rowOf === null ? spec.edit : rowOf.edit
  if (!(EDIT_KINDS as readonly unknown[]).includes(edit)) {
    throw fail(`edit kind ${pyRepr(edit)} is not one of ${EDIT_KINDS.join(', ')}`)
  }
  const given = spec.choices
  const choices = iterate(truthy(given) ? given : []).map((c) => pyStr(c))
  if (kind === 'choice' && choices.length === 0) throw fail('a choice field needs choices')
  const parts = entriesOf(spec.parts).map(([k, v]) => [pyStr(k), pyStr(v)] as [string, string])
  if (kind === 'group' && parts.length === 0) throw fail('a group field needs parts')
  const minimum = spec.min
  if (kind === 'track' && !isWholeNumber(minimum)) {
    throw fail('a track field needs an integer min')
  }
  const default_ = spec.default
  if (default_ !== null && default_ !== undefined && (kind !== 'integer' || !isWholeNumber(default_))) {
    throw fail('a default is an integer, on an integer sub-field')
  }
  const field = new FieldSpec(
    key, kind as string, label, edit as string, truthy(spec.card ?? false), choices, parts,
    kind === 'track' ? (minimum as number) : null, truthy(spec.max_derived ?? false), plugin, [], null,
    parseRoll(spec.roll, kind as string, fail), default_ ?? null, truthy(spec.stacked ?? false),
  )
  if (kind !== 'list') return field
  const rows = spec.fields as PyDict<FieldSpecData> | null | undefined
  if (rows === null || typeof rows !== 'object' || Array.isArray(rows) || Object.keys(rows).length === 0) {
    throw fail('a list field needs fields, its sub-fields')
  }
  const subs = Object.entries(rows).map(([k, v]) => parseOne(k, v, null, field))
  const rowKey = spec.row_key
  const keyed = subs.find((f) => f.key === rowKey)
  if (keyed === undefined) throw fail('a list field needs a row_key that names one of its fields')
  if (keyed.type !== 'string' && keyed.type !== 'integer') {
    throw fail(`the row key '${pyStr(rowKey)}' must be a string or an integer sub-field`)
  }
  return new FieldSpec(
    field.key, field.type, field.label, field.edit, field.card, field.choices, field.parts, field.min, field.maxDerived,
    field.plugin, subs, rowKey as string, field.roll, field.default,
  )
}

function parseRoll(roll: PyValue, kind: string, fail: (problem: string) => PluginError): [string, string][] {
  if (roll === null || roll === undefined) return []
  const shape = `a roll is a dict of ${[...ROLL_KEYS].sort(byCodePoint).join(', ')}`
  if (typeof roll !== 'object' || Array.isArray(roll) || Object.keys(roll).some((k) => !ROLL_KEYS.includes(k))) {
    throw fail(shape)
  }
  const values = Object.values(roll)
  if (!values.every((v) => typeof v === 'string' && truthy(v)) || !Object.hasOwn(roll, 'procedure')) {
    throw fail('a roll needs a procedure name, and each of its keys a string')
  }
  if (kind === 'group' && !Object.hasOwn(roll, 'part')) {
    throw fail('the roll of a group field names the input that each part fills')
  }
  if (kind !== 'group' && Object.hasOwn(roll, 'part')) {
    throw fail('only the roll of a group field has a part input')
  }
  return (['procedure', 'member', 'part'] as const)
    .filter((k) => Object.hasOwn(roll, k))
    .map((k) => [k, (roll as Record<string, string>)[k]!])
}

/** The items of a truthy `value` as Python's `for` loop gives them: a list as it is, a string as its characters. */
function iterate(value: PyValue): PyValue[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string') return [...value]
  return Object.keys(value ?? {})
}

function entriesOf(value: PyValue): [PyValue, PyValue][] {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return []
  return Object.entries(value)
}
