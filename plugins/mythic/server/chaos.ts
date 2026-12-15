/**
 * The Mythic plugin data in `state.mythic`, and the `mythic.set_chaos` command, with which the player edits the chaos
 * factor by hand.
 */
import { IllegalActionError } from '../../../packages/server/src/errors.ts'
import { isWholeNumber, pyRepr } from '../../../packages/server/src/python.ts'
import type { CommandHandler } from '../../../packages/server/src/registry.ts'
import type { State } from '../../../packages/server/src/state.ts'
import { startLists, type ListData } from './lists.ts'
import { startScenes, type SceneData } from './scenes.ts'

export const MYTHIC = 'mythic'
export const SET_CHAOS = 'mythic.set_chaos'
/** The card `procedure` of a chaos factor edit. */
export const CHAOS_CARD = 'mythic.chaos_factor'
export const CHAOS_OUTCOMES = [{ id: 'set', label: 'Chaos factor set', tone: 'mixed' }]

export const MIN_CHAOS = 1
export const MAX_CHAOS = 9
export const START_CHAOS = 5

/** The plugin data of Mythic, `state.mythic`. The lists are in `lists.ts`, and the scene count in `scenes.ts`. */
export interface MythicData extends ListData, SceneData {
  /** The chaos factor, 1 to 9. */
  chaos_factor: number
}

export function startData(): MythicData {
  return { chaos_factor: START_CHAOS, ...startLists(), ...startScenes() }
}

export function mythicData(state: State): MythicData {
  return state[MYTHIC] as MythicData
}

/** `{type: "mythic.set_chaos", value}`: set the chaos factor to a whole number from 1 to 9. */
export const setChaos: CommandHandler = (state, command) => {
  const value = command.value
  if (!isWholeNumber(value) || value < MIN_CHAOS || value > MAX_CHAOS) {
    throw new IllegalActionError(`the chaos factor must be a whole number from ${MIN_CHAOS} to ${MAX_CHAOS}, got ${pyRepr(value)}`)
  }
  const data = mythicData(state)
  const old = data.chaos_factor
  data.chaos_factor = value
  return [{
    type: 'mechanics', procedure: CHAOS_CARD, outcome: 'set', dice: '', rolls: [], total: null, old, new: value,
    text: `Chaos factor ${old} → ${value}.`,
  }]
}
