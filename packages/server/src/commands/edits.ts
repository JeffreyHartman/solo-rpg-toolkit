/**
 * Referee edits, ported from `edits.py`: a direct change to a party member or a monster when no procedure fits
 * (ADR 0004).
 *
 * An edit command is `{type: "edit", who, change, value, reason}`. `who` is a party member's name, the id of a foe's
 * row in the current fight, or `"party"` for the party gear and coins. `change` is one of `CHANGES`:
 *
 * - `add_item`, `remove_item`: one of the item `value` in `items`, a list of `{name, quantity}`. For the party, in the
 *   party gear.
 * - `coins`: the party only. A signed amount and a coin, such as "+30 gp" or "-5 sp".
 * - `light`: a party member lights the light source `value`. The ruleset answers the `light_requested` event with its
 *   burn time. Refused for a monster.
 * - `hp`: a change to `hp` such as "-3", "+2" or "-1d6". The engine rolls any dice.
 * - `condition`: add the condition `value` to `conditions`, a list of names.
 * - `clear_condition`: remove the condition `value`.
 *
 * Each edit returns a mechanics card with the change and the reason, then one event that names the change, for
 * plugin triggers: `item_added`, `item_removed`, `light_requested`, `hp_changed`, `condition_set`,
 * `condition_cleared` or `coins_changed`.
 */
import { DiceError, parseDice, rollDice, type DiceRoll } from '../dice.ts'
import { IllegalActionError } from '../errors.ts'
import { addGear, PARTY, removeGear } from '../gear.ts'
import { hitPoints, monsterLabel, setHitPoints } from '../party.ts'
import { pyInt, pyOr, pyRepr, pyStr, pyStrip, PY_SPACE_CLASS } from '../python.ts'
import type { CommandContext } from '../registry.ts'
import { ValueError } from '../rng.ts'
import type { Event, State } from '../state.ts'
import type { CommandFamily } from './command.ts'
import { checkPlayerEdits } from './fieldedits.ts'

export const CHANGES = ['add_item', 'remove_item', 'light', 'hp', 'condition', 'clear_condition', 'coins']
const PARTY_CHANGES = ['add_item', 'remove_item', 'coins']
/** The one outcome of an edit card, which the engine registers under the card procedure `edit`. */
export const EDIT_OUTCOMES = [{ id: 'edit', label: 'Referee edit', tone: 'mixed' }]
/** The event that asks the ruleset for the burn time of a light source. TODO(#155): move it to the port of `light.py`. */
export const LIGHT_REQUESTED = 'light_requested'

const NOT_SPACE = `[^${PY_SPACE_CLASS.slice(1)}`
const HP_CHANGE = new RegExp(`^([+-])${PY_SPACE_CLASS}*(${NOT_SPACE}+)$`, 'u')
const COIN_CHANGE = new RegExp(`^([+-])${PY_SPACE_CLASS}*(\\p{Nd}+)${PY_SPACE_CLASS}*(${NOT_SPACE}+)$`, 'u')
/**
 * The characters where Python's `str.isdigit()` is true: the decimal digits, and the digits that are not decimals,
 * such as `²`, for which `int()` raises `ValueError`. The list comes from Python 3.12.
 */
const DIGITS = new RegExp(
  '^[\\p{Nd}\\u00b2\\u00b3\\u00b9\\u1369-\\u1371\\u19da\\u2070\\u2074-\\u2079\\u2080-\\u2089\\u2460-\\u2468' +
    '\\u2474-\\u247c\\u2488-\\u2490\\u24ea\\u24f5-\\u24fd\\u24ff\\u2776-\\u277e\\u2780-\\u2788\\u278a-\\u2792' +
    '\\u{10a40}-\\u{10a43}\\u{10e60}-\\u{10e68}\\u{11052}-\\u{1105a}\\u{1f100}-\\u{1f10a}]+$',
  'u',
)

