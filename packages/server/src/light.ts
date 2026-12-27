/**
 * The light, ported from `light.py`: the engine's list of light sources and its burn as engine time passes (ADR 0009,
 * ADR 0013).
 *
 * `state.light` is a list of `{id, source, bearer, remaining: {value, max}}`. `bearer` is the id of a party member,
 * or null for a source that no member holds yet. `remaining` counts seconds. On each `time_passed` event the engine
 * burns the seconds of the pass from each `remaining`, and a source at 0 leaves the list. `time_set` burns nothing.
 *
 * A new campaign starts with the starting light that the ruleset names in `Registry.setLightSources`, held by the first
 * member. With an empty party nobody holds it, and the first `character_created` event gives it to that character.
 *
 * A ruleset answers the `light_requested` event with a `light_lit` event,
 * `{type: "light_lit", source, bearer, amount, unit, text}`: the burn time is `amount` of the ruleset time unit with the
 * key `unit`, which the engine converts to seconds before it adds the source to the list. The status line, the state
 * note and the light editor show the time left in the light unit of `Registry.setLightSources`, rounded up. The answer
 * can use up items of the bearer or the party, but not for a `correction` of the Referee.
 *
 * The `light` command is in `commands/light.ts`.
 */
import { IllegalActionError } from './errors.ts'
import { isSettlement } from './mapstate.ts'
import { member } from './party.ts'
import { isWholeNumber, pyGet, pyIntOf, pyIsDigit, pyRepr, pyStr } from './python.ts'
import type { Registry } from './registry.ts'
import type { Event, Member, State } from './state.ts'
import { TIME_PASSED, toSeconds, type TimeUnit } from './time.ts'

export const LIGHT = 'light'
export const LIGHT_REQUESTED = 'light_requested'
export const LIGHT_LIT = 'light_lit'
export const LIGHT_OUT = 'light_out'
export const LIGHT_PASSED = 'light_passed'

export interface LightSource {
  id: string
  source: string
  bearer: string | null
  remaining: { value: number; max: number }
}

/** A source with a full track of `seconds` and an id that no source in `sources` holds. */
export function newSource(sources: readonly Record<string, unknown>[], source: string, bearer: string | null, seconds: number): LightSource {
  const taken = sources
    .filter((s) => pyStr(pyGet(s, 'id', '')).startsWith('l') && pyIsDigit((s.id as string).slice(1)))
    .map((s) => pyIntOf((s.id as string).slice(1)))
  return { id: `l${Math.max(0, ...taken) + 1}`, source, bearer, remaining: { value: seconds, max: seconds } }
}

/** The light that a new campaign starts with: the ruleset's starting source, held by the first member, or none. */
export function startingLight(state: State, registry: Registry): LightSource[] {
  const start = registry.startingLight
  if (start === null) return []
  return [newSource([], start.source, state.party.members[0]?.id ?? null, start.amount * registry.lightUnit!.seconds)]
}

/** Each source that no member holds goes to the member of a `character_created` event. */
function bearUnheld(state: State, event: Event): Event[] {
  for (const source of sourcesOf(state)) source.bearer ||= event.member as string
  return []
}

/** Each source that `from` bears goes to `to`, told in one `light_passed` event. */
export function passLight(state: State, from: Member, to: Member): Event[] {
  const passed = sourcesOf(state).filter((s) => s.bearer === from.id)
  if (!passed.length) return []
  for (const source of passed) source.bearer = to.id
  const names = passed.map((s) => `the ${s.source}`).join(' and ')
  return [{ type: LIGHT_PASSED, from: from.id, to: to.id, text: `${to.name} takes ${names} from ${from.name}.` }]
}

/** Python's `state.setdefault("light", [])`. */
export function sourcesOf(state: State): LightSource[] {
  if (!Object.hasOwn(state, LIGHT)) state.light = []
  return state.light as LightSource[]
}

/** Burn the seconds of a `time_passed` event from each source, and drop each source that reaches 0 with a `light_out` event. */
export function burn(state: State, event: Event): Event[] {
  const seconds = event.seconds as number
  const sources = sourcesOf(state)
  const out: Event[] = []
  for (const source of [...sources]) {
    source.remaining.value = Math.max(0, source.remaining.value - seconds)
    if (source.remaining.value <= 0) {
      sources.splice(sources.indexOf(source), 1)
      out.push(outEvent(state, source))
    }
  }
  return out
}

/** Add the source of a ruleset's `light_lit` event to the list with its burn time in seconds, and write its new id into the event. */
export function lit(state: State, event: Event, units: readonly TimeUnit[]): Event[] {
  const amount = event.amount
  if (!isWholeNumber(amount) || amount <= 0) {
    throw new IllegalActionError(`a light source burns for a positive whole number of a time unit, got ${pyRepr(amount ?? null)}`)
  }
  const seconds = toSeconds(units, amount, pyStr(event.unit ?? null))
  member(state, event.bearer ?? null)
  const sources = sourcesOf(state)
  const source = newSource(sources as unknown as Record<string, unknown>[], pyStr(event.source), event.bearer as string, seconds)
  sources.push(source)
  event.id = source.id
  return []
}

/** `seconds` as a whole count of `unit`, rounded up, or the seconds themselves with no unit. */
export function inUnit(seconds: number, unit: TimeUnit | null): number {
  return unit === null ? seconds : Math.ceil(seconds / unit.seconds)
}

/** Each source as "torch 4/6 (Aldo)" in the light unit `unit`, joined with commas. When none burns it says "darkness", or "none" on a settlement. */
export function status(state: State, sources: readonly LightSource[], unit: TimeUnit | null): string {
  return sources.map((s) => label(state, s, unit)).join(', ') || (isSettlement(state) ? 'none' : 'darkness')
}

/** Refuse to light a source when no plugin answers `light_requested` with a burn time. */
export function checkLightAnswer(registry: Registry): void {
  if (registry.responder(LIGHT_REQUESTED) === null) throw new IllegalActionError('no plugin in this campaign gives the burn time of a light source')
}

/** The event of `source`, which has left the list. */
export function outEvent(state: State, source: LightSource): Event {
  const name = bearerName(state, source)
  const holder = name ? `${name}'s` : 'The'
  return {
    type: LIGHT_OUT, id: source.id, source: source.source, bearer: source.bearer, left: sourcesOf(state).length,
    text: `${holder} ${source.source} burns out.`,
  }
}

/** The name of the member who bears `source`, or null when no member of the party bears it. */
function bearerName(state: State, source: LightSource): string | null {
  return state.party.members.find((m) => m.id === source.bearer)?.name ?? null
}

export function label(state: State, source: LightSource, unit: TimeUnit | null): string {
  const track = source.remaining
  const name = bearerName(state, source)
  const held = name ? ` (${name})` : ''
  return `${source.source} ${inUnit(track.value, unit)}/${inUnit(track.max, unit)}${held}`
}

/** The engine's answers to its own events, which run before the plugin triggers of the same event, with the ruleset's time units. */
export function engineTriggers(units: readonly TimeUnit[]): Readonly<Record<string, (state: State, event: Event) => Event[]>> {
  return {
    [TIME_PASSED]: burn,
    [LIGHT_LIT]: (state, event) => lit(state, event, units),
    character_created: bearUnheld,
  }
}
