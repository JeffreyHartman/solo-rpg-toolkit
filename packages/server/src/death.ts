/**
 * Character death (#39), which the engine owns once a ruleset says that a member died.
 *
 * A ruleset sends `member_died` `{member}`, with the member id, when its rule for 0 HP kills a party member. The
 * engine then adds the `dead` condition to the member, and each light source that it bore passes to the first living
 * member. When none is living, the engine adds `party_fallen` and a wake, so that the Referee answers. Play does not
 * stop: the Referee can still narrate and edit, and the player can make a new character, end the session, or play on.
 *
 * When a creation procedure sends `character_created`, each dead member leaves the party, and with the player's
 * `leave_behind` command one does. It becomes a `body` token in the area where it died, which the member's `died_in`
 * `{map, area}` records. The token's `ref` is the member id, and its `member` holds the member as it died. The items that
 * the member carried stay in `state.items`, with the member id as their carrier, until a living member
 * takes them (`take_gear` of `commands/bodies.ts`).
 */
import { IllegalActionError } from './errors.ts'
import { passLight } from './light.ts'
import { activeMapId, addToken, hasMap, partyArea } from './mapstate.ts'
import { member as partyMember } from './party.ts'
import { pyCopy, type PyValue } from './python.ts'
import { wake, type Event, type Member, type State } from './state.ts'

export const MEMBER_DIED = 'member_died'
export const PARTY_FALLEN = 'party_fallen'
export const CHARACTER_CREATED = 'character_created'
export const MEMBER_LEFT = 'member_left'
/** The condition that marks a dead member. */
export const DEAD = 'dead'
/** The engine commands that the party takes as a whole, which a fallen party cannot take. */
export const PARTY_COMMANDS: readonly unknown[] = ['move', 'drop', 'door', 'light', 'leave_behind']
const NO_LIVING = 'no living character is in the party: make a new character, end the session, or play on with the Referee'

export function isDead(member: Member): boolean {
  return (member.conditions ?? []).includes(DEAD)
}

/** The party members who are not dead. */
export function living(state: State): Member[] {
  return state.party.members.filter((m) => !isDead(m))
}

/** True when the party has members and every one of them is dead. An empty party has not fallen. */
export function fallen(state: State): boolean {
  return state.party.members.length > 0 && living(state).length === 0
}

/** Mark the member of a `member_died` event dead, and pass its light on, or add `party_fallen` with a wake when nobody living is left. */
export function applyDeath(state: State, event: Event): Event[] {
  const member = state.party.members.find((m) => m.id === event.member)
  if (member === undefined || isDead(member)) return []
  member.conditions = [...(member.conditions ?? []), DEAD]
  if (hasMap(state)) member.died_in = { map: activeMapId(state), area: partyArea(state) }
  const heir = living(state)[0]
  if (heir !== undefined) return passLight(state, member, heir)
  return [
    { type: PARTY_FALLEN, text: 'No living character is left in the party.' },
    wake(`${member.name} is dead and no living character is left in the party`),
  ]
}

/** Refuse a command that the party takes as a whole when the party has fallen. */
export function checkPartyActs(state: State): void {
  if (fallen(state)) throw new IllegalActionError(NO_LIVING)
}

/**
 * Refuse a procedure that would act for the dead: any procedure but `creation` when the party has fallen, and a
 * procedure whose `member` input is the id of a dead member.
 */
export function checkProcedure(state: State, procedure: string, inputs: Record<string, unknown>, creation: string | null): void {
  const refusal = procedureRefusal(state, procedure, inputs, creation)
  if (refusal !== null) throw new IllegalActionError(refusal)
}

/** Why `checkProcedure` refuses the procedure, or null when it runs. */
export function procedureRefusal(state: State, procedure: string, inputs: Record<string, unknown>, creation: string | null): string | null {
  if (procedure === creation) return null
  if (fallen(state)) return NO_LIVING
  const named = state.party.members.find((m) => m.id === inputs.member)
  return named !== undefined && isDead(named) ? `${named.name} is dead` : null
}

/** Answer `character_created`: each dead member leaves the party, and the new character takes up their light. */
export function replaceDead(state: State, event: Event): Event[] {
  const created = partyMember(state, event.member)
  return state.party.members.filter(isDead).map((dead) => leaveBehind(state, dead, created))
}

/**
 * Take the dead `member` out of the party, pass its light to `heir`, put its body as a `body` token where it died, and
 * return its `member_left` event. A member that died with no map, or on a map or area that is gone, leaves its body in
 * the party's area.
 */
export function leaveBehind(state: State, member: Member, heir: Member): Event {
  passLight(state, member, heir)
  state.party.members = state.party.members.filter((m) => m !== member)
  const place = deathPlace(state, member)
  if (place === null) return { type: MEMBER_LEFT, member: member.id, token: null, text: `${member.name} is left behind.` }
  const [mapId, area] = place
  const body = addToken(state, mapId, { kind: 'body', ref: member.id, area, label: `${member.name}'s body` })
  body.member = pyCopy(member as unknown as PyValue)
  const where = state.maps[mapId]!.areas[area]!.name
  return { type: MEMBER_LEFT, member: member.id, token: { ...body }, text: `${member.name}'s body and gear stay in ${where}.` }
}

function deathPlace(state: State, member: Member): [string, string] | null {
  const died = member.died_in as { map: string; area: string } | undefined
  if (died !== undefined && Object.hasOwn(state.maps, died.map) && Object.hasOwn(state.maps[died.map]!.areas, died.area)) {
    return [died.map, died.area]
  }
  return hasMap(state) ? [activeMapId(state)!, partyArea(state)] : null
}

/** The engine's answers to the death events, which `Engine` runs with its other engine triggers. */
export const deathTriggers: Readonly<Record<string, (state: State, event: Event) => Event[]>> = {
  [MEMBER_DIED]: applyDeath,
  [CHARACTER_CREATED]: replaceDead,
}
