/**
 * Player edits on the character sheet: the `set_field` command (ADR 0005, ADR 0009), ported from `fieldedits.py`.
 *
 * A `set_field` command is `{type: "set_field", who, field, part, value}`. `who` is a party member's name, and `field`
 * is the key of one of its member field specs; or `who` is `"party"`, and `field` is the key of a party field spec,
 * such as the party gear or the coins. `part` names the integer of a `group` field, or `value` or `max` of a `track`
 * field; other types take no part.
 *
 * A `list` field takes one of three shapes:
 *
 * - `{op: "add", value: {sub-field: value, ...}}` adds a row. A missing cell gets the empty value of its type.
 * - `{op: "remove", row: key}` removes the row whose key sub-field is `key`.
 * - `{row: key, cell: sub-field, part?, value}` changes one cell. `part` is `value` or `max` of a track cell.
 *
 * The edit kind of the spec decides what the edit returns:
 *
 * - `free`: one `field_edited` event, which the chat does not show.
 * - `correction`: one "Player edit" mechanics card, with the old and the new value.
 * - `derived`: nothing. The engine refuses the edit with `DerivedFieldError`.
 *
 * Both events carry `who`, `field`, `part`, `old` and `new`. A list edit also carries `op` (`add`, `remove` or `set`),
 * `row` and `cell`. An added row has `old` null and a removed row has `new` null.
 *
 * A change of a member's name adds a `member_renamed` event, `{type, old, new, text}`, after the edit event, with the
 * same text. A plugin that keeps member names answers it with a trigger.
 */
import * as combatFrame from '../combat.ts'
import { ActorError, DerivedFieldError, IllegalActionError } from '../errors.ts'
import { rowText, type FieldSpec } from '../fields.ts'
import { PARTY } from '../gear.ts'
import { isWholeNumber, checkHashable, pyDict, pyGet, pyInt, pyOr, pyRepr, pyStr, pyStrip, type PyDict, type PyValue } from '../python.ts'
import { PLAYER } from '../registry.ts'
import type { Event, State } from '../state.ts'
import type { CommandFamily, CommandRun } from './command.ts'

export const FIELD_EDITED = 'field_edited'
export const MEMBER_RENAMED = 'member_renamed'
export const PLAYER_EDIT = 'Player edit'
/** The one outcome of a correction card, which the engine registers under the card procedure `set_field`. */
export const SET_FIELD_OUTCOMES = [{ id: 'edit', label: PLAYER_EDIT, tone: 'mixed' }]
const TRACK_PARTS = ['value', 'max']

type Row = PyDict<PyValue>
type Subject = Record<string, unknown>

/**
 * Apply one edit to a member with its member field `specs`, or to the party with `partySpecs`. With `raiseMax`, a
 * track value above the track's max raises the max to that value, unless the ruleset calculates the max. Without it,
 * the edit is refused. The engine sets it for a player edit.
 */
export function setField(
  state: State,
  command: Record<string, unknown>,
  specs: readonly FieldSpec[],
  partySpecs: readonly FieldSpec[] = [],
  raiseMax = false,
): Event[] {
  const who = pyStr(pyOr(command.who, ''))
  let subject: Subject | undefined
  if (who === PARTY) {
    subject = state.party
    specs = partySpecs
  } else {
    subject = state.party.members.find((m) => m.name === who)
  }
  if (subject === undefined) throw new IllegalActionError(`no party member named '${who}'`)
  return editSubject(state, who, subject, specs, command, raiseMax)
}

/**
 * Apply one edit to `subject`, which holds the values of `specs`. `who` names the subject in the events. PROTOTYPE
 * (#131): `set_module_field` calls it with the plugin data of a module as the subject.
 */
