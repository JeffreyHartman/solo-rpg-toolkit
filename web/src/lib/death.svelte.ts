import type { Member } from '@solo-rpg/shared/protocol'

/** The condition that the engine gives a dead member (`DEAD` of `party.ts`). */
export const DEAD = 'dead'

/** Which step the player took after the party fell: none yet, play on with the Referee, or make a new character. */
export const nextSteps = $state({ choice: null as null | 'play_on' | 'create' })

export function conditionsOf(member: Member): string[] {
  return Array.isArray(member.conditions) ? (member.conditions as string[]) : []
}

export function isDead(member: Member): boolean {
  return conditionsOf(member).includes(DEAD)
}

/** The members who are not dead, as `living` of the engine gives them. */
export function living(members: Member[]): Member[] {
  return members.filter((m) => !isDead(m))
}

/** True when the party has members and every one of them is dead, as `fallen` of the engine says. */
export function fallen(members: Member[]): boolean {
  return members.length > 0 && living(members).length === 0
}