type Creature = Record<string, unknown>

export function edit(state: State, command: Record<string, unknown>, ctx: CommandContext): Event[] {
  const reason = pyStrip(pyStr(pyOr(command.reason, '')))
  if (!reason) throw new IllegalActionError('an edit needs a reason')
  const change = Object.hasOwn(command, 'change') ? command.change : null
  if (typeof change !== 'string' || !CHANGES.includes(change)) {
    throw new IllegalActionError(`change must be one of ${CHANGES.join(', ')}, got ${pyRepr(change)}`)
  }
  const value = pyStrip(pyStr(pyOr(command.value, '')))
  if (!value) throw new IllegalActionError('an edit needs a value')
  const [who, side, label] = subject(state, pyStr(pyOr(command.who, '')))
  const base = { who: command.who, side }
  if (side === PARTY && !PARTY_CHANGES.includes(change)) {
    throw new IllegalActionError(`the party takes only ${PARTY_CHANGES.join(', ')}, not ${change}`)
  }
  if (side !== PARTY && change === 'coins') throw new IllegalActionError("only the party holds coins; edit the party with who 'party'")
  if (change === 'coins') return coins(who, value, reason, base)
  if (change === 'hp') return hp(who, label, value, reason, base, ctx)
  if (change === 'light') {
    if (side !== 'member') throw new IllegalActionError(`only a party member can light a light source, not ${label}`)
    const did = `${label} lights a ${value}`
    return [editCard(did, reason), { type: LIGHT_REQUESTED, ...base, source: value, text: `${did}.` }]
  }
  if (change === 'add_item') {
    if (side === PARTY) addGear(who, value)
    else addItem(who, value)
    const did = `${label} gains ${value}`
    return [editCard(did, reason), { type: 'item_added', ...base, item: value, text: `${did}.` }]
  }
  if (change === 'remove_item') {
    if (side === PARTY) removeGear(who, value)
    else removeItem(who, label, value)
    const did = `${label} loses ${value}`
    return [editCard(did, reason), { type: 'item_removed', ...base, item: value, text: `${did}.` }]
  }
  const conditions = (Object.hasOwn(who, 'conditions') ? who.conditions : (who.conditions = [])) as string[]
  if (change === 'condition') {
    if (!conditions.includes(value)) conditions.push(value)
    const did = `${label} is ${value}`
    return [editCard(did, reason), { type: 'condition_set', ...base, condition: value, text: `${did}.` }]
  }
  if (!conditions.includes(value)) throw new IllegalActionError(`${label} is not ${value}`)
  conditions.splice(conditions.indexOf(value), 1)
  const did = `${label} is no longer ${value}`
  return [editCard(did, reason), { type: 'condition_cleared', ...base, condition: value, text: `${did}.` }]
}

function subject(state: State, who: string): [Creature, string, string] {
  if (who === PARTY) return [state.party, PARTY, 'The party']
  for (const member of state.party.members) {
    if (member.name === who) return [member, 'member', who]
  }
  const combat = pyOr(state.combat, {}) as { rows?: Creature[] }
  for (const monster of combat.rows ?? []) {
    if (monster.id === who) return [monster, 'monster', monsterLabel(monster)]
  }
  throw new IllegalActionError(`no party member or monster '${who}', and not '${PARTY}'`)
}

