/**
 * The player's `leave_behind` command: `{type: "leave_behind", member}` leaves the body of the dead member with the id
 * `member` where it died (`leaveBehind` of `death.ts`), and the others go on. A quiet direct action.
 */
import type { CommandFamily } from './command.ts'
import { isDead, leaveBehind, living } from '../death.ts'
import { IllegalActionError } from '../errors.ts'
import { member } from '../party.ts'
import type { Event, State } from '../state.ts'

function leaveBody(state: State, id: unknown): Event[] {
  const dead = member(state, id)
  if (!isDead(dead)) throw new IllegalActionError(`${dead.name} is not dead`)
  if (state.combat) throw new IllegalActionError(`${dead.name}'s body cannot be left behind during a fight`)
  return [leaveBehind(state, dead, living(state)[0]!)]
}

export const bodyCommands: CommandFamily = { leave_behind: (run) => leaveBody(run.state, run.command.member ?? null) }
