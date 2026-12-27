/**
 * Item records, which the engine owns (ADR 0011).
 *
 * `state.items` is a list of `{id, name, quantity, carrier, kind, data}`. `carrier` is a member id or `party`. The
 * engine gives each item an id such as `i1` with `nextId` and never reuses one. It never joins two items: each add
 * makes a new record, and a quantity of 0 removes the record. No screen shows an item id.
 *
 * The player changes the items of a sheet with `set_field` on the field `items`, which `itemEdit` runs:
 *
 * - `{op: "add", value: {name, quantity?}}` adds a record to `who`. The quantity defaults to 1.
 * - `{op: "remove", row: id}` removes the record.
 * - `{row: id, cell: "name" | "quantity", value}` changes one cell. A quantity of 0 removes the record.
 * - `{row: id, cell: "kind", value}` changes the kind, and gives the item the empty data of the new kind.
 * - `{row: id, cell: <field of its kind>, part?, value}` changes one field of the data. `part` is `value` or `max` of
 *   a track field. A `one_per_carrier` field set to true is set to false on the other items of the kind that `who`
 *   carries.
 *
 * Each returns one "Player edit" mechanics card with `who`, `field`, `op`, `row` (the item id), `cell`, `old` and
 * `new`, as a list edit of `fieldedits.ts` does.
 */
import { given, setTrack, shownValue, wholeNumber } from './cells.ts'
import { FieldSpec } from './fields.ts'
import { IllegalActionError } from './errors.ts'
import type { ItemKinds } from './item-kinds.ts'
import { maps } from './mapstate.ts'
import { member, PARTY } from './party.ts'
import { isWholeNumber, pyDict, pyOr, pyRepr, pyStr, pyStrip, type PyValue } from './python.ts'
import { nextId, noRoll, type Event, type Item, type State } from './state.ts'

export type { Item }

/** The prefix of an item id. */
const ITEM_ID_PREFIX = 'i'

/** The key of the items section of each sheet, which a ruleset field cannot take. */
export const ITEMS = 'items'

/**
 * The items section of a character sheet and of the party sheet. Its row key `id` is no column, so the sheet names
 * each row by its first column, the name.
 */
export const ITEMS_SPEC = new FieldSpec(ITEMS, 'list', 'Items', 'correction', false, [], [], null, false, null, [
  new FieldSpec('name', 'string', 'Item', 'correction', false),
  new FieldSpec('quantity', 'integer', 'Quantity', 'correction', false, [], [], null, false, null, [], null, [], 1),
], 'id')

/** The items of `state`, made empty when it has none. */
export function allItems(state: State): Item[] {
  return (state.items ??= [])
}

/** The items that `carrier`, a member id or `party`, carries, in the order of `state.items`. */
export function itemsOf(state: State, carrier: string): Item[] {
  return allItems(state).filter((i) => i.carrier === carrier)
}

/** Refuse a `carrier` that is neither `party` nor a member id, with the error of `member`. */
export function checkCarrier(state: State, carrier: unknown): string {
  if (carrier === PARTY) return PARTY
  return member(state, carrier).id
}

/** How a text names `carrier`: "the party", the member's name, the body of a member who left the party, or "nobody" with no body. */
export function carrierName(state: State, carrier: string): string {
  if (carrier === PARTY) return 'the party'
  const found = state.party.members.find((m) => m.id === carrier)
  if (found !== undefined) return found.name
  const tokens = Object.values(maps(state)).flatMap((map) => map.tokens)
  return tokens.find((t) => t.kind === 'body' && t.ref === carrier)?.label ?? 'nobody'
}

/** An item as a text names it: its name, with ` xN` when it is a stack, for example "Torch x6". */
export function itemText(name: string, quantity: number): string {
  return quantity === 1 ? name : `${name} x${quantity}`
}

/**
 * Add a new item record on `carrier`, a member id or `party`, with `kind` and `data` as they are, and return it. It
 * never joins an item of the same name. Throws `IllegalActionError` for an empty name or a quantity below 1.
 */
export function addItem(
  state: State,
  carrier: string,
  name: string,
  quantity: number,
  kind: string,
  data: Record<string, PyValue>,
): Item {
  const clean = pyStrip(name)
  if (!clean) throw new IllegalActionError('an item needs a name')
  if (!isWholeNumber(quantity) || quantity < 1) throw new IllegalActionError(`an item needs a quantity of 1 or more, got ${pyRepr(quantity)}`)
  const added = pyDict<PyValue>([
    ['id', nextId(state, ITEM_ID_PREFIX)], ['name', clean], ['quantity', quantity], ['carrier', checkCarrier(state, carrier)],
    ['kind', kind], ['data', pyDict(Object.entries(data))],
  ]) as unknown as Item
  allItems(state).push(added)
  return added
}

