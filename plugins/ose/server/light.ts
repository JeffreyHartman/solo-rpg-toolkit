/**
 * The OSE answer to a light request: the burn time of a torch or a lantern, the gear that lighting it uses, and the turn
 * it takes in a fight.
 */
import { IllegalActionError } from '../../../packages/server/src/errors.ts'
import type { EngineEvent } from '../../../packages/server/src/events.ts'
import { itemsOf, takeItem } from '../../../packages/server/src/items.ts'
import { LIGHT_LIT } from '../../../packages/server/src/light.ts'
import { member, PARTY } from '../../../packages/server/src/party.ts'
import type { Responder, StartingLight } from '../../../packages/server/src/registry.ts'
import type { Item, Member, State } from '../../../packages/server/src/state.ts'
import { withArticle } from '../../../packages/server/src/words.ts'
import { takeMemberTurn } from './combat.ts'
import { findEquipment, lightGear, type EquipmentRow } from './equipment.ts'

const TORCH_TURNS = 6 // OSE: a torch burns for 1 hour, which is 6 turns
/** The burn time of each light source in dungeon turns. OSE: a lantern flask of oil burns for 4 hours. */
export const LIGHT_TURNS: Readonly<Record<string, number>> = { torch: TORCH_TURNS, lantern: 24 }
/** A new campaign starts with one lit torch. */
export const STARTING_LIGHT: StartingLight = { source: 'torch', amount: TORCH_TURNS }

/** Answer `light_requested` with the burn time of a torch or a lantern. A correction uses no gear and no turn. */
export function lightResponder(dataDir: string): Responder<EngineEvent<'light_requested'>> {
  return (state, { who, source, correction }, ctx) => {
    if (!Object.hasOwn(LIGHT_TURNS, source)) {
      throw new IllegalActionError(`OSE has no burn time for '${source}' (known: ${Object.keys(LIGHT_TURNS).join(', ')})`)
    }
    const bearer = member(state, who)
    const turns = LIGHT_TURNS[source]!
    const lit = (text: string) => ({ type: LIGHT_LIT, source, bearer: bearer.id, amount: turns, unit: 'turn', text })
    if (correction) return [lit(`${bearer.name}'s ${source} burns for ${turns} turns.`)]
    return takeMemberTurn(state, bearer.id, ctx, () => [lit(useGear(dataDir, state, bearer, source))])
  }
}

/** Use one torch, or one oil flask for a lantern, and return the line that says so. */
function useGear(dataDir: string, state: State, bearer: Member, source: string): string {
  const gear = lightGear(dataDir, source)
  const stacks = carriedGear(dataDir, state, bearer, gear.source)
  const used = gear.fuel === null ? stacks : carriedGear(dataDir, state, bearer, gear.fuel)
  takeItem(state, used[0]!, 1)
  const fuel = gear.fuel === null ? '' : ` with ${withArticle(gear.fuel.name.toLowerCase())}`
  const from = used[0]!.carrier === PARTY ? ' from the party gear' : ''
  return `${bearer.name} lights a ${source}${fuel}${from} (${used.reduce((sum, i) => sum + i.quantity, 0)} left).`
}

/** The items of the equipment row `row` that `bearer` carries, or else those of the party gear. */
function carriedGear(dataDir: string, state: State, bearer: Member, row: EquipmentRow): Item[] {
  for (const carrier of [bearer.id, PARTY]) {
    const found = itemsOf(state, carrier).filter((i) => findEquipment(dataDir, i.name)?.name === row.name)
    if (found.length) return found
  }
  throw new IllegalActionError(`${bearer.name} carries no ${row.name.toLowerCase()}, and the party gear holds none`)
}
