/**
 * The OSE answer to a light request: the burn time of a torch or a lantern, the gear that lighting it uses, and the turn
 * it takes in a fight.
 */
import { IllegalActionError } from '../../../packages/server/src/errors.ts'
import type { EngineEvent } from '../../../packages/server/src/events.ts'
import { itemsOf, takeItem } from '../../../packages/server/src/items.ts'
import { LIGHT_LIT } from '../../../packages/server/src/light.ts'
import { member, PARTY } from '../../../packages/server/src/party.ts'
import type { Responder } from '../../../packages/server/src/registry.ts'
import type { Item, Member, State } from '../../../packages/server/src/state.ts'
import { withArticle } from '../../../packages/server/src/words.ts'
import { takeMemberTurn } from './combat.ts'
import { findEquipment, type EquipmentRow } from './equipment.ts'

type LightSource = EquipmentRow & { burn_turns: number }

/** The rows of the light sources by the name of the source. The one that burns the shortest is first, which the light line offers. */
export function lightSources(equipment: readonly EquipmentRow[]): Map<string, LightSource> {
  const sources = equipment.filter((row): row is LightSource => row.burn_turns !== undefined)
  return new Map(sources.sort((a, b) => a.burn_turns - b.burn_turns).map((row) => [row.name.toLowerCase(), row]))
}

/** Answer `light_requested` with the burn time of a torch or a lantern, named in any case. A correction uses no gear and no turn. */
export function lightResponder(equipment: readonly EquipmentRow[]): Responder<EngineEvent<'light_requested'>> {
  const sources = lightSources(equipment)
  return (state, { who, source: named, correction }, ctx) => {
    const source = named.toLowerCase()
    const row = sources.get(source)
    if (row === undefined) throw new IllegalActionError(`OSE has no burn time for '${named}' (known: ${[...sources.keys()].join(', ')})`)
    const bearer = member(state, who)
    const turns = row.burn_turns
    const lit = (text: string) => ({ type: LIGHT_LIT, source, bearer: bearer.id, amount: turns, unit: 'turn', text })
    if (correction) return [lit(`${bearer.name}'s ${source} burns for ${turns} turns.`)]
    return takeMemberTurn(state, bearer.id, ctx, () => [lit(useGear(equipment, state, bearer, row))])
  }
}

/** Use one torch, or one oil flask for a lantern, and return the line that says so. */
function useGear(equipment: readonly EquipmentRow[], state: State, bearer: Member, row: LightSource): string {
  const source = row.name.toLowerCase()
  const fuel = equipment.find(({ feeds }) => feeds === source)
  const stacks = carriedGear(equipment, state, bearer, row)
  const used = fuel === undefined ? stacks : carriedGear(equipment, state, bearer, fuel)
  takeItem(state, used[0]!, 1)
  const fed = fuel === undefined ? '' : ` with ${withArticle(fuel.name.toLowerCase())}`
  const from = used[0]!.carrier === PARTY ? ' from the party gear' : ''
  return `${bearer.name} lights a ${source}${fed}${from} (${used.reduce((sum, i) => sum + i.quantity, 0)} left).`
}

/** The items of the equipment row `row` that `bearer` carries, or else those of the party gear. */
function carriedGear(equipment: readonly EquipmentRow[], state: State, bearer: Member, row: EquipmentRow): Item[] {
  for (const carrier of [bearer.id, PARTY]) {
    const found = itemsOf(state, carrier).filter((i) => findEquipment(equipment, i.name) === row)
    if (found.length) return found
  }
  throw new IllegalActionError(`${bearer.name} carries no ${row.name.toLowerCase()}, and the party gear holds none`)
}
