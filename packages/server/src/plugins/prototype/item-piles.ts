/**
 * PROTOTYPE, never merge (#169). The loot pile part of Item Piles as a harness module, on the provisional plugin API.
 *
 * A pile lies in one area of the active map and holds `{name, quantity}` rows in `state.item_piles.piles[area]`.
 * Items move in and out only through `ctx.run` of the engine `edit` command (G1), so the party gear and the pile change
 * in one atomic command. A hidden pile lives in `state.item_piles.hidden`, which the player view removes (G2), until
 * the party enters its area.
 */
import { IllegalActionError } from '../../errors.ts'
import { partyArea, hasMap } from '../../mapstate.ts'
import { PLAYER, REFEREE, type Plugin, type Registry } from '../../registry.ts'
import type { Event, State } from '../../state.ts'

interface Row {
  name: string
  quantity: number
}

interface Piles {
  piles: Record<string, Row[]>
  hidden: Record<string, Row[]>
}

const NAME = 'item_piles'
const REASON = 'Item Piles'

function data(state: State): Piles {
  const d = (state[NAME] ??= { piles: {}, hidden: {} }) as Piles
  d.piles ??= {}
  d.hidden ??= {}
  return d
}

function add(rows: Row[], name: string, quantity = 1): void {
  const row = rows.find((r) => r.name === name)
  if (row) row.quantity += quantity
  else rows.push({ name, quantity })
}

function take(rows: Row[], name: string): void {
  const row = rows.find((r) => r.name === name)
  if (!row) throw new IllegalActionError(`the pile holds no ${name}`)
  row.quantity -= 1
  if (row.quantity <= 0) rows.splice(rows.indexOf(row), 1)
}

function here(state: State): string {
  if (!hasMap(state)) throw new IllegalActionError('the party is on no map')
  return partyArea(state)
}

export class ItemPiles implements Plugin {
  readonly name = NAME
  readonly kind = 'module' as const
  readonly api: [number, number] = [1, 1]

  register(registry: Registry): void {
    registry.addStateDefault(NAME, () => ({ piles: {}, hidden: {} }))
    registry.addHiddenPath('hidden')

    registry.addCommand('item_piles.leave', (state, command, ctx) => {
      const who = String(command.who ?? 'party')
      const item = String(command.item ?? '')
      const area = here(state)
      const events = ctx.run({ type: 'edit', who, change: 'remove_item', value: item, reason: `left in a pile (${REASON})` })
      add((data(state).piles[area] ??= []), item)
      return [...events, { type: 'item_piles.changed', area, text: `${item} lies in a pile here.` }]
    }, [PLAYER, REFEREE])

    registry.addCommand('item_piles.take', (state, command, ctx) => {
      const to = String(command.to ?? 'party')
      const item = String(command.item ?? '')
      const area = here(state)
      const pile = data(state).piles[area]
      if (!pile) throw new IllegalActionError('there is no pile here')
      take(pile, item)
      if (!pile.length) delete data(state).piles[area]
      return ctx.run({ type: 'edit', who: to, change: 'add_item', value: item, reason: `taken from a pile (${REASON})` })
    }, [PLAYER, REFEREE])

    registry.addCommand('item_piles.take_all', (state, command, ctx) => {
      const to = String(command.to ?? 'party')
      const area = here(state)
      const pile = data(state).piles[area]
      if (!pile) throw new IllegalActionError('there is no pile here')
      delete data(state).piles[area]
      const events: Event[] = []
      for (const row of pile) {
        for (let i = 0; i < row.quantity; i++) {
          events.push(...ctx.run({ type: 'edit', who: to, change: 'add_item', value: row.name, reason: `taken from a pile (${REASON})` }))
        }
      }
      return events
    }, [PLAYER, REFEREE])

    registry.addCommand('item_piles.hide', (state, command) => {
      const area = String(command.area ?? '')
      const items = (command.items ?? []) as string[]
      const hidden = (data(state).hidden[area] ??= [])
      for (const item of items) add(hidden, item)
      return [{ type: 'item_piles.hidden', area, hidden: true, text: `A hidden pile lies in ${area}.` }]
    }, [REFEREE])

    // The pile token: the engine `token` command is Referee only, so the player's click is refused (A5 with G1).
    registry.addCommand('item_piles.mark', (state, _command, ctx) => {
      const area = here(state)
      return ctx.run({ type: 'token', change: 'place', kind: 'npc', ref: 'Loot pile', area, reason: `a pile marker (${REASON})` })
    }, [PLAYER, REFEREE])

    // A test of the write rule (A9): a module writes engine state directly, and the engine refuses the command.
    registry.addCommand('item_piles.direct_write', (state) => {
      add((state.party.gear ??= []), 'gold idol')
      return [{ type: 'item_piles.changed', text: 'A gold idol appears in the party gear.' }]
    }, [PLAYER, REFEREE])

    registry.addTrigger('moved', (state) => {
      const d = data(state)
      const area = partyArea(state)
      const hidden = d.hidden[area]
      if (!hidden) return []
      const pile = (d.piles[area] ??= [])
      for (const row of hidden) add(pile, row.name, row.quantity)
      delete d.hidden[area]
      const list = pile.map((r) => (r.quantity > 1 ? `${r.quantity} ${r.name}` : r.name)).join(', ')
      return [{ type: 'item_piles.found', area, text: `You find a pile of loot: ${list}.` }]
    })

    registry.addRefereeGuide(
      'Item Piles (prototype module): loot can lie in piles, one for each area, in `state.item_piles`. ' +
      '`item_piles.hidden` holds piles that the party has not found. They show when the party enters the area.',
    )
  }
}
