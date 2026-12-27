/**
 * Found treasure and the coins, which the engine owns (ADR 0009, ADR 0011), ported from `gear.py`.
 *
 * `state.party.coins` and the `coins` of each member are `coin -> integer`, with the coins that the ruleset names with
 * `Registry.setCoins`. Any plugin reports found treasure with a `gear_found` event, which `gearFound` builds, and the
 * engine applies it with `applyGearFound` before the triggers of that event run. Its items become item records on the
 * party (`items.ts`).
 */
import { FieldSpec, parseFields, type FieldSpecData } from './fields.ts'
import { IllegalActionError, PluginError } from './errors.ts'
import type { ItemKinds } from './item-kinds.ts'
import { addCheckedItem, ITEMS, ITEMS_SPEC } from './items.ts'
import { PARTY } from './party.ts'
import { isWholeNumber, pyDict, pyGet, pyItem, pyRepr, pyStr, pyStrip, truthy, type PyValue } from './python.ts'
import type { Event, State } from './state.ts'

export const GEAR_FOUND = 'gear_found'

const COINS = 'coins'

/** The party sheet: a `coins` group of the ruleset's coins, the ruleset's own party fields, then the engine's items. */
export function partyFieldSpecs(coins: readonly [string, string][], rulesetFields: readonly FieldSpec[]): FieldSpec[] {
  checkEngineKeys('party', rulesetFields)
  return [...coinSpecs(coins), ...rulesetFields, ITEMS_SPEC]
}

/** A character sheet: the ruleset's member fields, then a `coins` group of the ruleset's coins and the engine's items. */
export function memberFieldSpecs(coins: readonly [string, string][], rulesetFields: readonly FieldSpec[]): FieldSpec[] {
  checkEngineKeys('member', rulesetFields)
  return [...rulesetFields, ...coinSpecs(coins), ITEMS_SPEC]
}

function checkEngineKeys(sheet: string, rulesetFields: readonly FieldSpec[]): void {
  const taken = rulesetFields.map((f) => f.key).filter((key) => key === ITEMS || key === COINS)
  if (taken.length) {
    throw new PluginError(`the engine owns the ${sheet} field '${taken[0]!}'; a ruleset names its coins with set_coins`)
  }
}

/** The `coins` group of a sheet, or no spec for a ruleset that names no coins. */
function coinSpecs(coins: readonly [string, string][]): FieldSpec[] {
  if (!coins.length) return []
  return parseFields(pyDict<FieldSpecData>([[COINS, { type: 'group', label: 'Coins', edit: 'correction', parts: pyDict(coins) }]]))
}

/**
 * Give the party and each member zero of each ruleset coin that they do not hold yet. The party always has a `coins`
 * map; a member gets one only when the ruleset names coins.
 */
export function startCoins(state: State, coins: readonly [string, string][]): void {
  const holders: Record<string, unknown>[] = [state.party, ...(coins.length ? state.party.members : [])]
  for (const holder of holders) {
    const held = (holder.coins ??= pyDict()) as Record<string, number>
    for (const [key] of coins) {
      if (!Object.hasOwn(held, key)) held[key] = 0
    }
  }
}

/**
 * The event that puts found treasure on the party: `coins` as `coin -> amount`, `items` as `{name, quantity, kind?,
 * data?}`. An item with no kind gets the kind and data that the item catalogue of the ruleset gives its name, or the
 * default kind, and the engine checks its data against its kind when it applies the event. `text` replaces the
 * default log line, "Found: 3 gp, Agate x2."
 */
export function gearFound(
  coins: Record<string, PyValue> | null = null,
  items: readonly Record<string, PyValue>[] = [],
  text: string | null = null,
): Event {
  const kept = pyDict<PyValue>(Object.entries(coins ?? {}).filter(([, v]) => truthy(v)))
  const rows = items.map((i) => pyDict<PyValue>([
    ['name', pyStr(pyItem(i, 'name'))], ['quantity', pyGet(i, 'quantity', 1)],
    ...(['kind', 'data'] as const).filter((key) => Object.hasOwn(i, key)).map((key) => [key, i[key]!] as [string, PyValue]),
  ]))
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
  return isWholeNumber(value)
}

/**
 * Add the coins and the items of a `gear_found` event to the party, each item as a new record of its kind in `kinds`.
 * A coin that the ruleset does not name becomes an item named after it, so no plugin loses treasure
 * to a ruleset with other coins. Throws `PluginError` for an item whose data does not match its kind.
 */
export function applyGearFound(state: State, event: Event, kinds: ItemKinds): void {
  const held = (state.party.coins ??= pyDict())
  for (const [key, amount] of Object.entries((pyGet(event, 'coins', pyDict()) as Record<string, number>))) {
    if (Object.hasOwn(held, key)) held[key]! += amount
    else addCheckedItem(state, kinds, PARTY, key, amount)
  }
  for (const row of pyGet(event, 'items', []) as Record<string, PyValue>[]) {
    try {
      addCheckedItem(state, kinds, PARTY, row.name as string, row.quantity as number, row.kind, row.data)
    } catch (error) {
      if (error instanceof IllegalActionError) throw new PluginError(`${GEAR_FOUND}: ${error.message}`)
      throw error
    }
  }
}
