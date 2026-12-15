/**
 * The item kinds of the ruleset (ADR 0011): each kind has a key, a label and the field specs of the `data` of its
 * items. The ruleset declares them with `Registry.setItemKinds` and names one default kind. A campaign whose ruleset
 * declares none has the one engine kind `item`, with no fields.
 *
 * A plugin writes each kind as `{label, fields?}`, where `fields` is `key -> sub-field spec` in display order, in the
 * format of a `list` sub-field of `fields.ts`: `type` (`string`, `integer`, `boolean`, `choice` or `track`), `label`,
 * and the `choices`, `min`, `max_derived` and `default` of its type, with no `edit`. Every field takes the edit kind
 * of the items section, `correction`.
 */
import { cellValue, emptyCell, isDict } from './cells.ts'
import { IllegalActionError, PluginError } from './errors.ts'
import { parseFields, type FieldSpec, type FieldSpecData } from './fields.ts'
import { byCodePoint, pyDict, pyRepr, pyStr, type PyDict, type PyValue } from './python.ts'

/** A kind as a plugin writes it. */
export interface ItemKindData {
  label: string
  fields?: PyDict<FieldSpecData>
}

/** The keys of an item record, which no field of a kind can take, since a sheet cell names either. */
const RESERVED = ['id', 'name', 'quantity', 'carrier', 'kind', 'data']

/** The edit kind of every field of a kind: that of the engine's items section. */
const EDIT = 'correction'

/** One item kind, as `ItemKinds.parse` checked it. */
export class ItemKind {
  readonly key: string
  readonly label: string
  /** The fields of the `data` of an item of this kind, in display order. */
  readonly fields: FieldSpec[]

  constructor(key: string, label: string, fields: FieldSpec[] = []) {
    this.key = key
    this.label = label
    this.fields = fields
  }

  /** The kind as the browser gets it: `{key, label, fields}`. */
  asJson(): PyDict<PyValue> {
    return pyDict<PyValue>([['key', this.key], ['label', this.label], ['fields', this.fields.map((f) => f.asJson())]])
  }
}

/** The item kinds of a campaign and its default kind. */
export class ItemKinds {
  readonly kinds: readonly ItemKind[]
  /** The kind of an item that names none. */
  readonly defaultKind: string

  constructor(kinds: readonly ItemKind[], defaultKind: string) {
    this.kinds = kinds
    this.defaultKind = defaultKind
  }

  /** Check the kinds that a plugin writes, `key -> {label, fields?}`, and its default kind. Throws `PluginError`. */
  static parse(specs: PyDict<ItemKindData>, defaultKind: string): ItemKinds {
    const kinds = Object.entries(specs).map(([key, spec]) => parseKind(key, spec))
    if (kinds.length === 0) throw new PluginError('the item kinds need at least one kind')
    if (!kinds.some((k) => k.key === defaultKind)) {
      throw new PluginError(`the default item kind '${defaultKind}' is not one of ${kinds.map((k) => k.key).join(', ')}`)
    }
    return new ItemKinds(kinds, defaultKind)
  }

  /** The kind `key`. Throws `IllegalActionError` that lists the kinds. */
  kind(key: unknown): ItemKind {
    const found = this.kinds.find((k) => k.key === key)
    if (found === undefined) {
      throw new IllegalActionError(`no item kind ${pyRepr(key)}; the kinds are ${this.kinds.map((k) => k.key).join(', ')}`)
    }
    return found
  }

  /**
   * The data of an item of kind `key`: each field of `data` checked against the kind, and the empty value of its
   * type for each field that `data` leaves out. Throws `IllegalActionError` for an unknown kind, a key that the kind
   * has no field for, or a value that its field does not take.
   */
  checkData(key: unknown, data: unknown = {}): PyDict<PyValue> {
    const kind = this.kind(key)
    if (!isDict(data)) throw new IllegalActionError(`the data of an item is a set of fields, got ${pyRepr(data)}`)
    const unknown = Object.keys(data).filter((k) => !kind.fields.some((f) => f.key === k))
    if (unknown.length) {
      throw new IllegalActionError(`the item kind '${kind.key}' has no field ${unknown.slice().sort(byCodePoint).map((k) => pyRepr(k)).join(', ')}`)
    }
    return pyDict<PyValue>(kind.fields.map((f) => [
      f.key, (Object.hasOwn(data, f.key) ? cellValue(f, f.label, data[f.key]) : emptyCell(f)) as PyValue,
    ]))
  }

  asJson(): PyValue[] {
    return this.kinds.map((k) => k.asJson())
  }
}

/** The key of the one engine kind, in a campaign whose ruleset declares no item kinds. */
export const ENGINE_KIND = 'item'

/** The item kinds of a campaign whose ruleset declares none. */
export const ENGINE_ITEM_KINDS = new ItemKinds([new ItemKind(ENGINE_KIND, 'Item')], ENGINE_KIND)

function parseKind(key: string, spec: ItemKindData): ItemKind {
  if (!isDict(spec) || typeof spec.label !== 'string' || !spec.label) {
    throw new PluginError(`item kind '${key}' needs a label`)
  }
  const extra = Object.keys(spec).filter((k) => k !== 'label' && k !== 'fields')
  if (extra.length) throw new PluginError(`item kind '${key}': unknown keys ${extra.slice().sort(byCodePoint).join(', ')}`)
  const given = spec.fields ?? pyDict<FieldSpecData>()
  const taken = Object.keys(given).filter((k) => RESERVED.includes(k))
  if (taken.length) throw new PluginError(`item kind '${key}': '${taken[0]!}' is a key of the item record, not a field`)
  if (Object.keys(given).length === 0) return new ItemKind(key, pyStr(spec.label))
  // A list spec checks the fields as sub-fields. Its row key `name` is no field of the kind, so it is cut off again.
  const fields = pyDict<FieldSpecData>([['name', { type: 'string', label: 'Name' }], ...Object.entries(given)])
  const [list] = parseFields(pyDict([[key, { type: 'list', label: spec.label, edit: EDIT, row_key: 'name', fields }]]))
  return new ItemKind(key, pyStr(spec.label), list!.fields.slice(1))
}
