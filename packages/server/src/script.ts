/** The fixed dice and Referee turns of a `--script` JSON file. */
import { readFileSync } from 'node:fs'
import { HarnessError } from './errors.ts'
import { isJsonInteger, loads } from './python.ts'
import { ScriptedDice } from './rng.ts'

export interface Script {
  dice?: number[] | null
  referee?: unknown[]
}

export function loadScript(path: string): Script {
  let source: string
  try {
    source = readFileSync(path, 'utf8')
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new HarnessError(`cannot read script file ${path}: ${detail}`, { cause: error })
  }
  const integerDice = new Map<number, boolean>()
  let payload
  try {
    payload = loads(source, (numberPath, numberSource) => {
      if (numberPath.length === 2 && numberPath[0] === 'dice' && typeof numberPath[1] === 'number') {
        integerDice.set(numberPath[1], isJsonInteger(numberSource))
      }
    })
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new HarnessError(`script file ${path} is not valid JSON: ${error.message}`, { cause: error })
    }
    throw error
  }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new HarnessError(`script file ${path} must be a JSON object`)
  }
  const script = payload as Script
  const dice: unknown = script.dice
  if (dice !== undefined && dice !== null && (!Array.isArray(dice) || !dice.every((value, index) => isInteger(value) && integerDice.get(index)))) {
    throw new HarnessError(`script file ${path}: 'dice' must be a list of integers`)
  }
  const referee: unknown = script.referee === undefined ? [] : script.referee
  if (!Array.isArray(referee)) throw new HarnessError(`script file ${path}: 'referee' must be a list of turns`)
  return script
}

function isInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value)
}

/** The one scripted source shared by every campaign this server opens, or undefined when the script has no dice. */
export function diceFromScript(script: Script): ScriptedDice | undefined {
  return script.dice === undefined || script.dice === null ? undefined : new ScriptedDice(script.dice)
}
