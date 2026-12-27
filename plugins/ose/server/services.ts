/** The services of a settlement in OSE: what a feature of the kind `inn`, `shop` or `temple` opens for the party. */
import { combatOf } from '../../../packages/server/src/combat.ts'
import { coinsOf } from '../../../packages/server/src/commands/give.ts'
import { living } from '../../../packages/server/src/death.ts'
import { parseDice, rollDice } from '../../../packages/server/src/dice.ts'
import { IllegalActionError } from '../../../packages/server/src/errors.ts'
import { BROADCAST } from '../../../packages/server/src/events.ts'
import { addCheckedItem, itemsOf } from '../../../packages/server/src/items.ts'
import { areas, isSettlement } from '../../../packages/server/src/mapstate.ts'
import { hitPoints, livingMember, PARTY, setHitPoints } from '../../../packages/server/src/party.ts'
import { isWholeNumber, pyRepr, pyStr } from '../../../packages/server/src/python.ts'
import { PLAYER, type ActionProvider, type CommandHandler, type PlayerView, type Registry } from '../../../packages/server/src/registry.ts'
import { noRoll, wake, type Area, type Item, type Member, type State } from '../../../packages/server/src/state.ts'
import { describeSeconds, timeOf } from '../../../packages/server/src/time.ts'
import { clock, DAY_SECONDS } from './dungeon-turn.ts'
import { findEquipment, type EquipmentRow } from './equipment.ts'
import { ARMOUR, SHIELD, WEAPON } from './items.ts'
import type { ShopView } from './shop-view.ts'

const REST_DAYS = 'ose.rest_days'
/** OSE: the hit points that natural healing gives back for each full day of rest. */
const HEALING_DICE = '1d3'
const MAX_REST_DAYS = 30
const BUY = 'ose.buy'
const VISIT_TEMPLE = 'ose.visit_temple'
const TEMPLE_VISITED = 'ose.temple_visited'

type Service = 'inn' | 'shop' | 'temple'
type Feature = NonNullable<Area['features']>[number]

/** The shop sells the gear of `equipment`. */
export function register(registry: Registry, equipment: readonly EquipmentRow[]): void {
  registry.addCommand(REST_DAYS, restDays, [PLAYER])
  registry.addOutcomes(REST_DAYS, [{ id: 'rested', label: 'Rested', tone: 'good' }], 'ose.natural_healing')
  registry.addCommand(VISIT_TEMPLE, visitTemple, [PLAYER])
  registry.addEvent(TEMPLE_VISITED, BROADCAST, 'The party went to the temple of a settlement.')
  registry.addActionProvider(restActions)
  registry.addActionProvider(templeActions)
  registry.addCommand(BUY, buy(registry, equipment), [PLAYER])
  registry.addOutcomes(BUY, [{ id: 'bought', label: 'Bought', tone: 'good' }], 'ose.buying_equipment')
}

/** The feature that opens the service `kind` to the party, in any area of the settlement it is on, or undefined when the service is closed. */
function openService(state: State, kind: Service): Feature | undefined {
  if (!isSettlement(state)) return undefined
  return Object.values(areas(state)).flatMap((area) => area.features ?? []).find((feature) => feature.kind === kind)
}

/** The open service `kind` for a command of the party. Throws when it is closed or the party is in a fight. */
function useService(state: State, kind: Service): Feature {
  if (combatOf(state)) throw new IllegalActionError(`the party cannot go to the ${kind} during a fight`)
  const feature = openService(state, kind)
  if (!feature) throw new IllegalActionError(`no ${kind} is open here`)
  return feature
}

const isHurt = ({ hp }: Member) => hp !== undefined && hp.value < hp.max

/** `ose.rest_days`: the party rests at the inn for a day, or with `until_healed` until no living member is hurt, for at most `MAX_REST_DAYS` days. */
const restDays: CommandHandler = (state, command, ctx) => {
  useService(state, 'inn')
  const patients = living(state).filter(isHurt).map((who) => ({ who, before: hitPoints(who), rolls: [] as number[] }))
  if (command.until_healed && !patients.length) throw new IllegalActionError('nobody in the party is hurt')
  let days = 0
  do {
    days += 1
    for (const { who, rolls } of patients.filter((p) => isHurt(p.who))) {
      const { total } = rollDice(parseDice(HEALING_DICE), ctx.dice)
      rolls.push(total)
      setHitPoints(who, hitPoints(who) + total)
    }
  } while (command.until_healed && days < MAX_REST_DAYS && patients.some((p) => isHurt(p.who)))
  const seconds = days * DAY_SECONDS
  const healed = patients.map(({ who, before }) => `${who.name} ${before} to ${hitPoints(who)}`).join(', ')
  const rolled = patients.map(({ who, rolls }) => `${who.name} ${rolls.join(', ')}`).join('; ')
  return [
    {
      type: 'mechanics',
      procedure: REST_DAYS,
      outcome: 'rested',
      ...noRoll(),
      detail: rolled && `${HEALING_DICE} for each day: ${rolled}`,
      text: `The party rests for ${describeSeconds(seconds, ctx.timeUnits)}. ${healed ? `HP: ${healed}` : 'Nobody is hurt'}.`,
    },
    ctx.passTime(state, seconds, { text: `${clock(timeOf(state) + seconds)}.`, rested: true }),
  ]
}

