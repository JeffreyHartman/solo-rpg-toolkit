/**
 * The `light` command of the player, ported from `light.py` (ADR 0009). The light sources and their burn are in
 * `light.ts`.
 *
 * A `light` command is `{type: "light", op, ...}`:
 *
 * - `{op: "light", who, source}`: the living member with the id `who` lights a source. A direct action, which emits `light_requested`.
 * - `{op: "remove", id}`: a `free` edit, one `field_edited` event.
 * - `{op: "set", id, cell: "bearer", value}`: a `free` edit to the living member with the id `value`, one `field_edited` event.
 * - `{op: "set", id, cell: "remaining", part, value}`: a `correction` of `value` or `max` to `value` of the light unit
 *   (`Registry.lightUnit`), one "Player edit" card. A source corrected to 0 leaves the list.
 */
import type { CommandFamily } from './command.ts'
import { FIELD_EDITED, PLAYER_EDIT } from './fieldedits.ts'
import { IllegalActionError } from '../errors.ts'
import { checkLightAnswer, inUnit, label, LIGHT, LIGHT_REQUESTED, outEvent, sourcesOf, type LightSource } from '../light.ts'
import { livingMember } from '../party.ts'
import { isWholeNumber, pyCopy, pyInt, pyOr, pyRepr, pyStr, pyStrip } from '../python.ts'
import { noRoll, type Event, type State } from '../state.ts'
import type { TimeUnit } from '../time.ts'

const REMAINING_PARTS = ['value', 'max']

export function lightCommand(state: State, command: Record<string, unknown>, unit: TimeUnit | null): Event[] {
  const op = command.op
  if (op === 'light') {
    const who = livingMember(state, command.who ?? null)
    const name = pyStrip(pyStr(pyOr(command.source, '')))
    if (!name) throw new IllegalActionError('name the light source to light, for example a torch')
    return [{ type: LIGHT_REQUESTED, who: who.id, source: name, text: `${who.name} lights a ${name}.` }]
  }
  const sources = sourcesOf(state)
  const source = sources.find((s) => s.id === command.id)
  if (source === undefined) throw new IllegalActionError(`no light source ${pyRepr(command.id ?? null)}`)
  const before = label(state, source, unit)
  if (op === 'remove') {
    sources.splice(sources.indexOf(source), 1)
    return [edited(source, 'remove', null, null, pyCopy(source), null, `Light − ${before}`)]
  }
  if (op !== 'set') throw new IllegalActionError(`a light edit lights, removes, or changes a source, not ${pyRepr(op ?? null)}`)
  const cell = command.cell
  if (cell === 'bearer') {
    const old = source.bearer
    const oldName = state.party.members.find((m) => m.id === old)?.name ?? 'nobody'
    const new_ = livingMember(state, command.value ?? null)
    source.bearer = new_.id
    return [edited(source, 'set', 'bearer', null, old, new_.id, `Light ${before} bearer ${oldName} → ${new_.name}`)]
  }
  if (cell !== 'remaining') {
    throw new IllegalActionError(`a light source has a bearer and a remaining time, not ${pyRepr(cell ?? null)}`)
  }
  return correct(state, sources, source, unit, command.part ?? null, command.value ?? null)
}

function correct(state: State, sources: LightSource[], source: LightSource, unit: TimeUnit | null, part: unknown, given: unknown): Event[] {
  if (typeof part !== 'string' || !REMAINING_PARTS.includes(part)) {
    throw new IllegalActionError(`a correction of the remaining time sets its value or its max, not ${pyRepr(part)}`)
  }
  let value: number
  if (isWholeNumber(given)) {
    value = given
  } else {
    const parsed = pyInt(pyStrip(pyStr(given)))
    if (parsed === null) throw new IllegalActionError(`the remaining time is a whole number of ${unit?.plural ?? 'seconds'}, got ${pyRepr(given)}`)
    value = parsed
  }
  const track = source.remaining
  const max = inUnit(track.max, unit)
  if (value < 0 || (part === 'value' && value > max)) {
    throw new IllegalActionError(`the remaining time must be from 0 to ${max}, got ${value}`)
  }
  const before = label(state, source, unit)
  const old = pyCopy(track)
  track[part as 'value' | 'max'] = value * (unit?.seconds ?? 1)
  track.value = Math.min(track.value, track.max)
  const card: Event = {
    type: 'mechanics', procedure: 'set_field', outcome: 'edit', ...noRoll(),
    who: source.bearer, field: LIGHT, op: 'set', row: source.id,
    cell: 'remaining', part, old, new: pyCopy(track),
    text: `${PLAYER_EDIT}. Light: ${before} → ${label(state, source, unit)}`,
  }
  if (track.value > 0) return [card]
  sources.splice(sources.indexOf(source), 1)
  return [card, outEvent(state, source)]
}

function edited(source: LightSource, op: string, cell: string | null, part: string | null, old: unknown, new_: unknown, text: string): Event {
  return { type: FIELD_EDITED, who: source.bearer, field: LIGHT, op, row: source.id, cell, part, old, new: new_, text }
}

export const lightCommands: CommandFamily = {
  light: (run) => {
    if (run.command.op === 'light') checkLightAnswer(run.registry)
    return lightCommand(run.state, run.command, run.registry.lightUnit)
  },
}
