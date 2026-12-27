/**
 * Referee edits, ported from `edits.py`: a direct change to a party member or a monster when no procedure fits
 * (ADR 0004).
 *
 * An edit command is `{type: "edit", who, change, value, quantity?, kind?, data?, correction?, reason}`. `who` is a party member's
 * id, the id of a foe's row in the current fight, or `"party"` for the party's items and coins. `change` is one of
 * `CHANGES`:
 *
 * - `add_item`: a new item record named `value` on `who`, with `quantity` (default 1). It never joins an item.
 *   `kind` and `data` are checked against the item kinds. With no `kind`, the item catalogue gives the kind and
 *   each field that `data` leaves out (ADR 0011).
 * - `remove_item`: take `quantity` of the item whose id is `value` from `who`, or all of it with no `quantity`.
 *   Refused for a monster, as `add_item` is, since a monster carries no items.
 * - `coins`: a signed amount of a coin that `who` holds, such as "+30 gp" or "-5 sp". Refused for a monster.
 * - `light`: a party member lights the light source `value`. The ruleset answers the `light_requested` event with its
 *   burn time, and can use up items and the member's turn. With `correction: true`, and in each `light` edit of the
 *   player, it uses up nothing. Refused for a monster.
 * - `hp`: a change to `hp` such as "-3", "+2" or "-1d6". The engine rolls any dice.
 * - `max_hp`: set the maximum of a member's hit points, 1 or more. The hit points drop to it when they are above it.
 * - `ac_modifier`: set the AC modifier of a member.
 * - `xp`: a whole number to add to a member's XP, such as "50" or "-10".
 * - `condition`: add the condition `value` to `conditions`, a list of names.
 * - `clear_condition`: remove the condition `value`.
 *
 * Each edit returns a mechanics card with the change and the reason. After the card of each change but `max_hp`,
 * `ac_modifier` and `xp` comes one event that names the change, for plugin triggers and responders: `item_added`,
 * `item_removed`, `light_requested`, `hp_changed`, `condition_set`, `condition_cleared` or `coins_changed`.
 *
 * Only the Referee can send `max_hp`, `ac_modifier`, `xp`, or an `add_item` with a `kind` or `data`.
 */
import { shownValue, wholeNumber } from '../cells.ts'
import { DiceError, parseDice, rollDice, type DiceRoll } from '../dice.ts'
import { ActorError, IllegalActionError } from '../errors.ts'
import { addCheckedItem, carried, itemText, takeItem } from '../items.ts'
import { checkLightAnswer, LIGHT_REQUESTED } from '../light.ts'
import { hitPoints, livingMember, monsterLabel, notAMember, PARTY, setHitPoints } from '../party.ts'
import { pyInt, pyIsDigit, pyOr, pyRepr, pyStr, pyStrip, PY_SPACE_CLASS } from '../python.ts'
import { PLAYER, type CommandContext } from '../registry.ts'
import { ValueError } from '../rng.ts'
import { noRoll, type Event, type State } from '../state.ts'
import type { CommandFamily, CommandRun } from './command.ts'
import { checkPlayerEdits, setField } from './fieldedits.ts'

/** The changes of one field of a character sheet, which only the Referee can send. */
const SHEET_CHANGES = ['max_hp', 'ac_modifier', 'xp']
export const CHANGES = ['add_item', 'remove_item', 'light', 'hp', ...SHEET_CHANGES, 'condition', 'clear_condition', 'coins']
const PARTY_CHANGES = ['add_item', 'remove_item', 'coins']
/** The one outcome of an edit card, which the engine registers under the card procedure `edit`. */
export const EDIT_OUTCOMES = [{ id: 'edit', label: 'Referee edit', tone: 'mixed' }]

const NOT_SPACE = `[^${PY_SPACE_CLASS.slice(1)}`
const HP_CHANGE = new RegExp(`^([+-])${PY_SPACE_CLASS}*(${NOT_SPACE}+)$`, 'u')
const COIN_CHANGE = new RegExp(`^([+-])${PY_SPACE_CLASS}*(\\p{Nd}+)${PY_SPACE_CLASS}*(${NOT_SPACE}+)$`, 'u')
type Creature = Record<string, unknown>

/** One edit after its checks: the creature it changes, the name the cards give it, its value and reason. */
interface CheckedEdit {
  creature: Creature
  label: string
  value: string
  reason: string
  /** The fields that every event of the edit carries. */
  base: { who: unknown; side: string }
}

