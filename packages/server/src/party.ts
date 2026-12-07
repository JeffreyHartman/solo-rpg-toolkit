/**
 * Lookups on `state.party.members` and the fight's monsters, ported from `party.py`. #154 ports the rest of the
 * module (`standing`, `monsterLabel`, `hitPoints`, `setHitPoints`).
 */
import { IllegalActionError } from './errors.ts'
import { pyStr } from './python.ts'
import type { Member, State } from './state.ts'

/** The party member called `name`, or `IllegalActionError`. */
export function member(state: State, name: unknown): Member {
  for (const candidate of state.party.members) {
    if (candidate.name === name) return candidate
  }
  throw new IllegalActionError(`no party member named '${pyStr(name)}'`)
}
