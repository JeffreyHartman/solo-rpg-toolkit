/**
 * Outcomes of a roll and the check of each mechanics card against them, ported from `outcomes.py` (ADR 0009).
 *
 * A procedure registers its outcomes in order, each `{id, label, tone}`. A mechanics card is
 *
 * - `procedure`: the name its outcomes are registered under.
 * - `outcome`: the id of one of those outcomes.
 * - `tone`: `good`, `mixed` or `bad` for the party; the engine fills the outcome's default.
 * - `dice`, `rolls`, `total`, `text`.
 * - `rule`, `detail`: the citation and the numbers of this roll; `rules.ts` describes them.
 * - `target`: optional `{value, compare, source}`, where `compare` is one of `COMPARES`.
 * - `flags`: optional list of short strings, for example "natural 20".
 * - `ranges`: optional `[{outcome, min?, max?}]`: the totals that give each outcome on this roll.
 *
 * The engine adds `outcome_label`, and a `label` to each range, so a card reads alone in the chat history.
 */
import { TONES, type Tone } from '@solo-rpg/shared/protocol'
import { PluginError } from './errors.ts'
import { isOneOf } from './narrow.ts'
import { pyDict, pyGet, pyRepr, pyStr, truthy, type PyDict, type PyValue } from './python.ts'
import type { Event } from './state.ts'

/** An outcome spec as a plugin writes it: `{id, label, tone}`. */
export type OutcomeSpec = Record<string, PyValue>

export const COMPARES = ['<=', '>=', '<', '>', '='] as const

export interface Outcome {
  id: string
  label: string
  tone: Tone
}

/** Check the outcome specs of `name` and return them in order. Throws `PluginError` for a bad spec. */
export function parseOutcomes(name: string, specs: OutcomeSpec[]): Outcome[] {
  if (!truthy(specs)) throw new PluginError(`'${name}' registers no outcomes`)
  const outcomes: Outcome[] = []
  for (const spec of specs) {
    const outcomeId = spec.id
    const label = spec.label
    const tone = spec.tone
    if (!truthy(outcomeId) || !truthy(label)) {
      throw new PluginError(`'${name}': an outcome needs an id and a label, got ${pyRepr(pyDict(Object.entries(spec)))}`)
    }
    if (!isOneOf(TONES, tone)) {
      throw new PluginError(`'${name}' outcome '${pyStr(outcomeId)}': tone ${pyRepr(tone)} is not one of ${TONES.join(', ')}`)
    }
    if (outcomes.some((o) => o.id === outcomeId)) {
      throw new PluginError(`'${name}' registers outcome '${pyStr(outcomeId)}' twice`)
    }
    outcomes.push({ id: pyStr(outcomeId), label: pyStr(label), tone })
  }
  return outcomes
}

/** Check each mechanics card in `events` and fill its tone and labels in place. Throws `PluginError` for a bad card. */
export function checkCards(outcomes: PyDict<Outcome[]>, events: Event[]): void {
  for (const card of events) {
    if (card.type === 'mechanics') check(outcomes, card)
  }
}

function check(outcomes: PyDict<Outcome[]>, card: Event): void {
  const name = card.procedure
  if (Object.hasOwn(card, 'result')) {
    throw new PluginError(`the card of '${pyStr(name)}' carries a free result string; give it an outcome`)
  }
  const registered = pyGet(outcomes, name)
  if (registered === undefined) {
    throw new PluginError(`'${pyStr(name)}' registers no outcomes, so its card cannot name one`)
  }
  const byId = pyDict<Outcome>(registered.map((o) => [o.id, o]))
  if (!Object.hasOwn(card, 'outcome')) {
    throw new PluginError(`the card of '${pyStr(name)}' has no outcome`)
  }
  const outcome = pyGet(byId, card.outcome)
  if (outcome === undefined) {
    throw new PluginError(`'${pyStr(name)}' did not register outcome '${pyStr(card.outcome)}' (known: ${Object.keys(byId).join(', ')})`)
  }
  if (!Object.hasOwn(card, 'tone')) card.tone = outcome.tone
  if (!isOneOf(TONES, card.tone)) {
    throw new PluginError(`the card of '${pyStr(name)}': tone ${pyRepr(card.tone)} is not one of ${TONES.join(', ')}`)
  }
  card.outcome_label = outcome.label
  const target = card.target as { compare?: unknown } | null | undefined
  if (target?.compare !== undefined && !isOneOf(COMPARES, target.compare)) {
    throw new PluginError(`the card of '${pyStr(name)}': compare ${pyRepr(target.compare)} is not one of ${COMPARES.join(', ')}`)
  }
  for (const range of (card.ranges ?? []) as Record<string, unknown>[]) {
    const ranged = pyGet(byId, range.outcome)
    if (ranged === undefined) {
      throw new PluginError(`the card of '${pyStr(name)}' gives a range for outcome '${pyStr(range.outcome)}' that it did not register`)
    }
    range.label = ranged.label
  }
}