function coins(heldBy: Creature, value: string, reason: string, base: Record<string, unknown>): Event[] {
  const match = COIN_CHANGE.exec(value)
  if (match === null) {
    throw new IllegalActionError(`a coins change is a signed amount and a coin, such as +30 gp, got ${pyRepr(value)}`)
  }
  const sign = match[1] === '-' ? -1 : 1
  const amount = pyInt(match[2]!)!
  const coin = match[3]!
  const held = (Object.hasOwn(heldBy, 'coins') ? heldBy.coins : (heldBy.coins = {})) as Record<string, number>
  if (!Object.hasOwn(held, coin)) {
    throw new IllegalActionError(`the party has no coin '${coin}'; its coins are ${Object.keys(held).join(', ') || 'none'}`)
  }
  if (held[coin]! + sign * amount < 0) throw new IllegalActionError(`the party has only ${pyStr(held[coin])} ${coin}`)
  held[coin]! += sign * amount
  const did = `The party ${sign < 0 ? 'loses' : 'gains'} ${amount} ${coin}`
  const card = editCard(did, reason, sign < 0 ? 'bad' : 'good')
  return [card, { type: 'coins_changed', ...base, coin, change: sign * amount, text: `${did}.` }]
}

function addItem(who: Creature, name: string): void {
  const items = (Object.hasOwn(who, 'items') ? who.items : (who.items = [])) as { name: string; quantity: number }[]
  const held = items.find((i) => i.name === name)
  if (held !== undefined) held.quantity += 1
  else items.push({ name, quantity: 1 })
}

/** Take one `name` from `who.items`, dropping the entry at 0. `label` names `who` in the error when none is held. */
export function removeItem(who: Creature, label: string, name: string): void {
  const items = (Object.hasOwn(who, 'items') ? who.items : []) as { name: string; quantity: number }[]
  const held = items.find((i) => i.name === name)
  if (held === undefined) throw new IllegalActionError(`${label} has no ${name}`)
  held.quantity -= 1
  if (held.quantity <= 0) items.splice(items.indexOf(held), 1)
}

function hp(who: Creature, label: string, value: string, reason: string, base: Record<string, unknown>, ctx: CommandContext): Event[] {
  if (!Object.hasOwn(who, 'hp')) throw new IllegalActionError(`${label} has no hit points`)
  const match = HP_CHANGE.exec(value)
  if (match === null) {
    throw new IllegalActionError(`an hp change is a signed number or dice, such as -3 or +1d6, got ${pyRepr(value)}`)
  }
  const sign = match[1] === '-' ? -1 : 1
  const amountText = match[2]!
  let rolled: DiceRoll | null = null
  let amount: number
  if (DIGITS.test(amountText)) {
    const number = pyInt(amountText)
    if (number === null) throw new ValueError(`invalid literal for int() with base 10: ${pyRepr(amountText)}`)
    amount = number
  } else {
    try {
      rolled = rollDice(parseDice(amountText), ctx.dice)
    } catch (caught) {
      if (caught instanceof DiceError) throw new IllegalActionError(caught.message)
      throw caught
    }
    amount = rolled.total
  }
  const worse = (sign < 0) === (base.side === 'member')
  const card = editCard(`${label} ${sign < 0 ? 'loses' : 'gains'} ${amount} HP`, reason, worse ? 'bad' : 'good')
  if (rolled !== null) {
    card.dice = rolled.dice
    card.rolls = rolled.rolls
    card.total = amount
  }
  const left = setHitPoints(who, hitPoints(who) + sign * amount)
  return [card, { type: 'hp_changed', ...base, change: sign * amount, hp: left, text: `${label} has ${left} HP.` }]
}

/** The mechanics card of a Referee edit with no roll: what changed and why, with its `tone` for the party. */
export function editCard(did: string, reason: string, tone = 'mixed'): Event {
  return {
    type: 'mechanics', procedure: 'edit', outcome: 'edit', tone, dice: '', rolls: [], total: null, reason,
    text: `${did}. Reason: ${reason}`,
  }
}

export const editCommands: CommandFamily = {
  edit: (run) => {
    checkPlayerEdits(run)
    if (run.command.change === 'light') {
      const answers = Object.hasOwn(run.registry.triggers, LIGHT_REQUESTED) ? run.registry.triggers[LIGHT_REQUESTED]! : []
      if (!answers.length) throw new IllegalActionError('no plugin in this campaign gives the burn time of a light source')
    }
    return edit(run.state, run.command, run.context)
  },
}