export function editSubject(
  state: State,
  who: string,
  subject: Record<string, unknown>,
  specs: readonly FieldSpec[],
  command: Record<string, unknown>,
  raiseMax = false,
): Event[] {
  const key = command.field
  const spec = specs.find((s) => s.key === key)
  if (spec === undefined) throw new IllegalActionError(`${who} has no field '${pyStr(key)}'`)
  if (spec.edit === 'derived') throw new DerivedFieldError(`${spec.label} is calculated by the ruleset; nobody edits it`)
  const part = given(command, 'part')
  const value = given(command, 'value')
  if (spec.type === 'list') return listEdit(who, subject, spec, command, raiseMax)
  let old: unknown
  let new_: unknown
  let label: string
  if (spec.type === 'group') {
    ;[old, new_, label] = setGroup(subject, spec, part, value)
  } else if (spec.type === 'track') {
    ;[old, new_, label] = setTrack(subject, spec, part, value, raiseMax)
  } else {
    if (part !== null) throw new IllegalActionError(`${spec.label} has no parts`)
    old = pyGet(subject, spec.key, null)
    new_ = checked(spec, spec.label, value)
    label = spec.label
    if (spec.key === 'name' && who !== PARTY) new_ = newName(state, who, new_ as string)
    subject[spec.key] = new_
  }
  const data = { who, field: spec.key, part, old, new: new_ }
  const events = editEvents(spec, data, `${label} ${shown(old)} → ${shown(new_)}`, `${label} is now ${shown(new_)}`)
  if (spec.key === 'name' && who !== PARTY && old !== new_) {
    events.push({ type: MEMBER_RENAMED, old, new: new_, text: events[0]!.text })
  }
  return events
}

/** `command.get(key)`: a missing key reads as null. */
function given(command: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(command, key) ? command[key] : null
}

function editEvents(spec: FieldSpec, data: Record<string, unknown>, change: string, freeText: string): Event[] {
  const who = data.who === PARTY ? 'Party' : (data.who as string)
  if (spec.edit === 'free') return [{ type: FIELD_EDITED, ...data, text: `${who}: ${freeText}` }]
  return [{
    type: 'mechanics', procedure: 'set_field', outcome: 'edit', dice: '', rolls: [], total: null,
    ...data, text: `${PLAYER_EDIT}. ${who}: ${change}`,
  }]
}

/** The `[old, new]` member names of the `member_renamed` events in `events`, in order. */
export function renames(events: readonly Event[]): [string, string][] {
  return events.filter((e) => e.type === MEMBER_RENAMED).map((e) => [e.old as string, e.new as string])
}

function listEdit(who: string, subject: Subject, spec: FieldSpec, command: Record<string, unknown>, raiseMax: boolean): Event[] {
  if (!Object.hasOwn(subject, spec.key)) subject[spec.key] = []
  const rows = subject[spec.key] as Row[]
  const rowKey = spec.rowKey!
  const op = pyOr(command.op, 'set')
  const part = given(command, 'part')
  let old: unknown
  let new_: unknown
  let cell: unknown = null
  let change: string
  if (op === 'add') {
    const row = newRow(spec, rows, given(command, 'value'))
    rows.push(row)
    old = null
    new_ = row
    change = `${spec.label} + ${rowText(spec, row)}`
  } else if (op === 'remove') {
    const row = findRow(spec, rows, given(command, 'row'))
    rows.splice(rows.indexOf(row), 1)
    old = row
    new_ = null
    change = `${spec.label} − ${rowText(spec, row)}`
  } else if (op === 'set') {
    const row = findRow(spec, rows, given(command, 'row'))
    cell = given(command, 'cell')
    const sub = spec.subField(cell)
    if (sub === undefined) throw new IllegalActionError(`${spec.label} has no sub-field ${pyRepr(cell)}`)
    const label = `${spec.label} ${pyStr(row[rowKey])} ${sub.label}`
    if (sub.type === 'track') {
      ;[old, new_] = setTrack(row, sub, part, given(command, 'value'), raiseMax)
    } else {
      if (part !== null) throw new IllegalActionError(`${sub.label} has no parts`)
      old = pyGet(row, cell, null)
      new_ = cellValue(sub, label, given(command, 'value'))
      if (cell === rowKey) unique(spec, rows.filter((r) => r !== row), new_)
      row[cell as string] = new_ as PyValue
    }
    change = `${label} ${shown(old)} → ${shown(new_)}`
  } else {
    throw new IllegalActionError(`a list edit adds a row, removes a row, or changes a cell, not ${pyRepr(op)}`)
  }
  const key = op === 'add' ? (new_ as Row)[rowKey] : given(command, 'row')
  const data = { who, field: spec.key, op, row: key, cell, part, old, new: new_ }
  return editEvents(spec, data, change, change)
}

