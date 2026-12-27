/** Lookups on `state.party.members` and the fight's monsters, shared by every plugin, ported from `party.py`. */
import { IllegalActionError } from './errors.ts'
import { pyStr } from './python.ts'
import { nextId, type Member, type State } from './state.ts'

/** The `who` of a command, or the carrier of an item, that is the party, not one member. */
export const PARTY = 'party'

/** The condition that marks a dead member. */
export const DEAD = 'dead'

/** The prefix of a member id. Monster rows of a fight take `m`. */
const MEMBER_ID_PREFIX = 'c'

/** Add a member with the fields of `data` and an id that no member of the campaign has had (ADR 0012), and return it. */
export function addMember(state: State, data: Record<string, unknown>): Member {
  const added = { id: '', ...data } as Member
  added.id = nextId(state, MEMBER_ID_PREFIX)
  state.party.members.push(added)
  return added
}

export function isDead(member: Member): boolean {
  return (member.conditions ?? []).includes(DEAD)
}

/** The character level of `member`, 1 when it has none. */
export function memberLevel(member: Member): number {
  return (member.level ?? 1) as number
}

/** True when `id` is the id of a party member. */
export function isMember(state: State, id: unknown): boolean {
  return state.party.members.some((m) => m.id === id)
}

/**
 * The party member with the id `id`. A command names a member only by id, so a name or an unknown id throws
 * `IllegalActionError` with each member and id.
 */
export function member(state: State, id: unknown): Member {
  const found = state.party.members.find((m) => m.id === id)
  if (found !== undefined) return found
  throw notAMember(state, id)
}

/** The party member with the id `id`, as `member` finds it, who must not be dead. */
export function livingMember(state: State, id: unknown): Member {
  const found = member(state, id)
  if (isDead(found)) throw new IllegalActionError(`${found.name} is dead`)
  return found
}

/** The error for an `id` that no member has, which lists each member and id. */
export function notAMember(state: State, id: unknown): IllegalActionError {
  const members = state.party.members.map((m) => `${m.id} (${m.name})`).join(', ')
  const named = state.party.members.some((m) => m.name === id) ? `'${pyStr(id)}' is a name, not an id` : `no party member has the id '${pyStr(id)}'`
  return new IllegalActionError(members ? `${named}; name a member by id: ${members}` : `${named}; the party has no members`)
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
