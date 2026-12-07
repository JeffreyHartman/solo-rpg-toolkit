/**
 * Tests for the prompt texts of `referee/base.ts`: the JSON of the state as Python's `json.dumps(snapshot, indent=2)`
 * prints it, and `chars` counted as Python's `len`. The values come from the Python harness (`test/data/referee-values.json`).
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { loads } from '../src/python.ts'
import { contextPart, promptParts, turnPrompt } from '../src/referee/base.ts'
import { ENGINE_TOOLS } from '../src/referee/tools.ts'
import type { State } from '../src/state.ts'

const VALUES = JSON.parse(readFileSync(new URL('./data/referee-values.json', import.meta.url), 'utf8')) as {
  snapshot: [string, string]
  tools: [string, string][]
}

test('the turn prompt prints the state as python json.dumps with indent 2 and ascii escapes', () => {
  const [compact, indented] = VALUES.snapshot
  const snapshot = loads(compact) as unknown as State

  assert.equal(turnPrompt('Go.', snapshot), `<state>\n${indented}\n</state>\n\nGo.`)
  assert.equal(promptParts('Go.', snapshot, null)[0]!.text, indented)
})

test('a context part counts its characters as python len does', () => {
  assert.equal(contextPart('x', 'a\u{1F600}b').chars, 3)
})

test('the ported engine tools have the order and descriptions of the Python tools', () => {
  const ported = new Set(ENGINE_TOOLS.map((tool) => tool.name))
  const python = VALUES.tools.filter(([name]) => ported.has(name))
  assert.deepEqual(ENGINE_TOOLS.map((tool) => [tool.name, tool.description]), python)
})
