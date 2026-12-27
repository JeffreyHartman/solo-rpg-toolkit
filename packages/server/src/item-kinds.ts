/**
 * The item kinds of the ruleset (ADR 0011): each kind has a key, a label and the field specs of the `data` of its
 * items. The ruleset declares them with `Registry.setItemKinds` and names one default kind. A campaign whose ruleset
 * declares none has the one engine kind `item`, with no fields.
 *
 * A plugin writes each kind as `{label, fields?}`, where `fields` is `key -> sub-field spec` in display order, in the
 * format of a `list` sub-field of `fields.ts`: `type` (`string`, `integer`, `boolean`, `choice` or `track`), `label`,
 * and the `choices`, `min`, `max_derived` and `default` of its type, with no `edit`. Every field takes the edit kind
 * of the items section, `correction`. Three keys belong to the fields of a kind only:
 *
 * - `dice: true` on a `string` field: its value is dice notation such as `1d8`, or empty.
 * - `one_per_carrier: true` on a `boolean` field: of the items of the kind that one carrier carries, at most one has it
 *   true. Setting it on one item clears it on the others, and an item that changes hands arrives with it false.
 * - `mirrored: {section, key, label, sum}` on an `integer` field: while the campaign option `section.key` is on, the
 *   sheet shows `sum` less the value, under `label`. The state keeps the value.
 */
import { cellValue, emptyCell, isDict } from './cells.ts'
import { DiceError, parseDice } from './dice.ts'
import { IllegalActionError, PluginError } from './errors.ts'
import { parseFields, type FieldSpec, type FieldSpecData } from './fields.ts'
import type { MirroredField } from '@solo-rpg/shared/protocol'
import { byCodePoint, pyDict, pyRepr, pyStr, truthy, type PyDict, type PyValue } from './python.ts'

/** A kind as a plugin writes it. */
export interface ItemKindData {
  label: string
  fields?: PyDict<FieldSpecData>
}

/** What an item catalogue knows of a name: a kind of the ruleset, and the `data` that differs from the empty data of the kind. */
export interface CatalogueItem {
  kind: string
  data?: PyDict<PyValue>
}

/** The item catalogue of the ruleset: the kind and data of an item with the name `name`, or null for a name it does not know. */
export type ItemCatalogue = (name: string) => CatalogueItem | null

/** The keys of an item record, which no field of a kind can take, since a sheet cell names either. */
const RESERVED = ['id', 'name', 'quantity', 'carrier', 'kind', 'data']

/** The edit kind of every field of a kind: that of the engine's items section. */
const EDIT = 'correction'

/** The keys that only a field of a kind takes, and the field type each one is for. */
const KIND_FIELD_KEYS = { dice: 'string', one_per_carrier: 'boolean', mirrored: 'integer' } as const

/** One item kind, as `ItemKinds.parse` checked it. */
export class ItemKind {
  readonly key: string
  readonly label: string
  /** The fields of the `data` of an item of this kind, in display order. */
  readonly fields: FieldSpec[]
  /** The keys of the fields whose value is dice notation. */
  readonly dice: readonly string[]
  /** The keys of the boolean fields that at most one item of the kind on one carrier has true. */
  readonly onePerCarrier: readonly string[]
  /** How the sheet shows an integer field while a campaign option is on, by the key of the field. */
  readonly mirrored: Readonly<Record<string, MirroredField>>

  constructor(
    key: string, label: string, fields: FieldSpec[] = [], dice: readonly string[] = [], onePerCarrier: readonly string[] = [],
    mirrored: Readonly<Record<string, MirroredField>> = {},
  ) {
    this.key = key
    this.label = label
    this.fields = fields
    this.dice = dice
    this.onePerCarrier = onePerCarrier
    this.mirrored = mirrored
  }

  /** The kind as the browser gets it: `{key, label, fields}`. */
  asJson(): PyDict<PyValue> {
    const fields = this.fields.map((f) => {
      const json = f.asJson()
      const mirrored = this.mirrored[f.key]
      if (mirrored) json.mirrored = pyDict(Object.entries(mirrored))
      return json
    })
    return pyDict<PyValue>([['key', this.key], ['label', this.label], ['fields', fields]])
  }
}

/** The item kinds of a campaign, its default kind and its item catalogue. */
export class ItemKinds {
  readonly kinds: readonly ItemKind[]
  /** The kind of an item that names none and that the catalogue does not know. */
  readonly defaultKind: string
  readonly catalogue: ItemCatalogue

  constructor(kinds: readonly ItemKind[], defaultKind: string, catalogue: ItemCatalogue = () => null) {
    this.kinds = kinds
    this.defaultKind = defaultKind
    this.catalogue = catalogue
  }