/**
 * Add a new item record as `addItem` does, of `kind` with `data` checked against that kind (`ItemKinds.checkData`).
 * With no `kind`, the item catalogue gives the kind for `name` and each field that `data` leaves out, or the item gets the
 * default kind. Throws `IllegalActionError` for data that the kind does not take.
 */
export function addCheckedItem(
  state: State,
  kinds: ItemKinds,
  carrier: string,
  name: string,
  quantity = 1,
  kind?: unknown,
  data?: unknown,
): Item {
  const listed = kind === undefined ? kinds.catalogue(pyStrip(name)) : null
  const { key: checked, onePerCarrier } = kinds.kind(kind ?? listed?.kind ?? kinds.defaultKind)
  const added = addItem(state, carrier, name, quantity, checked, kinds.checkData(checked, data ?? {}, listed?.data))
  for (const key of onePerCarrier) clearOthers(state, added, key)
  return added
}

/**
 * Set the `one_per_carrier` field `key` to false on each other item of the kind of `target` that its carrier carries,
 * when `target` has it true, and return those items.
 */
function clearOthers(state: State, target: Item, key: string): Item[] {
  if (target.data[key] !== true) return []
  const others = itemsOf(state, target.carrier).filter((i) => i !== target && i.kind === target.kind && i.data[key] === true)
  for (const other of others) other.data[key] = false
  return others
}

/** Set each `one_per_carrier` field of `target` to false, as an item that changes hands arrives. */
export function arriveCleared(kinds: ItemKinds, target: Item): void {
  const kind = kinds.kinds.find((k) => k.key === target.kind)
  for (const key of kind?.onePerCarrier ?? []) if (Object.hasOwn(target.data, key)) target.data[key] = false
}

/** The item with the id `id`. An unknown id throws `IllegalActionError` that lists each item and its id. */
export function item(state: State, id: unknown): Item {
  const found = allItems(state).find((i) => i.id === id)
  if (found !== undefined) return found
  const listed = allItems(state).map((i) => `${i.id} (${i.name}, ${carrierName(state, i.carrier)})`).join(', ')
  const named = allItems(state).some((i) => i.name === id) ? `'${pyStr(id)}' is a name, not an id` : `no item has the id '${pyStr(id)}'`
  throw new IllegalActionError(listed ? `${named}; name an item by id: ${listed}` : `${named}; nobody carries an item`)
}

/** Set the quantity of `target` to `quantity`, and remove the record at 0. */
export function setQuantity(state: State, target: Item, quantity: number): void {
  if (!isWholeNumber(quantity) || quantity < 0) throw new IllegalActionError(`a quantity is a whole number of 0 or more, got ${pyRepr(quantity)}`)
  target.quantity = quantity
  if (quantity === 0) allItems(state).splice(allItems(state).indexOf(target), 1)
}

/**
 * Take `quantity` of `target`, or all of it when `quantity` is null, and return how many it took. Throws
 * `IllegalActionError` for a quantity below 1 or above what the item holds.
 */
export function takeItem(state: State, target: Item, quantity: number | null = null): number {
  const taken = quantity ?? target.quantity
  if (!isWholeNumber(taken) || taken < 1) throw new IllegalActionError(`take a quantity of 1 or more, got ${pyRepr(taken)}`)
  if (taken > target.quantity) throw new IllegalActionError(`${target.name} has a quantity of only ${target.quantity}`)
  setQuantity(state, target, target.quantity - taken)
  return taken
}

/** Run a player's `set_field` on the field `items` of `who`, a member id or `party`, as the module doc says. */
export function itemEdit(state: State, command: Record<string, unknown>, kinds: ItemKinds): Event[] {
  const who = checkCarrier(state, command.who)
  const shownName = who === PARTY ? 'Party' : member(state, who).name
  const op = pyOr(command.op, 'set')
  const cell = op === 'set' ? given(command, 'cell') : null
  const { old, new_, row, change } = itemChange(state, command, kinds, who, op, cell)
  return [{
    type: 'mechanics', procedure: 'set_field', outcome: 'edit', ...noRoll(),
    who, field: ITEMS, op, row, cell, part: null, old, new: new_, text: `Player edit. ${shownName}: ${change}`,
  }]
}

/** What one item edit changed: the old and new value, the item id and the change text of its card. */
interface ItemChange {
  old: unknown
  new_: unknown
  row: string
  change: string
}

