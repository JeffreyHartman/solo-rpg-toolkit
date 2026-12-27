/**
 * The time commands (ADR 0013), each `{type, amount, unit}` with an amount of a ruleset time unit by its key:
 *
 * - `pass_time`: the Referee passes time for story time that no procedure counted. One `time_passed` event.
 * - `set_time`: the player or the Referee puts the time at `amount` units since the campaign started, to fix a
 *   mistake. One `time_set` event.
 */
import type { CommandFamily } from './command.ts'
import { amountSeconds, passTime, setTime } from '../time.ts'

export const timeCommands: CommandFamily = {
  pass_time: ({ state, command, registry: { timeUnits } }) => [passTime(state, amountSeconds(timeUnits, command), timeUnits)],
  set_time: ({ state, command, registry: { timeUnits } }) => [setTime(state, amountSeconds(timeUnits, command), timeUnits)],
}
