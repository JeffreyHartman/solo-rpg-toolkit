/**
 * The party gear and the party coins, which the engine owns (ADR 0009), ported from `gear.py`. #154 ports the rest
 * of the module: `GEAR_FOUND`, `applyGearFound`, `addGear` and `removeGear`.
 */
import { FieldSpec, parseFields, type FieldSpecData } from './fields.ts'
import { PluginError } from './errors.ts'
import { pyDict, type PyDict } from './python.ts'
import type { State } from './state.ts'

/** The `who` of a `set_field` or `edit` command whose subject is the party, not one member (#154). */
export const PARTY = 'party'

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
