/** Lookups on `state.party.members` and the fight's monsters, shared by every plugin, ported from `party.py`. */
import { isDead } from './death.ts'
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

/** The party members with hit points left who are not dead. */
export function standing(state: State): Member[] {
  return state.party.members.filter((m) => hitPoints(m, 1) > 0 && !isDead(m))
}

/** How the log names a monster: its name and id, such as "goblin m1". */
export function monsterLabel(monster: Record<string, unknown>): string {
  return `${pyStr(monster.name)} ${pyStr(monster.id)}`
}

/** The current hit points of a party member or a monster, or `missing` when it has none. `hp` is a track, `{value, max}`. */
export function hitPoints(creature: Record<string, unknown>, missing = 0): number {
  const hp = Object.hasOwn(creature, 'hp') ? (creature.hp as { value: number } | null) : null
  return hp === null ? missing : hp.value
}

/** Set the hit points of `creature` between 0 and its maximum and return them. */
export function setHitPoints(creature: Record<string, unknown>, value: number): number {
  const hp = creature.hp as { value: number; max: number }
  hp.value = Math.max(0, Math.min(value, hp.max))
  return hp.value
}
