/**
 * The party gear and the party coins, which the engine owns (ADR 0009), ported from `gear.py`.
 *
 * `state.party.gear` is a list of `{name, quantity}` rows that no one member carries. `state.party.coins` is
 * `coin -> integer`, with the coins that the ruleset names with `Registry.setCoins`. Any plugin reports found treasure
 * with a `gear_found` event, which `gearFound` builds, and the engine applies it with `applyGearFound` before the
 * triggers of that event run.
 */
import { FieldSpec, parseFields, type FieldSpecData } from './fields.ts'
import { IllegalActionError, PluginError } from './errors.ts'
import { pyDict, pyGet, pyItem, pyRepr, pyStr, pyStrip, truthy, type PyDict, type PyValue } from './python.ts'
import type { Event, State } from './state.ts'

export const GEAR_FOUND = 'gear_found'

/** The `who` of a `set_field` or `edit` command whose subject is the party, not one member. */
export const PARTY = 'party'

/** One row of the party gear. */
export interface GearRow {
  name: string
  quantity: number
}

/** The party, or any part of the state, that holds a `gear` list and `coins`. */
type Holder = { gear?: GearRow[]; coins?: Record<string, number>; [key: string]: unknown }

const GEAR_FIELDS: PyDict<FieldSpecData> = pyDict([
  ['gear', {
    type: 'list', label: 'Party gear', edit: 'correction', row_key: 'name',
    fields: pyDict<FieldSpecData>([
      ['name', { type: 'string', label: 'Item' }],
      ['quantity', { type: 'integer', label: 'Quantity' }],
    ]),
  }],
])

/** The party sheet: the engine's gear spec, a `coins` group of the ruleset's coins, then the ruleset's own party fields. */
export function partyFieldSpecs(coins: readonly [string, string][], rulesetFields: readonly FieldSpec[]): FieldSpec[] {
  const taken = rulesetFields.map((f) => f.key).filter((key) => key === 'gear' || key === 'coins')
  if (taken.length) {
    throw new PluginError(`the engine owns the party field '${taken[0]!}'; a ruleset names its coins with set_coins`)
  }
  const specs = pyDict<FieldSpecData>([...Object.entries(GEAR_FIELDS)])
  if (coins.length) {
    specs.coins = { type: 'group', label: 'Coins', edit: 'correction', parts: pyDict(coins) }
  }
  return [...parseFields(specs), ...rulesetFields]
}

/** Give the party an empty gear list and zero of each ruleset coin that it does not hold yet. */
export function startPartyGear(state: State, coins: readonly [string, string][]): void {
  const party = state.party
  party.gear ??= []
  const held = (party.coins ??= pyDict())
  for (const [key] of coins) {
    if (!Object.hasOwn(held, key)) held[key] = 0
  }
}

/**
 * The event that puts found treasure into the party gear: `coins` as `coin -> amount`, `items` as `{name, quantity}`.
 * `text` replaces the default log line, "Found: 3 gp, Agate x2."
 */
export function gearFound(
  coins: Record<string, PyValue> | null = null,
  items: readonly Record<string, PyValue>[] = [],
  text: string | null = null,
): Event {
  const kept = pyDict<PyValue>(Object.entries(coins ?? {}).filter(([, v]) => truthy(v)))
  const rows = items.map((i) => pyDict<PyValue>([['name', pyStr(pyItem(i, 'name'))], ['quantity', pyGet(i, 'quantity', 1)]]))
  for (const [key, amount] of Object.entries(kept)) {
    if (!isInt(amount) || amount < 0) {
      throw new PluginError(`gear_found: the amount of ${key} must be a whole number of 0 or more, got ${pyRepr(amount)}`)
    }
  }
  for (const row of rows) {
    if (!pyStrip(row.name as string) || !isInt(row.quantity) || row.quantity < 1) {
      throw new PluginError(`gear_found: an item needs a name and a quantity of 1 or more, got ${pyRepr(row)}`)
    }
  }
  if (text === null) {
    const parts = [
      ...Object.entries(kept).map(([key, amount]) => `${pyStr(amount)} ${key}`),
      ...rows.map((r) => `${r.name as string} x${pyStr(r.quantity)}`),
    ]
    text = `Found: ${parts.join(', ') || 'nothing'}.`
  }
  return { type: GEAR_FOUND, coins: kept, items: rows, text }
}

function isInt(value: PyValue): value is number {
  return typeof value === 'number' && Number.isInteger(value)
}

/**
 * Add the coins and the items of a `gear_found` event to the party. A coin that the ruleset does not name becomes a
 * gear row named after it, so no plugin loses treasure to a ruleset with other coins.
 */
export function applyGearFound(state: State, event: Event): void {
  const party = state.party as Holder
  const held = (party.coins ??= pyDict())
  for (const [key, amount] of Object.entries((pyGet(event, 'coins', pyDict()) as Record<string, number>))) {
    if (Object.hasOwn(held, key)) held[key]! += amount
    else addGear(party, key, amount)
  }
  for (const row of pyGet(event, 'items', []) as GearRow[]) addGear(party, row.name, row.quantity)
}

/** Add `quantity` of `name` to the party gear, to its row when one has that name. */
export function addGear(party: Holder, name: string, quantity = 1): void {
  const gear = (party.gear ??= [])
  const row = gear.find((r) => r.name === name)
  if (row === undefined) gear.push(pyDict<PyValue>([['name', name], ['quantity', quantity]]) as unknown as GearRow)
  else row.quantity += quantity
}

/** Take one `name` from the party gear and drop its row at 0. */
export function removeGear(party: Holder, name: string): void {
  const gear = party.gear ?? []
  const row = gear.find((r) => r.name === name)
  if (row === undefined) throw new IllegalActionError(`the party gear has no ${name}`)
  row.quantity -= 1
  if (row.quantity <= 0) gear.splice(gear.indexOf(row), 1)
}