function itemChange(state: State, command: Record<string, unknown>, kinds: ItemKinds, who: string, op: unknown, cell: unknown): ItemChange {
  if (op === 'add') return addEdit(state, kinds, who, given(command, 'value'))
  if (op === 'remove') return removeEdit(state, carried(state, who, given(command, 'row')))
  if (op === 'set') {
    const target = carried(state, who, given(command, 'row'))
    const value = given(command, 'value')
    const [old, new_, change] = cell === 'name' ? nameEdit(target, value)
      : cell === 'quantity' ? quantityEdit(state, target, value)
        : cell === 'kind' ? kindEdit(kinds, target, value)
          : dataEdit(state, kinds, target, cell, given(command, 'part'), value)
    return { old, new_, row: target.id, change }
  }
  throw new IllegalActionError(`an item edit adds an item, removes one, or changes a cell, not ${pyRepr(op)}`)
}

function addEdit(state: State, kinds: ItemKinds, who: string, value: unknown): ItemChange {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new IllegalActionError(`a new item is a name and a quantity, got ${pyRepr(value)}`)
  }
  const cells = value as Record<string, unknown>
  const quantity = Object.hasOwn(cells, 'quantity') && cells.quantity !== null ? wholeNumber('Quantity', cells.quantity) : 1
  const added = addCheckedItem(state, kinds, who, pyStr(pyOr(cells.name, '')), quantity)
  return { old: null, new_: rowOf(added), row: added.id, change: `Items + ${itemText(added.name, added.quantity)}` }
}

function removeEdit(state: State, target: Item): ItemChange {
  const edit = { old: rowOf(target), new_: null, row: target.id, change: `Items − ${itemText(target.name, target.quantity)}` }
  setQuantity(state, target, 0)
  return edit
}

function nameEdit(target: Item, value: unknown): [unknown, unknown, string] {
  const old = target.name
  const name = pyStrip(pyStr(pyOr(value, '')))
  if (!name) throw new IllegalActionError('an item needs a name')
  target.name = name
  return [old, name, `Items ${old} Item ${old} → ${name}`]
}

function quantityEdit(state: State, target: Item, value: unknown): [unknown, unknown, string] {
  const old = target.quantity
  const quantity = wholeNumber('Quantity', value)
  setQuantity(state, target, quantity)
  return [old, quantity, `Items ${target.name} Quantity ${pyStr(old)} → ${pyStr(quantity)}`]
}

/** Change the kind of `target`, which gives it the empty data of the new kind. */
function kindEdit(kinds: ItemKinds, target: Item, value: unknown): [unknown, unknown, string] {
  const kind = kinds.kind(value)
  const old = kindLabel(kinds, target.kind)
  target.data = kinds.checkData(kind.key)
  target.kind = kind.key
  return [old, kind.label, `Items ${target.name} Kind ${old} → ${kind.label}`]
}

/** Change the data field `cell` of `target` and return the old value, the new value and the change text. */
function dataEdit(state: State, kinds: ItemKinds, target: Item, cell: unknown, part: unknown, value: unknown): [unknown, unknown, string] {
  const kind = kinds.kinds.find((k) => k.key === target.kind)
  const field = kind?.fields.find((f) => f.key === cell)
  if (field === undefined) throw new IllegalActionError(`Items has no sub-field ${pyRepr(cell)}`)
  let old: unknown
  let new_: unknown
  if (field.type === 'track') {
    ;[old, new_] = setTrack(target.data, field, part, value, true)
  } else {
    if (part !== null) throw new IllegalActionError(`${field.label} has no parts`)
    old = Object.hasOwn(target.data, field.key) ? target.data[field.key] : null
    new_ = kinds.checkData(target.kind, { [field.key]: value })[field.key]
    target.data[field.key] = new_
  }
  const cleared = kind!.onePerCarrier.includes(field.key) ? clearOthers(state, target, field.key) : []
  const also = cleared.map((other) => `. ${other.name} ${field.label} yes → no`).join('')
  return [old, new_, `Items ${target.name} ${field.label} ${shownValue(old)} → ${shownValue(new_)}${also}`]
}

/** The label of the kind `key`, or the key of a kind that the ruleset does not declare. */
function kindLabel(kinds: ItemKinds, key: string): string {
  return kinds.kinds.find((k) => k.key === key)?.label ?? key
}

/** The item `id`, which `who`, a member id or `party`, must carry. */
export function carried(state: State, who: string, id: unknown): Item {
  const target = item(state, id)
  if (target.carrier !== who) {
    throw new IllegalActionError(`${carrierName(state, who)} does not carry ${target.name}; ${carrierName(state, target.carrier)} does`)
  }
  return target
}

function rowOf(target: Item): Record<string, PyValue> {
  return pyDict<PyValue>([['name', target.name], ['quantity', target.quantity]])
}