function findRow(spec: FieldSpec, rows: Row[], key: unknown): Row {
  const row = rows.find((r) => pyStr(pyGet(r, spec.rowKey, null)) === pyStr(key))
  if (row === undefined) throw new IllegalActionError(`${spec.label} has no row ${pyRepr(key)}`)
  return row
}

function newRow(spec: FieldSpec, rows: Row[], value: unknown): Row {
  if (!isDict(value)) throw new IllegalActionError(`a new ${spec.label} row is a set of cells, got ${pyRepr(value)}`)
  const unknown = Object.keys(value).filter((k) => spec.subField(k) === undefined)
  if (unknown.length) throw new IllegalActionError(`${spec.label} has no sub-field ${unknown.map((k) => pyRepr(k)).join(', ')}`)
  const row = pyDict<PyValue>()
  for (const sub of spec.fields) {
    const cell = pyGet(value, sub.key, null)
    row[sub.key] = (cell === null ? empty(sub) : cellValue(sub, `${spec.label} ${sub.label}`, cell)) as PyValue
  }
  unique(spec, rows, row[spec.rowKey!])
  return row
}

function unique(spec: FieldSpec, others: Row[], key: unknown): void {
  if (key === '') throw new IllegalActionError(`a ${spec.label} row needs ${spec.subField(spec.rowKey)!.label}`)
  if (others.some((r) => pyStr(pyGet(r, spec.rowKey, null)) === pyStr(key))) {
    throw new IllegalActionError(`${spec.label} already has a row ${pyStr(key)}`)
  }
}

function cellValue(sub: FieldSpec, label: string, value: unknown): unknown {
  if (sub.type !== 'track') {
    const checkedValue = checked(sub, label, value)
    return typeof checkedValue === 'string' ? pyStrip(checkedValue) : checkedValue
  }
  const keys = isDict(value) ? Object.keys(value) : []
  if (!isDict(value) || keys.length !== TRACK_PARTS.length || !TRACK_PARTS.every((k) => keys.includes(k))) {
    throw new IllegalActionError(`${label} is a value and a max, got ${pyRepr(value)}`)
  }
  const number = integer(label, value.value)
  const top = integer(label, value.max)
  const low = sub.min ?? 0
  if (!(low <= number && number <= top)) throw new IllegalActionError(`${label} must be from ${low} to ${top}, got ${number}`)
  return pyDict<PyValue>([['value', number], ['max', top]])
}

function empty(sub: FieldSpec): PyValue {
  if (sub.type === 'track') {
    const low = sub.min ?? 0
    return pyDict<PyValue>([['value', low], ['max', low]])
  }
  if (sub.type === 'integer' && sub.default !== null) return sub.default
  if (sub.type === 'integer') return 0
  if (sub.type === 'boolean') return false
  if (sub.type === 'choice') return sub.choices[0] ?? ''
  return ''
}

function newName(state: State, who: string, value: string): string {
  const name = pyStrip(value)
  if (!name) throw new IllegalActionError('a party member needs a name')
  if (name.toLowerCase() === PARTY) throw new IllegalActionError(`'${name}' names the whole party; a member needs another name`)
  if (name !== who && state.party.members.some((m) => m.name === name)) {
    throw new IllegalActionError(`the party already has a member named ${name}`)
  }
  return name
}

function setGroup(subject: Subject, spec: FieldSpec, part: unknown, value: unknown): [unknown, number, string] {
  checkHashable(part)
  const named = spec.parts.find(([key]) => key === part)
  if (named === undefined) {
    throw new IllegalActionError(`${spec.label} has no part ${pyRepr(part)}; its parts are ${spec.parts.map(([key]) => key).join(', ')}`)
  }
  const label = `${spec.label} ${named[1]}`
  if (!Object.hasOwn(subject, spec.key)) subject[spec.key] = pyDict()
  const group = subject[spec.key] as PyDict<PyValue>
  const old = pyGet(group, part, null)
  const new_ = integer(label, value)
  group[part as string] = new_
  return [old, new_, label]
}

