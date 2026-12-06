/**
 * Tests for the rules of `eslint.config.js` that keep the key order of a `PyDict`. Each case is a line of source in
 * `src/`, where the rules apply, and the test counts the errors that ESLint gives on it.
 */
import assert from 'node:assert/strict'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'

const REPO = fileURLToPath(new URL('../../..', import.meta.url))
const CASE_FILE = join(REPO, 'packages', 'server', 'src', 'lint-case.ts')

const HEADER = `import { loads, pyDict, type PyDict } from './python.ts'
export const dict: PyDict<number> = pyDict([['10', 1], ['9', 2]])
export const text = '{}'
export const parsed = loads(text)
`

const ORDER_RULES = new Set(['no-restricted-properties', 'no-restricted-globals', 'pydict/keep-order'])

const BYPASSES: Record<string, string> = {
  'a spread of a dict': 'export const a = { ...dict }',
  'a spread of a dict that may be undefined': 'export const a = { ...(dict as PyDict<number> | undefined) }',
  'Object.assign into a new object': 'export const a = Object.assign({}, dict)',
  'Object.fromEntries': 'export const a = Object.fromEntries(Object.entries(dict))',
  'JSON.parse': 'export const a: unknown = JSON.parse(text)',
  'JSON.parse of JSON.stringify': 'export const a: unknown = JSON.parse(JSON.stringify(dict))',
  structuredClone: 'export const a = structuredClone(dict)',
  'globalThis.structuredClone': 'export const a = globalThis.structuredClone(dict)',
  'an alias of structuredClone': 'const copy = structuredClone\nexport const a = copy(dict)',
}

const ALLOWED: Record<string, string> = {
  'a spread of an event': "export const a = { ...{ type: 'moved' }, text }",
  'Object.assign into a dict': 'export const a = Object.assign(dict, { x: 1 })',
}

async function errors(source: string): Promise<string[]> {
  writeFileSync(CASE_FILE, HEADER + source + '\n')
  try {
    const [result] = await new ESLint({ cwd: REPO }).lintFiles([CASE_FILE])
    return result!.messages.filter((m) => m.severity === 2).map((m) => `${m.ruleId}: ${m.message}`)
  } finally {
    rmSync(CASE_FILE, { force: true })
  }
}

test('eslint refuses each way that loses the key order of a PyDict', async () => {
  for (const [name, source] of Object.entries(BYPASSES)) {
    const found = (await errors(source)).filter((e) => ORDER_RULES.has(e.split(':')[0]!))
    assert.ok(found.length >= 1, `${name}: no error`)
  }
})

test('eslint allows loads, a spread of a plain object, and Object.assign into a dict', async () => {
  for (const [name, source] of Object.entries(ALLOWED)) assert.deepEqual(await errors(source), [], name)
})
