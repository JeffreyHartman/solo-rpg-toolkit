/**
 * The shape of an engine command family. Each family module under `commands/` exports one `CommandFamily`, and
 * `engine.ts` joins them in `ENGINE_COMMANDS`, so a new family is one new module and one line there.
 */
import type { FieldSpec } from '../fields.ts'
import type { CommandContext, Registry } from '../registry.ts'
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
  /** The party sheet: the engine's gear and coins, then the ruleset's party fields. */
  partyFields: readonly FieldSpec[]
}

/** A command handler returns the events of the command in order. When it throws, the engine drops the working copy. */
export type CommandHandler = (run: CommandRun) => Event[]

/** The handlers of one command family, by command type. */
export type CommandFamily = Record<string, CommandHandler>
