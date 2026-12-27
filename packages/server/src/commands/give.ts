/**
 * The player's `give` command (ADR 0011). `{type: "give", item, quantity?, to}` moves the item with the id `item` to
 * `to`, the id of a living member or `party`. With no quantity the whole record moves; a part moves as a new record at
 * `to`, with the same kind and data. The given record arrives with each `one_per_carrier` field of its kind false, so an equipped
 * weapon arrives unequipped. It emits one `item_given` event: `{type, from, to, item, name, quantity, text}`, where
 * `item` is the id of the record that `to` now carries.
 *
 * `{type: "give", coin, amount, from, to}` moves `amount` of the coin `coin` from the coins of `from` to those of `to`,
 * each a member id or `party`; the member `to` is living. A coin has no record that names its holder, so the command
 * names the giver. It emits one `coins_given` event: `{type, from, to, coin, amount, text}`.
 *
 * A give is a quiet direct action.
 */
import type { CommandFamily } from './command.ts'
import { IllegalActionError } from '../errors.ts'
import type { ItemKinds } from '../item-kinds.ts'
import { addItem, arriveCleared, carrierName, checkCarrier, item, itemText, takeItem } from '../items.ts'
import { isWholeNumber, pyCopy, pyRepr, type PyValue } from '../python.ts'
import { isMember, livingMember, member, PARTY } from '../party.ts'
import type { Event, State } from '../state.ts'

export const ITEM_GIVEN = 'item_given'
export const COINS_GIVEN = 'coins_given'

export function give(state: State, command: Record<string, unknown>, kinds: ItemKinds): Event[] {
  if (Object.hasOwn(command, 'coin')) return giveCoins(state, command)
  const target = item(state, command.item ?? null)
  const to = receiver(state, command.to ?? null)
  const from = target.carrier
  if (from !== PARTY && !isMember(state, from)) {
    throw new IllegalActionError(`no party member carries ${target.name}; ${carrierName(state, from)} does`)
  }
  if (to === from) throw new IllegalActionError(`${carrierName(state, to)} already carries ${target.name}`)
  const quantity = command.quantity ?? null
  let given = target
  if (quantity === null || quantity === target.quantity) {
    target.carrier = to
  } else {
    const data = pyCopy(target.data) as Record<string, PyValue>
    const taken = takeItem(state, target, quantity as number)
    given = addItem(state, to, target.name, taken, target.kind, data)
  }
  arriveCleared(kinds, given)
  const text = gaveText(state, from, itemText(given.name, given.quantity), to)
  return [{ type: ITEM_GIVEN, from, to, item: given.id, name: given.name, quantity: given.quantity, text }]
}

function giveCoins(state: State, command: Record<string, unknown>): Event[] {
  const from = checkCarrier(state, command.from ?? null)
  const to = receiver(state, command.to ?? null)
  const coin = command.coin
  const held = coinsOf(state, from)
  if (typeof coin !== 'string' || !Object.hasOwn(held, coin)) {
    throw new IllegalActionError(`${carrierName(state, from)} has no coin ${pyRepr(coin)}; the coins are ${Object.keys(held).join(', ') || 'none'}`)
  }
  const amount = command.amount ?? null
  if (!isWholeNumber(amount) || amount < 1) throw new IllegalActionError(`a coin give needs an amount of 1 or more, got ${pyRepr(amount)}`)
  if (to === from) throw new IllegalActionError(`${carrierName(state, to)} already holds the ${coin}`)
  if (held[coin]! < amount) throw new IllegalActionError(`${carrierName(state, from)} has only ${held[coin]!} ${coin}`)
  held[coin]! -= amount
  const received = coinsOf(state, to)
  received[coin] = (received[coin] ?? 0) + amount
  return [{ type: COINS_GIVEN, from, to, coin, amount, text: gaveText(state, from, `${amount} ${coin}`, to) }]
}

/** The id of the living member `to`, or `party`. */
function receiver(state: State, to: unknown): string {
  return to === PARTY ? PARTY : livingMember(state, to).id
}

/** The coins that `carrier`, a member id or `party`, holds, which the caller may change. */
export function coinsOf(state: State, carrier: string): Record<string, number> {
  const holder = carrier === PARTY ? state.party : member(state, carrier)
  return (holder.coins ??= {})
}

/** "Aldric gave Torch x2 to Brena." or "The party gave 20 gp to Wren." */
function gaveText(state: State, from: string, what: string, to: string): string {
  const giver = carrierName(state, from)
  return `${giver.charAt(0).toUpperCase()}${giver.slice(1)} gave ${what} to ${carrierName(state, to)}.`
}

export const giveCommands: CommandFamily = { give: (run) => give(run.state, run.command, run.registry.itemKinds) }
