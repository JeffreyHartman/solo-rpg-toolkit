/**
 * The shape of an engine command family, and the readers of the command fields that several families take.
 *
 * Each built-in command is in a family module under `commands/`, which exports one `CommandFamily`. `engine.ts` joins
 * them in `ENGINE_COMMANDS`, so a new family is one new module and one entry there. A plugin command is not in a
 * family: the plugin registers it with `addCommand`.
 */
import { IllegalActionError } from '../errors.ts'
import type { FieldSpec } from '../fields.ts'
import { pyOr, pyStr, pyStrip } from '../python.ts'
import type { CommandContext, Registry } from '../registry.ts'
import type { CampaignSettings } from '../settings.ts'
import type { Actor, Event, State } from '../state.ts'
import type { DoorRules } from './doors.ts'

/** One run of a command: the working copy of the state, which the handler changes in place, and who sent it. */
export interface CommandRun {
  state: State
  command: Record<string, unknown>
  actor: Actor
  registry: Registry
  /** The door procedures of the registry, bound to the command context. */
  doors: DoorRules
  /** The dice, the campaign settings and the map facts, as the plugin handlers get them. */
  context: CommandContext
  /** A character sheet: the ruleset's member fields, then the engine's coins and items. */
  memberFields: readonly FieldSpec[]
  /** The party sheet: the engine's coins, the ruleset's party fields, then the engine's items. */
  partyFields: readonly FieldSpec[]
  /** The campaign settings, for the confirm level of a procedure and the owner of a judgment call category. */
  settings: CampaignSettings
  /**
   * The events with the events of their engine and plugin triggers, which change the working copy. The engine runs
   * the triggers of each command's events, except for a command in `OWN_TRIGGERS` of `engine.ts`. A judgment call that
   * a trigger raises is raised by `raisedBy`, the actor of the command by default.
   */
  withTriggers: (events: Event[], raisedBy?: Actor) => Event[]
}

/** A command handler returns the events of the command in order. When it throws, the engine drops the working copy. */
export type CommandHandler = (run: CommandRun) => Event[]

/** The handlers of one command family, by command type. */
export type CommandFamily = Record<string, CommandHandler>

/** The trimmed text of the command field `key`, or an empty text. */
export function textOf(command: Record<string, unknown>, key: string): string {
  return pyStrip(pyStr(pyOr(command[key], '')))
}

/** The reason that `command` gives for `what`. Throws `IllegalActionError` for none. */
export function reasonOf(command: Record<string, unknown>, what: string): string {
  const reason = textOf(command, 'reason')
  if (!reason) throw new IllegalActionError(`${what} needs a reason`)
  return reason
}
