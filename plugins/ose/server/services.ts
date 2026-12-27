/** The services of a settlement in OSE: what a feature of the kind `inn`, `shop` or `temple` opens for the party. */
import { combatOf } from '../../../packages/server/src/combat.ts'
import { coinsOf } from '../../../packages/server/src/commands/give.ts'
import { living } from '../../../packages/server/src/death.ts'
import { parseDice, rollDice } from '../../../packages/server/src/dice.ts'
import { IllegalActionError } from '../../../packages/server/src/errors.ts'
import { addCheckedItem } from '../../../packages/server/src/items.ts'
import { areas, isSettlement } from '../../../packages/server/src/mapstate.ts'
import { hitPoints, livingMember, PARTY, setHitPoints } from '../../../packages/server/src/party.ts'
import { isWholeNumber, pyRepr, pyStr } from '../../../packages/server/src/python.ts'
import { PLAYER, type ActionProvider, type CommandHandler, type PlayerView, type Registry } from '../../../packages/server/src/registry.ts'
import { noRoll, type Area, type Member, type State } from '../../../packages/server/src/state.ts'
import { describeSeconds, timeOf } from '../../../packages/server/src/time.ts'
import { plural, withArticle } from '../../../packages/server/src/words.ts'
import type { ShopView } from './shop-view.ts'
import { clock, DAY_SECONDS } from './dungeon-turn.ts'
import { equipment, findEquipment } from './equipment.ts'

const NATURAL_HEALING = 'ose.natural_healing'
/** OSE: the hit points that natural healing gives back for each full day of rest. */
const HEALING_DICE = '1d3'
const MAX_REST_DAYS = 30
const BUY = 'ose.buy'

/** `dataDir` holds the equipment list, which the shop sells. */
export function register(registry: Registry, dataDir: string): void {
  registry.addCommand('ose.rest_days', restDays, [PLAYER])
  registry.addOutcomes(NATURAL_HEALING, [{ id: 'rested', label: 'Rested', tone: 'good' }], NATURAL_HEALING)
  registry.addActionProvider(restActions)
  registry.addCommand(BUY, buy(registry, dataDir), [PLAYER])
  registry.addOutcomes(BUY, [{ id: 'bought', label: 'Bought', tone: 'good' }], 'ose.buying_equipment')
  registry.addPlayerView('ose', shopView(dataDir))
}

/** The feature that opens the service `kind` to the party, in any area of the settlement it is on, or undefined when the service is closed. */
export function openService(state: State, kind: 'inn' | 'shop' | 'temple'): NonNullable<Area['features']>[number] | undefined {
  if (!isSettlement(state)) return undefined
  return Object.values(areas(state)).flatMap((area) => area.features ?? []).find((feature) => feature.kind === kind)
}

const isHurt = ({ hp }: Member) => hp !== undefined && hp.value < hp.max

/** `ose.rest_days`: the party rests at the inn for a day, or with `until_healed` until no living member is hurt. */
const restDays: CommandHandler = (state, command, ctx) => {
  if (combatOf(state)) throw new IllegalActionError('the party cannot rest at an inn during a fight')
  if (!openService(state, 'inn')) throw new IllegalActionError('no inn is open here')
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
      procedure: NATURAL_HEALING,
      outcome: 'rested',
      dice: '',
      rolls: [],
      total: null,
      detail: rolled && `${HEALING_DICE} for each day: ${rolled}`,
      text: `The party rests for ${describeSeconds(seconds, ctx.timeUnits)}. ${healed ? `HP: ${healed}` : 'Nobody is hurt'}.`,
    },
    ctx.passTime(state, seconds, { text: `${clock(timeOf(state) + seconds)}.`, rested: true }),
  ]
}

const restActions: ActionProvider = (state) => {
  if (combatOf(state) || !openService(state, 'inn')) return []
  const day = { id: 'ose.rest_days:day', label: 'Rest for a day', command: { type: 'ose.rest_days', until_healed: false } }
  const healed = { id: 'ose.rest_days:healed', label: 'Rest until healed', command: { type: 'ose.rest_days', until_healed: true } }
  return living(state).some(isHurt) ? [day, healed] : [day]
}

/** `ose.buy`: the living member `buyer` buys `quantity` times the `item` of the equipment list, and the party pays the gp that the buyer lacks. */
const buy = (registry: Registry, dataDir: string): CommandHandler => (state, command) => {
  if (combatOf(state)) throw new IllegalActionError('the party cannot buy during a fight')
  if (!openService(state, 'shop')) throw new IllegalActionError('no shop is open here')
  const buyer = livingMember(state, command.buyer)
  const row = findEquipment(dataDir, pyStr(command.item))
  if (row === null) throw new IllegalActionError(`the shop does not sell '${pyStr(command.item)}'`)
  const { quantity } = command
  if (!isWholeNumber(quantity) || quantity < 1) throw new IllegalActionError(`a purchase needs a quantity of 1 or more, got ${pyRepr(quantity)}`)
  const count = row.count * quantity
  const price = row.price * quantity
  pay(state, buyer, price)
  addCheckedItem(state, registry.itemKinds, buyer.id, row.name, count)
  const name = row.name.toLowerCase()
  const goods = count === 1 ? withArticle(name) : `${count} ${plural(name)}`
  return [{ type: 'mechanics', procedure: BUY, outcome: 'bought', ...noRoll(), text: `${buyer.name} buys ${goods} for ${price} gp.` }]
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

const shopView = (dataDir: string): PlayerView => (data, state) => {
  if (combatOf(state) || !openService(state, 'shop')) return
  const shown = data as ShopView
  shown.shop = equipment(dataDir).map(({ name, kind, price, count }) => ({ name, kind, price, count }))
}