const restActions: ActionProvider = (state) => {
  if (combatOf(state) || !openService(state, 'inn')) return []
  const day = { id: `${REST_DAYS}:day`, label: 'Rest for a day', command: { type: REST_DAYS, until_healed: false } }
  const healed = { id: `${REST_DAYS}:healed`, label: 'Rest until healed', command: { type: REST_DAYS, until_healed: true } }
  return living(state).some(isHurt) ? [day, healed] : [day]
}

/** `ose.visit_temple`: the party goes to the temple, and the Referee plays the scene. */
const visitTemple: CommandHandler = (state) => {
  const { label } = useService(state, 'temple')
  return [{ type: TEMPLE_VISITED, text: `The party goes to ${label}.` }, wake(`the party visits the temple, ${label}`)]
}

const templeActions: ActionProvider = (state) =>
  combatOf(state) || !openService(state, 'temple')
    ? []
    : [{ id: VISIT_TEMPLE, label: 'Visit the temple', command: { type: VISIT_TEMPLE } }]

/** `ose.buy`: the living member `buyer` buys `quantity` times the `item` of the equipment list, and the party pays the gp that the buyer lacks. */
const buy = (registry: Registry, equipment: readonly EquipmentRow[]): CommandHandler => (state, command) => {
  useService(state, 'shop')
  const buyer = livingMember(state, command.buyer)
  const row = findEquipment(equipment, pyStr(command.item))
  if (row === null) throw new IllegalActionError(`the shop does not sell '${pyStr(command.item)}'`)
  const { quantity } = command
  if (!isWholeNumber(quantity) || quantity < 1) throw new IllegalActionError(`a purchase needs a quantity of 1 or more, got ${pyRepr(quantity)}`)
  const count = row.count * quantity
  const price = row.price * quantity
  pay(state, buyer, price)
  const bought = addCheckedItem(state, registry.itemKinds, buyer.id, row.name, count)
  const verb = useAtOnce(state, bought)
  return [{
    type: 'mechanics', procedure: BUY, outcome: 'bought', ...noRoll(),
    text: `${buyer.name} buys ${count} × ${row.name.toLowerCase()} for ${price} gp.${verb && ` ${buyer.name} ${verb} ${count > 1 ? 'one' : 'it'}.`}`,
  }]
}

/** What a member does with an item of each kind that it can use, and the field that says so. */
const USES: Readonly<Record<string, { field: string; verb: string }>> = {
  [WEAPON]: { field: 'equipped', verb: 'equips' },
  [ARMOUR]: { field: 'worn', verb: 'wears' },
  [SHIELD]: { field: 'worn', verb: 'wears' },
}

/** Mark `item` as equipped or worn when its carrier uses no other item of the kind, and return the verb for it, or "". */
function useAtOnce(state: State, item: Item): string {
  const use = USES[item.kind]
  if (use === undefined || itemsOf(state, item.carrier).some((i) => i.kind === item.kind && i.data[use.field] === true)) return ''
  item.data[use.field] = true
  return use.verb
}

/** Take `price` gp from the coins of `buyer`, then from those of the party. */
function pay(state: State, buyer: Member, price: number): void {
  const own = coinsOf(state, buyer.id)
  const shared = coinsOf(state, PARTY)
  const held = own.gp! + shared.gp!
  if (held < price) throw new IllegalActionError(`the price is ${price} gp, and ${buyer.name} and the party have ${held} gp`)
  const paid = Math.min(price, own.gp!)
  own.gp! -= paid
  shared.gp! -= price - paid
}

/** Put the equipment list in the player's copy of the plugin data while a shop is open. */
export const shopView = (equipment: readonly EquipmentRow[]): PlayerView => (data, state) => {
  if (combatOf(state) || !openService(state, 'shop')) return
  const shown = data as ShopView
  shown.shop = equipment.map(({ name, kind, data, price, count }) => ({ name, kind, ...(data && { data }), price, count }))
}
