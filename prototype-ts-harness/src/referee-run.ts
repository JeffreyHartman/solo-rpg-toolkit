/**
 * `node src/referee-run.ts CAMPAIGN "player text"`: one live Referee turn on the owner's Claude login, for the
 * `memoryFiles` check of issue #136. It prints the result as JSON and exits 1 on a harness error.
 */
import { resolve } from 'node:path'
import { openCampaign } from './engine.ts'
import { HarnessError } from './errors.ts'
import { runTurn } from './referee.ts'

const [campaign, input] = process.argv.slice(2)
try {
  if (!campaign || !input) throw new HarnessError('usage: node src/referee-run.ts CAMPAIGN "player text"')
  const engine = openCampaign(resolve(campaign))
  // The Python Referee starts each turn with a fuller <state> block (`referee/base.py`); the slice sends the actions.
  const state = `<state>${JSON.stringify({ actions: engine.availableActions() })}</state>`
  const result = await runTurn(engine, `${state}\n\n${input}`)
  console.log(JSON.stringify(result, null, 2))
} catch (error) {
  if (!(error instanceof HarnessError)) throw error
  console.error(`referee: ${error.message}`)
  process.exit(1)
}
