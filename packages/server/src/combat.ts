/**
 * The combat frame that the engine owns (ADR 0009), ported from `combat.py`.
 *
 * `state.combat` is null outside a fight. In a fight it is `{map, round, phase_label, rows, plugins}`:
 *
 * - `map`: the id of the map the fight is on.
 * - `round`: the round number, which the ruleset counts.
 * - `phase_label`: what the ruleset says happens now, for example "party acts".
 * - `rows`: one row per foe, `{id, name, token, out}` plus the ruleset's columns, which it describes with
 *   `Registry.addCombatFields`.
 * - `plugins`: `plugin name -> dict` of data that only that plugin reads.
 *
 * A row's `token` is the id of its group token, so one fight can hold several groups. The engine removes a group token
 * once every row of the group is `out`. While only some rows are out, the ruleset sends the new token label as a
 * `token_label` event, which the engine applies. The engine has no initiative model.
 */
import { IllegalActionError } from './errors.ts'
import { activeMapId, findToken } from './mapstate.ts'
import { pyDict, pyOr, pyStr, truthy, type PyDict, type PyValue } from './python.ts'
import type { Event, State } from './state.ts'
import { removeGroup } from './commands/tokens.ts'

export const TOKEN_LABEL = 'token_label'
export const ROUND_STARTED = 'round_started'

/** A foe of the fight: the engine's columns and the ruleset's. */
export interface Row {
  id: string
  name: string
  token: string | null
  out: boolean
  [column: string]: unknown
}

export interface Combat {
  map: string | null
  round: number
  phase_label: string
  rows: Row[]
  plugins: PyDict<PyDict<unknown>>
}

/** The fight of `state`, or null outside a fight. */
export function combatOf(state: State): Combat | null {
  const combat = Object.hasOwn(state, 'combat') ? state.combat : null
  return truthy(combat as PyValue) ? (combat as Combat) : null
}

/** Open a fight on the active map with no rows, and return its frame. */
export function start(state: State, phaseLabel = ''): Combat {
  const combat: Combat = { map: activeMapId(state), round: 0, phase_label: phaseLabel, rows: [], plugins: pyDict() }
  state.combat = combat
  return combat
}

/** Count the next round and return the `round_started` event, which the chat draws as a divider. */
export function beginRound(combat: Combat): Event {
  combat.round += 1
  return { type: ROUND_STARTED, round: combat.round, text: `Round ${combat.round} starts.` }
}

/** Add a foe that stands in `token`'s group, with the next free id (`m1`, `m2`, ...), and return its row. */
export function addRow(combat: Combat, name: string, token: string | null, columns: Record<string, unknown> = {}): Row {
  const taken = new Set(combat.rows.map((r) => r.id))
  let number = combat.rows.length + 1
  while (taken.has(`m${number}`)) number += 1
  const row: Row = { id: `m${number}`, name, token, out: false }
  for (const [key, value] of Object.entries(columns)) row[key] = value
  combat.rows.push(row)
  return row
}

export function findRow(combat: { rows: Row[] }, rowId: string): Row | null {
  return combat.rows.find((r) => r.id === rowId) ?? null
}

/** The rows that are not out. */
export function inFight(combat: Combat): Row[] {
  return combat.rows.filter((r) => !truthy(r.out as PyValue))
}

/** The rows of the group that `token` marks. */
export function groupRows(combat: Combat, token: string | null): Row[] {
  return combat.rows.filter((r) => r.token === token)
}

/** The dict of `combat.plugins[plugin]`, made empty when it is missing. */
export function pluginData(combat: Combat, plugin: string): PyDict<unknown> {
  if (!Object.hasOwn(combat, 'plugins')) combat.plugins = pyDict()
  if (!Object.hasOwn(combat.plugins, plugin)) combat.plugins[plugin] = pyDict()
  return combat.plugins[plugin]!
}

/** Mark the row `rowId` out of the fight, and remove its group token when the whole group is out. */
export function setOut(state: State, rowId: string, why: string): Event[] {
  const row = findRow(state.combat as Combat, rowId)
  if (row === null) throw new IllegalActionError(`no foe '${rowId}' in this fight`)
  row.out = true
  return sweep(state, why)
}

/** Remove each group token that is still on a map and whose rows are all out. Returns the token events. */
export function sweep(state: State, why = 'every foe of the group is out of the fight'): Event[] {
  const combat = combatOf(state)
  if (combat === null) return []
  const events: Event[] = []
  const tokens = [...new Set(combat.rows.filter((r) => truthy(r.token)).map((r) => r.token as string))]
  for (const token of tokens) {
    const rows = groupRows(combat, token)
    if (rows.every((r) => truthy(r.out as PyValue)) && findToken(state, token) !== null) events.push(removeGroup(state, token, why))
  }
  return events
}

/** Close the fight: remove the tokens of groups that are all out, then set `state.combat` to null. */
export function end(state: State, why: string): Event[] {
  const events = sweep(state, why)
  state.combat = null
  return events
}

/** The event a ruleset sends when some rows of a group are out, to give its token a new `label`. */
export function tokenLabel(token: string, label: string, text: string): Event {
  return { type: TOKEN_LABEL, token, label, text }
}

/** Set the label of the token that a `token_label` event names. A token that is gone is skipped. */
export function applyTokenLabel(state: State, event: Event): void {
  const found = findToken(state, pyStr(pyOr(event.token, '')))
  if (found !== null) found[1].label = event.label as string
}
