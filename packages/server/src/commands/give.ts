/**
 * The player's `give` command (ADR 0011). `{type: "give", item, quantity?, to}` moves the item with the id `item` to
 * `to`, a member id or `party`. With no quantity the whole record moves; a part moves as a new record at `to`, with the
 * same kind and data. A give is a quiet direct action that emits one `item_given` event:
 * `{type, from, to, item, name, quantity, text}`, where `item` is the id of the record that `to` now carries.
 */
import type { CommandFamily } from './command.ts'
import { IllegalActionError } from '../errors.ts'
import { addItem, carrierName, checkCarrier, item, itemText, takeItem } from '../items.ts'
import { pyCopy, type PyValue } from '../python.ts'
import type { Event, State } from '../state.ts'

export const ITEM_GIVEN = 'item_given'

export function give(state: State, command: Record<string, unknown>): Event[] {
  const target = item(state, command.item ?? null)
  const to = checkCarrier(state, command.to ?? null)
  const from = target.carrier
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
  const giver = carrierName(state, from)
  const text = `${giver.charAt(0).toUpperCase()}${giver.slice(1)} gave ${itemText(given.name, given.quantity)} to ${carrierName(state, to)}.`
  return [{ type: ITEM_GIVEN, from, to, item: given.id, name: given.name, quantity: given.quantity, text }]
}

export const giveCommands: CommandFamily = { give: (run) => give(run.state, run.command) }
