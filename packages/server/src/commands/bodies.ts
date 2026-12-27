/**
 * The player's commands on the dead, which are quiet direct actions, and the take actions of the table.
 *
 * `{type: "leave_behind", member}` leaves the body of the dead member with the id `member` where it died (`leaveBehind`
 * of `death.ts`), and the others go on.
 *
 * `{type: "take_gear", body, to}` moves every item and coin of the `body` token with that id, in the party's area, to
 * the living member with the id `to`. The items arrive as those of a `give` do. It emits one `gear_taken` event:
 * `{type, body, to, items, coins, text}`, with each item as `{item, name, quantity}` and `coins` as `coin -> amount`.
 */
import type { Action } from '@solo-rpg/shared/protocol'
import type { CommandFamily } from './command.ts'
import { coinsOf } from './give.ts'
import { leaveBehind, living } from '../death.ts'
import { IllegalActionError } from '../errors.ts'
import type { ItemKinds } from '../item-kinds.ts'
import { arriveCleared, itemsOf, itemText } from '../items.ts'
import { passLight } from '../light.ts'
import { activeMap, hasMap, partyArea } from '../mapstate.ts'
import { isDead, livingMember, member } from '../party.ts'
import { pyDict, pyRepr } from '../python.ts'
import type { Event, Item, Member, State, Token } from '../state.ts'

const GEAR_TAKEN = 'gear_taken'

function leaveBody(state: State, id: unknown): Event[] {
  const dead = member(state, id)
  if (!isDead(dead)) throw new IllegalActionError(`${dead.name} is not dead`)
  if (state.combat) throw new IllegalActionError(`${dead.name}'s body cannot be left behind during a fight`)
  // The dead still bear light when the whole party fell and the Referee then cleared the `dead` condition of one member.
  return [...passLight(state, dead, living(state)[0]!), leaveBehind(state, dead)]
}

function takeGear(state: State, command: Record<string, unknown>, kinds: ItemKinds): Event[] {
  const body = bodiesHere(state).find((t) => t.id === command.body)
  if (body === undefined) throw new IllegalActionError(`no body ${pyRepr(command.body ?? null)} is in the party's area`)
  const taker = livingMember(state, command.to ?? null)
  const dead = body.member as Member
  const { items, coins } = gearOf(state, dead)
  if (!items.length && !coins.length) throw new IllegalActionError(`${dead.name}'s body carries nothing`)
  for (const item of items) {
    item.carrier = taker.id
    arriveCleared(kinds, item)
  }
  const held = coinsOf(state, taker.id)
  for (const [coin, amount] of coins) held[coin] = (held[coin] ?? 0) + amount
  dead.coins = {}
  const gear = [...items.map((i) => itemText(i.name, i.quantity)), ...coins.map(([coin, amount]) => `${amount} ${coin}`)]
  return [{
    type: GEAR_TAKEN, body: body.id, to: taker.id, coins: pyDict(coins),
    items: items.map((i) => ({ item: i.id, name: i.name, quantity: i.quantity })),
    text: `${taker.name} takes ${dead.name}'s gear: ${gear.join(', ')}.`,
  }]
}

/** One available action for each living member and each body in the party's area that carries something. */
export function takeGearActions(state: State): Action[] {
  return bodiesHere(state).flatMap((body) => {
    const dead = body.member as Member
    const { items, coins } = gearOf(state, dead)
    if (!items.length && !coins.length) return []
    return living(state).map((m) => ({
      id: `take_gear:${body.id}:${m.id}`, label: `${m.name} takes ${dead.name}'s gear`, command: { type: 'take_gear', body: body.id, to: m.id },
    }))
  })
}

function bodiesHere(state: State): Token[] {
  if (!hasMap(state)) return []
  return activeMap(state).tokens.filter((t) => t.kind === 'body' && t.area === partyArea(state))
}

function gearOf(state: State, dead: Member): { items: Item[]; coins: [string, number][] } {
  return { items: itemsOf(state, dead.id), coins: Object.entries(dead.coins ?? {}).filter(([, amount]) => amount > 0) }
}

export const bodyCommands: CommandFamily = {
  leave_behind: (run) => leaveBody(run.state, run.command.member ?? null),
  take_gear: (run) => takeGear(run.state, run.command, run.registry.itemKinds),
}
