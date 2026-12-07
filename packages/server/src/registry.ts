/**
 * The parts of the plugin registry (`registry.py`) that proposals and judgment calls read: the procedures, the judgment
 * call categories and the target sources. The method signatures follow the registry of #152.
 *
 * TODO(#152): replace this stand-in with the full registry.
 */
import type { DiceSource } from './rng.ts'
import type { CampaignSettings } from './settings.ts'
import { ACTORS, type Actor, type Event, type State } from './state.ts'

/** Confirm level of a procedure that runs without asking the player. */
export const AUTO = 'auto'
/** Confirm level of a procedure that the Referee must propose for the player to answer. */
export const CONFIRM = 'confirm'
export const CONFIRM_LEVELS = [AUTO, CONFIRM] as const

/** One input of a procedure: `{type?, label?, choices?, default?}`. A `type` of "integer" makes the value a whole number. */
export interface InputSpec {
  type?: string
  label?: string
  choices?: unknown[]
  default?: unknown
}

/** A target number and where it comes from. `editable` is true when the target is a proposal input. */
export interface Target {
  value: number
  source: string
  editable?: boolean
}

/** What a command handler reads besides the state: the campaign's dice and settings. */
export interface CommandContext {
  dice: DiceSource
  settings: CampaignSettings
}

export type CommandHandler = (state: State, command: Record<string, unknown>, ctx: CommandContext) => Event[]

/** Gives a procedure its target number from plugin data, or null when this source has none. */
export type TargetSource = (state: State, inputs: Record<string, unknown>, ctx: CommandContext) => { value: number; source: string } | null

export interface Procedure {
  name: string
  handler: CommandHandler
  confirm: string
  label: string
  inputs: Record<string, InputSpec>
  target: boolean
  judgmentCategories: readonly string[]
  starters: readonly Actor[]
}

export interface ProcedureOptions {
  label?: string
  inputs?: Record<string, InputSpec>
  target?: boolean
  judgmentCategories?: readonly string[]
  starters?: readonly Actor[]
}

export class Registry {
  procedures: Record<string, Procedure> = {}
  judgmentCategories: Record<string, string> = {}
  targetSources: Record<string, TargetSource[]> = {}

  addProcedure(
    name: string,
    handler: CommandHandler,
    confirm: string = AUTO,
    { label = '', inputs = {}, target = false, judgmentCategories = [], starters = ACTORS }: ProcedureOptions = {},
  ): void {
    this.procedures[name] = { name, handler, confirm, label: label || name, inputs, target, judgmentCategories, starters }
  }

  addJudgmentCategory(name: string, label: string): void {
    this.judgmentCategories[name] = label
  }

  addTargetSource(procedure: string, source: TargetSource): void {
    if (Object.hasOwn(this.targetSources, procedure)) this.targetSources[procedure]!.push(source)
    else this.targetSources[procedure] = [source]
  }
}
