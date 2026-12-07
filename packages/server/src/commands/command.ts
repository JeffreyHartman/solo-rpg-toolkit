/**
 * The shape of an engine command family. Each family module under `commands/` exports one `CommandFamily`, and
 * `engine.ts` joins them in `ENGINE_COMMANDS`, so a new family is one new module and one line there.
 */
import type { Registry } from '../registry.ts'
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
}

/** A command handler returns the events of the command in order. When it throws, the engine drops the working copy. */
export type CommandHandler = (run: CommandRun) => Event[]

/** The handlers of one command family, by command type. */
export type CommandFamily = Record<string, CommandHandler>
