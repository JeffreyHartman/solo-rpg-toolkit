/**
 * The script file of `serve --script FILE`, ported from `_load_script` of `cli.py`: `{"dice": [int...], "referee":
 * [[step...], ...]}`. The browser tests give it to a server with `--referee scripted`.
 */
import { readFileSync } from 'node:fs'
import { HarnessError } from './errors.ts'
import { loads, pyGet, pyOSErrorText, type PyValue } from './python.ts'
import { turnsFromJson, type Step } from './referee/scripted.ts'

export type Script = Record<string, unknown>

/** Read and check the script file `path`. Throws `HarnessError` with the message of `cli.py` for a bad one. */
export function loadScript(path: string | undefined): Script {
  if (path === undefined || path === '') throw new HarnessError('--referee scripted needs --script FILE')
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    throw new HarnessError(`cannot read script file ${path}: ${pyOSErrorText(error, path)}`, { cause: error })
  }
  let script: PyValue
  try {
    script = loads(text)
  } catch (error) {
    throw new HarnessError(`script file ${path} is not valid JSON: ${(error as Error).message}`, { cause: error })
  }
  if (script === null || typeof script !== 'object' || Array.isArray(script)) {
    throw new HarnessError(`script file ${path} must be a JSON object`)
  }
  // TODO(#151): the dice of the script set the campaign's dice. Python's `type(d) is int` refuses a bool and a float.
  const dice = pyGet(script, 'dice', null)
  if (dice !== null && !(Array.isArray(dice) && dice.every((d) => typeof d === 'number' && Number.isInteger(d)))) {
    throw new HarnessError(`script file ${path}: 'dice' must be a list of integers`)
  }
  if (!Array.isArray(pyGet(script, 'referee', []))) throw new HarnessError(`script file ${path}: 'referee' must be a list of turns`)
  return script
}

/** The scripted Referee turns of `script`: each item is the steps of one turn. */
export function refereeTurns(script: Script): Step[][] {
  return turnsFromJson(pyGet(script, 'referee', []) as Record<string, unknown>[][])
}