  /** Check the kinds that a plugin writes, `key -> {label, fields?}`, and its default kind. Throws `PluginError`. */
  static parse(specs: PyDict<ItemKindData>, defaultKind: string, catalogue?: ItemCatalogue): ItemKinds {
    const kinds = Object.entries(specs).map(([key, spec]) => parseKind(key, spec))
    if (kinds.length === 0) throw new PluginError('the item kinds need at least one kind')
    if (!kinds.some((k) => k.key === defaultKind)) {
      throw new PluginError(`the default item kind '${defaultKind}' is not one of ${kinds.map((k) => k.key).join(', ')}`)
    }
    return new ItemKinds(kinds, defaultKind, catalogue)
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
   * The data of an item of kind `key`: each field of `data` over those of `listed`, checked against the kind, and the
   * empty value of its type for each field that both leave out. Throws `IllegalActionError` for an unknown kind, a key
   * that the kind has no field for, or a value that its field does not take.
   */
  checkData(key: unknown, data: unknown = {}, listed: PyDict<PyValue> = pyDict()): PyDict<PyValue> {
    const kind = this.kind(key)
    if (!isDict(data)) throw new IllegalActionError(`the data of an item is a set of fields, got ${pyRepr(data)}`)
    const given = pyDict([...Object.entries(listed), ...Object.entries(data)])
    const unknown = Object.keys(given).filter((k) => !kind.fields.some((f) => f.key === k))
    if (unknown.length) {
      throw new IllegalActionError(`the item kind '${kind.key}' has no field ${unknown.slice().sort(byCodePoint).map((k) => pyRepr(k)).join(', ')}`)
    }
    const checked = pyDict<PyValue>(kind.fields.map((f) => [
      f.key, (Object.hasOwn(given, f.key) ? cellValue(f, f.label, given[f.key]) : emptyCell(f)) as PyValue,
    ]))
    for (const f of kind.fields.filter((field) => kind.dice.includes(field.key))) checkDice(f.label, checked[f.key])
    return checked
  }

  asJson(): PyValue[] {
    return this.kinds.map((k) => k.asJson())
  }
}

/** The key of the one engine kind, in a campaign whose ruleset declares no item kinds. */
export const ENGINE_KIND = 'item'

/** The item kinds of a campaign whose ruleset declares none. */
export const ENGINE_ITEM_KINDS = new ItemKinds([new ItemKind(ENGINE_KIND, 'Item')], ENGINE_KIND)

/** Refuse a value of a dice field that is neither empty nor dice notation. */
function checkDice(label: string, value: PyValue): void {
  if (value === '') return
  try {
    parseDice(value)
  } catch (error) {
    if (error instanceof DiceError) throw new IllegalActionError(`${label} is dice notation such as 1d8, got ${pyRepr(value)}`)
    throw error
  }
}

/** The keys of the fields of `given` that set the kind-only key `option`, which a field of another type cannot set. */
function fieldsWith(kind: string, given: PyDict<FieldSpecData>, option: keyof typeof KIND_FIELD_KEYS): string[] {
  const keys = Object.keys(given).filter((k) => truthy(given[k]![option] ?? false))
  const wrong = keys.find((k) => given[k]!.type !== KIND_FIELD_KEYS[option])
  if (wrong !== undefined) throw new PluginError(`item kind '${kind}', field '${wrong}': ${option} is for a ${KIND_FIELD_KEYS[option]} field`)
  return keys
}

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
  const dice = fieldsWith(key, given, 'dice')
  const onePerCarrier = fieldsWith(key, given, 'one_per_carrier')
  const mirrored = pyDict(fieldsWith(key, given, 'mirrored').map((k) => [k, given[k]!.mirrored as unknown as MirroredField]))
  const subFields = Object.entries(given).map(([k, field]) => [k, withoutKindKeys(field)] as const)
  // A list spec checks the fields as sub-fields. Its row key `name` is no field of the kind, so it is cut off again.
  const fields = pyDict<FieldSpecData>([['name', { type: 'string', label: 'Name' }], ...subFields])
  const [list] = parseFields(pyDict([[key, { type: 'list', label: spec.label, edit: EDIT, row_key: 'name', fields }]]))
  return new ItemKind(key, pyStr(spec.label), list!.fields.slice(1), dice, onePerCarrier, mirrored)
}

function withoutKindKeys(field: FieldSpecData): FieldSpecData {
  return pyDict(Object.entries(field).filter(([k]) => !Object.hasOwn(KIND_FIELD_KEYS, k)))
}
