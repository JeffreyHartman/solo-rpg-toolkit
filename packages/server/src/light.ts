/**
 * The light, ported from `light.py`: the engine's list of light sources and its burn on the turn clock (ADR 0009).
 *
 * `state.light` is a list of `{id, source, bearer, remaining: {value, max}}`. `bearer` is the name of a party member,
 * or null for a source that no member holds yet. The ruleset keeps the turn clock and emits the `turn` event. The
 * engine burns one from each `remaining` on that event, and a source at 0 leaves the list.
 *
 * A ruleset answers the `light_requested` event with a `light_lit` event,
 * `{type: "light_lit", source, bearer, turns, text}`, and the engine adds the source to the list.
 *
 * The `light` command is in `commands/light.ts`.
 */
import { MEMBER_RENAMED } from './commands/fieldedits.ts'
import { IllegalActionError } from './errors.ts'
import { isWholeNumber, pyGet, pyIntOf, pyIsDigit, pyRepr, pyStr } from './python.ts'
import type { Registry } from './registry.ts'
import type { Event, State } from './state.ts'

export const LIGHT = 'light'
export const LIGHT_REQUESTED = 'light_requested'
export const LIGHT_LIT = 'light_lit'
export const LIGHT_OUT = 'light_out'
export const TURN = 'turn'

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
export function sourcesOf(state: State): LightSource[] {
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
  if (!isWholeNumber(turns) || turns <= 0) {
    throw new IllegalActionError(`a light source burns for a positive whole number of turns, got ${pyRepr(turns ?? null)}`)
  }
  member(state, event.bearer ?? null)
  const sources = sourcesOf(state)
  const source = newSource(sources as unknown as Record<string, unknown>[], pyStr(event.source), event.bearer as string, turns)
  sources.push(source)
  event.id = source.id
  return []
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

export function outEvent(source: LightSource): Event {
  const holder = source.bearer ? `${source.bearer}'s` : 'The'
  return {
    type: LIGHT_OUT, id: source.id, source: source.source, bearer: source.bearer,
    text: `${holder} ${source.source} burns out.`,
  }
}

export function member(state: State, name: unknown): string {
  if (!state.party.members.some((m) => m.name === name)) {
    throw new IllegalActionError(`a light source is held by a party member, and there is none named ${pyRepr(name)}`)
  }
  return pyStr(name)
}

export function label(source: LightSource): string {
  const track = source.remaining
  const held = source.bearer ? ` (${source.bearer})` : ''
  return `${source.source} ${track.value}/${track.max}${held}`
}

/** The engine's answers to its own events, which run before the plugin triggers of the same event. */
export const ENGINE_TRIGGERS: Readonly<Record<string, (state: State, event: Event) => Event[]>> = {
  [TURN]: burn,
  [LIGHT_LIT]: lit,
  [MEMBER_RENAMED]: renamed,
}