function setTrack(subject: Subject, spec: FieldSpec, part: unknown, value: unknown, raiseMax: boolean): [unknown, unknown, string] {
  if (!TRACK_PARTS.includes(part as string)) {
    throw new IllegalActionError(`a track edit sets its value or its max, not ${pyRepr(part)}`)
  }
  if (part === 'max' && spec.maxDerived) {
    throw new DerivedFieldError(`the maximum of ${spec.label} is calculated by the ruleset; nobody edits it`)
  }
  const track = pyGet(subject, spec.key, null)
  if (!isDict(track)) throw new IllegalActionError(`${spec.label} is not set`)
  const number = integer(spec.label, value)
  const low = spec.min ?? 0
  if (number < low) throw new IllegalActionError(`${spec.label} must be at least ${low}, got ${number}`)
  const old = pyDict(Object.entries(track))
  if (part === 'value') {
    if (number > (track.max as number) && raiseMax && !spec.maxDerived) track.max = number
    if (number > (track.max as number)) {
      throw new IllegalActionError(`${spec.label} must be at most ${pyStr(track.max)}, got ${number}`)
    }
    track.value = number
  } else {
    track.max = number
    track.value = Math.min(track.value as number, number)
  }
  return [old, pyDict(Object.entries(track)), spec.label]
}

function checked(spec: FieldSpec, label: string, value: unknown): unknown {
  if (spec.type === 'integer') return integer(label, value)
  if (spec.type === 'boolean') {
    if (typeof value !== 'boolean') throw new IllegalActionError(`${label} is yes or no, got ${pyRepr(value)}`)
    return value
  }
  if (spec.type === 'choice') {
    if (typeof value !== 'string' || !spec.choices.includes(value)) {
      throw new IllegalActionError(`${label} must be one of ${spec.choices.join(', ')}, got ${pyRepr(value)}`)
    }
    return value
  }
  if (typeof value !== 'string') throw new IllegalActionError(`${label} is text, got ${pyRepr(value)}`)
  return value
}

/** Python's `type(value) is int`, or `int(value.strip())` of a string. A boolean is not a whole number. */
function integer(label: string, value: unknown): number {
  if (isWholeNumber(value)) return value
  if (typeof value === 'string') {
    const number = pyInt(pyStrip(value))
    if (number !== null) return number
  }
  throw new IllegalActionError(`${label} is a whole number, got ${pyRepr(value)}`)
}

function shown(value: unknown): string {
  if (isDict(value)) {
    const keys = Object.keys(value)
    if (keys.length === 2 && TRACK_PARTS.every((k) => keys.includes(k))) return `${pyStr(value.value)}/${pyStr(value.max)}`
  }
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  return value === null || value === undefined || value === '' ? 'not set' : pyStr(value)
}

function isDict(value: unknown): value is Record<string, PyValue> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Refuse a rename while a proposal or a judgment call waits, since either may name the member. */
function checkNothingWaits(state: State): void {
  if (state.proposals!.pending.length || state.judgments!.pending.length) {
    throw new IllegalActionError('answer the waiting proposal or judgment call before renaming a member')
  }
}

/**
 * Refuse an `edit` or a `set_field` of the player whose `who` is neither the party nor a party member. A list or a
 * dict as `who` raises Python's `TypeError`, as the set lookup of `engine.py` does.
 */
export function checkPlayerEdits(run: CommandRun): void {
  const who = given(run.command, 'who')
  if (run.actor !== PLAYER) return
  checkHashable(who)
  if (who !== PARTY && !run.state.party.members.some((m) => m.name === who)) {
    throw new ActorError(`the player can edit only a party member, not '${pyStr(who)}'`)
  }
}

/** True when a row of the fight has the id `who`. */
function inFight(state: State, who: string): boolean {
  const combat = combatFrame.combatOf(state)
  return combat !== null && combatFrame.findRow(combat, who) !== null
}

export const fieldEditCommands: CommandFamily = {
  set_field: (run) => {
    const { state, command, actor } = run
    if (inFight(state, pyStr(pyOr(command.who, '')))) {
      throw new DerivedFieldError('a foe in the fight is changed only by the Referee, with edit')
    }
    checkPlayerEdits(run)
    if (command.field === 'name' && command.who !== PARTY) checkNothingWaits(state)
    return setField(state, command, run.registry.memberFields, run.partyFields, actor === PLAYER)
  },
}
