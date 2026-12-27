/**
 * The door shape, and what the player sees of a door (ADR 0006). It imports no map helper, so that `mapstate.ts` can use it.
 *
 * A door is `{state: "open" | "closed" | "locked", lock_known?, secret?: "hidden" | "found", trap?: {state: "hidden" |
 * "found" | "spent", text, resets?}}` under the key `door` of a connection or a link, its carrier. A carrier with no
 * `door` is an open gap.
 */
import type { PlayerDoor } from '@solo-rpg/shared/protocol'
import type { Door } from './state.ts'

/** The state the player sees: a locked door looks closed until the party knows of the lock. Null for no door. */
export function shownState(door: Door | undefined): Door['state'] | null {
  if (door === undefined) return null
  if (door.state === 'locked' && !door.lock_known) return 'closed'
  return door.state
}

/** True for a secret door that the party has not found: the player does not see its connection. */
export function secretUnfound(door: Door | undefined): boolean {
  return door !== undefined && door.secret === 'hidden'
}

/** True when a route may pass the carrier of `door`: no door, or an open door that is not an unfound secret. */
export function openWay(door: Door | undefined): boolean {
  return door === undefined || (door.state === 'open' && !secretUnfound(door))
}

/** The door as the player view carries it: its shown state, and its trap only when the trap is found. */
export function playerDoor(door: Door): PlayerDoor {
  const state = shownState(door)!
  if (door.trap?.state === 'found') return { state, trap: { state: 'found', text: door.trap.text } }
  return { state }
}
