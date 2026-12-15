/**
 * The time commands (ADR 0013), each `{type, amount, unit}` with an amount of a ruleset time unit by its key:
 *
 * - `pass_time`: the Referee passes time for story time that no procedure counted. One `time_passed` event.
 * - `set_time`: the player or the Referee puts the time at `amount` units since the campaign started, to fix a
 *   mistake. One `time_set` event.
 */
import type { CommandFamily, CommandRun } from './command.ts'
import { IllegalActionError } from '../errors.ts'
import { isWholeNumber, pyRepr } from '../python.ts'
import { passTime, setTime, toSeconds } from '../time.ts'

function seconds(run: CommandRun): number {
  const { amount, unit } = run.command
  if (!isWholeNumber(amount)) throw new IllegalActionError(`the amount of time is a whole number, got ${pyRepr(amount ?? null)}`)
  return toSeconds(run.registry.timeUnits, amount, typeof unit === 'string' ? unit : pyRepr(unit ?? null))
}

export const timeCommands: CommandFamily = {
  pass_time: (run) => [passTime(run.state, seconds(run), run.registry.timeUnits)],
  set_time: (run) => [setTime(run.state, seconds(run), run.registry.timeUnits)],
}