function edit(run: CommandRun): Event[] {
  const { state, command } = run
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
  const checked: CheckedEdit = { creature: who, label, value, reason, base }
  if (side === PARTY && !PARTY_CHANGES.includes(change)) {
    throw new IllegalActionError(`the party takes only ${PARTY_CHANGES.join(', ')}, not ${change}`)
  }
  if (change === 'coins') {
    if (side === 'monster') throw new IllegalActionError(`a monster holds no coins, so ${label} takes no coins change`)
    return coins(checked)
  }
  if (change === 'hp') return hp(checked, run.context)
  if (SHEET_CHANGES.includes(change)) {
    if (side !== 'member') throw new IllegalActionError(`${label} has no character sheet, so it takes no ${change}`)
    if (change === 'max_hp') return maxHp(run, checked)
    if (change === 'xp') return addXp(run, checked)
    return sheetEdit(run, checked, { field: 'ac_modifier' })
  }
  if (change === 'light') {
    if (side !== 'member') throw new IllegalActionError(`only a party member can light a light source, not ${label}`)
    livingMember(state, command.who)
    const request: Event = { type: LIGHT_REQUESTED, ...base, source: value }
    if (command.correction === true || run.actor === PLAYER) request.correction = true
    return [editCard(`${label} lights a ${value}`, reason), request]
  }
  if (change === 'add_item' || change === 'remove_item') {
    if (side === 'monster') throw new IllegalActionError(`a monster carries no items, so ${label} takes no ${change}`)
    const quantity = command.quantity === undefined || command.quantity === null ? null : (command.quantity as number)
    return change === 'add_item' ? addItemEdit(run, checked, quantity) : removeItemEdit(state, checked, quantity)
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

function findSubject(state: State, who: string): [Creature, string, string] | null {
  if (who === PARTY) return [state.party, PARTY, 'The party']
  const combat = pyOr(state.combat, {}) as { rows?: Creature[] }
  for (const monster of combat.rows ?? []) {
    if (monster.id === who) return [monster, 'monster', monsterLabel(monster)]
  }
  const found = state.party.members.find((m) => m.id === who)
  return found === undefined ? null : [found, 'member', found.name]
}

function subject(state: State, who: string): [Creature, string, string] {
  const found = findSubject(state, who)
  if (found === null) throw new IllegalActionError(`${notAMember(state, who).message}; a foe of the fight by row id; or '${PARTY}'`)
  return found
}

/** How the chat names the subject `who` of an edit: a member's name, a monster's name and id, or the party. */
export function subjectName(state: State, who: string): string {
  const found = findSubject(state, who)
  if (found === null) return who
  return found[1] === PARTY ? 'the party' : found[2]
}

function coins({ creature: heldBy, label, value, reason, base }: CheckedEdit): Event[] {
  const match = COIN_CHANGE.exec(value)
  if (match === null) {
    throw new IllegalActionError(`a coins change is a signed amount and a coin, such as +30 gp, got ${pyRepr(value)}`)
  }
  const sign = match[1] === '-' ? -1 : 1
  const amount = pyInt(match[2]!)!
  const coin = match[3]!
  const held = (Object.hasOwn(heldBy, 'coins') ? heldBy.coins : (heldBy.coins = {})) as Record<string, number>
  if (!Object.hasOwn(held, coin)) {
    throw new IllegalActionError(`${label} has no coin '${coin}'; the coins are ${Object.keys(held).join(', ') || 'none'}`)
  }
  if (held[coin]! + sign * amount < 0) throw new IllegalActionError(`${label} has only ${pyStr(held[coin])} ${coin}`)
  held[coin]! += sign * amount
  const did = `${label} ${sign < 0 ? 'loses' : 'gains'} ${amount} ${coin}`
  const card = editCard(did, reason, sign < 0 ? 'bad' : 'good')
  return [card, { type: 'coins_changed', ...base, coin, change: sign * amount, text: `${did}.` }]
}

/** The carrier of the items of an edit's subject: `party`, or the member id. */
function carrierOf({ creature, base }: CheckedEdit): string {
  return base.side === PARTY ? PARTY : (creature.id as string)
}

/** `add_item`: a new item named by the edit's value, `quantity` of it or 1, on the subject, of the command's kind and data. */
function addItemEdit({ state, command, registry }: CommandRun, checked: CheckedEdit, quantity: number | null): Event[] {
  const { label, value, reason, base } = checked
  const added = addCheckedItem(state, registry.itemKinds, carrierOf(checked), value, quantity ?? 1, command.kind, command.data)
  const did = `${label} gains ${itemText(added.name, added.quantity)}`
  return [editCard(did, reason), { type: 'item_added', ...base, item: added.id, name: added.name, quantity: added.quantity, text: `${did}.` }]
}

/** `remove_item`: `quantity` of the subject's item that the edit's value names, or all of it. */
function removeItemEdit(state: State, checked: CheckedEdit, quantity: number | null): Event[] {
  const { label, value, reason, base } = checked
  const target = carried(state, carrierOf(checked), value)
  const taken = takeItem(state, target, quantity)
  const did = `${label} loses ${itemText(target.name, taken)}`
  return [editCard(did, reason), { type: 'item_removed', ...base, item: target.id, name: target.name, quantity: taken, text: `${did}.` }]
}

function hp({ creature: who, label, value, reason, base }: CheckedEdit, ctx: CommandContext): Event[] {
  if (!Object.hasOwn(who, 'hp')) throw new IllegalActionError(`${label} has no hit points`)
  const match = HP_CHANGE.exec(value)
  if (match === null) {
    throw new IllegalActionError(`an hp change is a signed number or dice, such as -3 or +1d6, got ${pyRepr(value)}`)
  }
  const sign = match[1] === '-' ? -1 : 1
  const amountText = match[2]!
  let rolled: DiceRoll | null = null
  let amount: number
  if (pyIsDigit(amountText)) {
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
  const wanted = hitPoints(who) + sign * amount
  const left = setHitPoints(who, wanted)
  const changed: Event = { type: 'hp_changed', ...base, change: sign * amount, hp: left, text: `${label} has ${left} HP.` }
  if (wanted > left) changed.over_max = true
  return [card, changed]
}

/** `max_hp`: set the maximum of the member's hit points. */
function maxHp(run: CommandRun, checked: CheckedEdit): Event[] {
  const max = wholeNumber('the maximum HP', checked.value)
  if (max < 1) throw new IllegalActionError(`the maximum HP must be at least 1, got ${max}`)
  return sheetEdit(run, checked, { field: 'hp', part: 'max' })
}

/** Set one field of the member's sheet to the edit's value, with the checks of `setField`, and show an edit card. */
function sheetEdit(run: CommandRun, { label, value, reason, base }: CheckedEdit, target: { field: string; part?: string }): Event[] {
  const set = setField(run.state, { ...target, who: base.who, value }, run.memberFields)[0]!
  const field = run.memberFields.find((f) => f.key === target.field)!
  return [editCard(`${label}: ${field.label} ${shownValue(set.old)} → ${shownValue(set.new)}`, reason)]
}

/** `xp`: add the edit's value to the member's XP. */
function addXp(run: CommandRun, checked: CheckedEdit): Event[] {
  const held = (checked.creature.xp ?? 0) as number
  const total = held + wholeNumber('the XP to add', checked.value)
  if (total < 0) throw new IllegalActionError(`${checked.label} has only ${held} XP`)
  return sheetEdit(run, { ...checked, value: String(total) }, { field: 'xp' })
}

/** The mechanics card of a Referee edit with no roll: what changed and why, with its `tone` for the party. */
export function editCard(did: string, reason: string, tone = 'mixed'): Event {
  return {
    type: 'mechanics', procedure: 'edit', outcome: 'edit', tone, ...noRoll(), reason,
    text: `${did}. Reason: ${reason}`,
  }
}

/** Refuse a change of the player that only the Referee can send. */
function checkRefereeEdit({ command, actor }: CommandRun): void {
  if (actor !== PLAYER) return
  const change = command.change as string
  if (SHEET_CHANGES.includes(change)) throw new ActorError(`only the referee can send the change ${change}`)
  if (command.kind !== undefined || command.data !== undefined) throw new ActorError('only the referee can add an item with a kind or data')
}

export const editCommands: CommandFamily = {
  edit: (run) => {
    checkPlayerEdits(run)
    checkRefereeEdit(run)
    if (run.command.change === 'light') checkLightAnswer(run.registry)
    return edit(run)
  },
}
