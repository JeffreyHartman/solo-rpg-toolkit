/**
 * The light, ported from `light.py`: the engine's list of light sources, its burn on the turn clock, and the `light`
 * command (ADR 0009).
 *
 * `state.light` is a list of `{id, source, bearer, remaining: {value, max}}`. `bearer` is the name of a party member,
 * or null for a source that no member holds yet. The ruleset keeps the turn clock and emits the `turn` event. The
 * engine burns one from each `remaining` on that event, and a source at 0 leaves the list.
 *
 * A ruleset answers the `light_requested` event with a `light_lit` event,
 * `{type: "light_lit", source, bearer, turns, text}`, and the engine adds the source to the list.
 *
 * A `light` command is `{type: "light", op, ...}`, from the player:
 *
 * - `{op: "light", who, source}`: a party member lights a source. A direct action, which emits `light_requested`.
 * - `{op: "remove", id}`: a `free` edit, one `field_edited` event.
 * - `{op: "set", id, cell: "bearer", value}`: a `free` edit, one `field_edited` event.
 * - `{op: "set", id, cell: "remaining", part, value}`: a `correction` of `value` or `max`, one "Player edit" card. A
 *   source corrected to 0 leaves the list.
 */
import type { CommandFamily } from './commands/command.ts'
import { FIELD_EDITED, MEMBER_RENAMED, PLAYER_EDIT } from './commands/fieldedits.ts'
import { IllegalActionError } from './errors.ts'
import { pyCopy, pyGet, pyInt, pyIntOf, pyIsDigit, pyOr, pyRepr, pyStr, pyStrip } from './python.ts'
import type { Registry } from './registry.ts'
import type { Event, State } from './state.ts'

export const LIGHT = 'light'
export const LIGHT_REQUESTED = 'light_requested'
export const LIGHT_LIT = 'light_lit'
export const LIGHT_OUT = 'light_out'
export const TURN = 'turn'
const REMAINING_PARTS = ['value', 'max']

export interface LightSource {
  id: string
  source: string
  bearer: string | null
  remaining: { value: number; max: number }
}

/** A source with a full track of `turns` and an id that no source in `sources` holds. */
export function newSource(sources: readonly Record<string, unknown>[], source: string, bearer: string | null, turns: number): LightSource {
  const taken = sources
    .filter((s) => pyStr(pyGet(s, 'id', '')).startsWith('l') && pyIsDigit((s.id as string).slice(1)))
    .map((s) => pyIntOf((s.id as string).slice(1)))
  return { id: `l${Math.max(0, ...taken) + 1}`, source, bearer, remaining: { value: turns, max: turns } }
}

/** Python's `state.setdefault("light", [])`. */
function sourcesOf(state: State): LightSource[] {
  if (!Object.hasOwn(state, LIGHT)) state.light = []
  return state.light as LightSource[]
}

/** Burn one from each source on a `turn` event, and drop each source that reaches 0 with a `light_out` event. */
export function burn(state: State, _event: Event): Event[] {
  const sources = sourcesOf(state)
  const out: Event[] = []
  for (const source of [...sources]) {
    source.remaining.value -= 1
    if (source.remaining.value <= 0) {
      sources.splice(sources.indexOf(source), 1)
      out.push(outEvent(source))
    }
  }
  return out
}

/** Add the source of a ruleset's `light_lit` event to the list, and write its new id into the event. */
export function lit(state: State, event: Event): Event[] {
  const turns = event.turns
  if (typeof turns !== 'number' || !Number.isInteger(turns) || turns <= 0) {
    throw new IllegalActionError(`a light source burns for a positive whole number of turns, got ${pyRepr(turns ?? null)}`)
  }
  member(state, event.bearer ?? null)
  const sources = sourcesOf(state)
  const source = newSource(sources as unknown as Record<string, unknown>[], pyStr(event.source), event.bearer as string, turns)
  sources.push(source)
  event.id = source.id
  return []
}

