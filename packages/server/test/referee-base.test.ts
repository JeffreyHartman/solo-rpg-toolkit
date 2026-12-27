/**
 * Tests for the prompt texts of `referee/base.ts`: the JSON of the state as Python's `json.dumps(snapshot)`
 * prints it, its indented copy for the context drawer, and `chars` counted as Python's `len`. The values come from the
 * Python harness (`test/data/referee-values.json`).
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { EngineState } from '@solo-rpg/shared/protocol'
import { loads } from '../src/python.ts'
import { contextPart, playerParts, promptParts, turnPrompt } from '../src/referee/base.ts'
import { ENGINE_TOOLS } from '../src/referee/tools.ts'
import type { State } from '../src/state.ts'

const VALUES = JSON.parse(readFileSync(new URL('./data/referee-values.json', import.meta.url), 'utf8')) as {
  snapshot: [string, string]
  tools: [string, string][]
}

test('the turn prompt prints the state on one line, and the drawer shows it indented with the size of that line', () => {
  const [line, indented] = VALUES.snapshot
  const snapshot = loads(line) as unknown as State

  assert.equal(turnPrompt('Go.', snapshot), `<state>\n${line}\n</state>\n\nGo.`)
  const [shown] = playerParts(promptParts('Go.', snapshot, null), 'Go.', null, (state) => state as unknown as EngineState)
  assert.deepEqual(shown, { label: 'State snapshot', chars: line.length, text: indented })
})

test('a context part counts its characters as python len does', () => {
  assert.equal(contextPart('x', 'a\u{1F600}b').chars, 3)
})

test('the engine tools are the Python tools with their order and descriptions', () => {
  assert.deepEqual(ENGINE_TOOLS.map((tool) => [tool.name, tool.description]), VALUES.tools)
})