export function lightCommand(state: State, command: Record<string, unknown>): Event[] {
  const op = command.op
  if (op === 'light') {
    const who = member(state, command.who ?? null)
    const name = pyStrip(pyStr(pyOr(command.source, '')))
    if (!name) throw new IllegalActionError('name the light source to light, for example a torch')
    return [{ type: LIGHT_REQUESTED, who, source: name, text: `${who} lights a ${name}.` }]
  }
  const sources = sourcesOf(state)
  const source = sources.find((s) => s.id === command.id)
  if (source === undefined) throw new IllegalActionError(`no light source ${pyRepr(command.id ?? null)}`)
  const before = label(source)
  if (op === 'remove') {
    sources.splice(sources.indexOf(source), 1)
    return [edited(source, 'remove', null, null, pyCopy(source), null, `Light − ${before}`)]
  }
  if (op !== 'set') throw new IllegalActionError(`a light edit lights, removes, or changes a source, not ${pyRepr(op ?? null)}`)
  const cell = command.cell
  if (cell === 'bearer') {
    const old = source.bearer
    const new_ = member(state, command.value ?? null)
    source.bearer = new_
    return [edited(source, 'set', 'bearer', null, old, new_, `Light ${before} bearer ${old || 'nobody'} → ${new_}`)]
  }
  if (cell !== 'remaining') {
    throw new IllegalActionError(`a light source has a bearer and a remaining time, not ${pyRepr(cell ?? null)}`)
  }
  return correct(sources, source, command.part ?? null, command.value ?? null)
}

/** Give each source that the renamed member of a `member_renamed` event bears the member's new name. */
export function renamed(state: State, event: Event): Event[] {
  for (const source of (Object.hasOwn(state, LIGHT) ? state.light : []) as LightSource[]) {
    if (source.bearer === event.old) source.bearer = event.new as string
  }
  return []
}

/** Each source as "torch 4/6 (Aldo)", joined with commas, or "darkness" when none burns. */
export function status(sources: readonly LightSource[]): string {
  return sources.map(label).join(', ') || 'darkness'
}

/** Refuse to light a source when no plugin answers `light_requested` with a burn time. */
export function checkLightAnswer(registry: Registry): void {
  const answers = Object.hasOwn(registry.triggers, LIGHT_REQUESTED) ? registry.triggers[LIGHT_REQUESTED]! : []
  if (!answers.length) throw new IllegalActionError('no plugin in this campaign gives the burn time of a light source')
}

function correct(sources: LightSource[], source: LightSource, part: unknown, given: unknown): Event[] {
  if (typeof part !== 'string' || !REMAINING_PARTS.includes(part)) {
    throw new IllegalActionError(`a correction of the remaining time sets its value or its max, not ${pyRepr(part)}`)
  }
  let value: number
  if (typeof given === 'number' && Number.isInteger(given)) {
    value = given
  } else {
    const parsed = pyInt(pyStrip(pyStr(given)))
    if (parsed === null) throw new IllegalActionError(`the remaining time is a whole number of turns, got ${pyRepr(given)}`)
    value = parsed
  }
  const track = source.remaining
  if (value < 0 || (part === 'value' && value > track.max)) {
    throw new IllegalActionError(`the remaining time must be from 0 to ${track.max}, got ${value}`)
  }
  const before = label(source)
  const old = pyCopy(track)
  track[part as 'value' | 'max'] = value
  track.value = Math.min(track.value, track.max)
  const card: Event = {
    type: 'mechanics', procedure: 'set_field', outcome: 'edit', dice: '', rolls: [], total: null,
    who: source.bearer, field: LIGHT, op: 'set', row: source.id,
    cell: 'remaining', part, old, new: pyCopy(track),
    text: `${PLAYER_EDIT}. Light: ${before} → ${label(source)}`,
  }
  if (track.value > 0) return [card]
  sources.splice(sources.indexOf(source), 1)
  return [card, outEvent(source)]
}

function edited(source: LightSource, op: string, cell: string | null, part: string | null, old: unknown, new_: unknown, text: string): Event {
  return { type: FIELD_EDITED, who: source.bearer, field: LIGHT, op, row: source.id, cell, part, old, new: new_, text }
}

function outEvent(source: LightSource): Event {
  const holder = source.bearer ? `${source.bearer}'s` : 'The'
  return {
    type: LIGHT_OUT, id: source.id, source: source.source, bearer: source.bearer,
    text: `${holder} ${source.source} burns out.`,
  }
}

function member(state: State, name: unknown): string {
  if (!state.party.members.some((m) => m.name === name)) {
    throw new IllegalActionError(`a light source is held by a party member, and there is none named ${pyRepr(name)}`)
  }
  return pyStr(name)
}

function label(source: LightSource): string {
  const track = source.remaining
  const held = source.bearer ? ` (${source.bearer})` : ''
  return `${source.source} ${track.value}/${track.max}${held}`
}

export const lightCommands: CommandFamily = {
  light: (run) => {
    if (run.command.op === 'light') checkLightAnswer(run.registry)
    return lightCommand(run.state, run.command)
  },
}

/** The engine's answers to its own events, which run before the plugin triggers of the same event. */
export const ENGINE_TRIGGERS: Readonly<Record<string, (state: State, event: Event) => Event[]>> = {
  [TURN]: burn,
  [LIGHT_LIT]: lit,
  [MEMBER_RENAMED]: renamed,
}
