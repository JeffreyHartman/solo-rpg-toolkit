/**
 * Tests for the rules of `eslint.config.js` that keep the key order of a `PyDict`. Each case is source text that ESLint
 * reads as the text of a file in `src/` or in the server part of a plugin, where every rule applies. The test writes
 * no file.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ESLint } from 'eslint'

const REPO = fileURLToPath(new URL('../../..', import.meta.url))
// The project service of typescript-eslint types only the files of the project, so the text takes the path of a real file.
const CASE_FILE = join(REPO, 'packages', 'server', 'src', 'main.ts')

const HEADER = `import { areas, maps } from './mapstate.ts'
import { loads, pyDict, type PyDict } from './python.ts'
import type { State } from './state.ts'
export declare const state: State
export const accessors = [areas, maps]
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
  'an object rest of a dict': "const { ['10']: _gone, ...rest } = dict\nexport const a = rest",
  'an object rest assigned from a dict': 'let rest: object\n;({ ...rest } = dict)\nexport const a = rest',
  'a spread of the maps of a state': 'export const a = { ...maps(state) }',
  'a spread of the areas of a state': "export const a = { ...areas(state), x: state }",
}

const ALLOWED: Record<string, string> = {
  'a spread of an event': "export const a = { ...{ type: 'moved' }, text }",
  'Object.assign into a dict': 'export const a = Object.assign(dict, { x: 1 })',
}

/** The errors of ESLint on `source`, read in place of the text of `file`. */
async function errors(source: string, file = CASE_FILE, header = HEADER): Promise<string[]> {
  const [result] = await new ESLint({ cwd: REPO }).lintText(header + source + '\n', { filePath: file })
  return result!.messages.filter((m) => m.severity === 2).map((m) => `${m.ruleId}: ${m.message}`)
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

test('eslint refuses the forms that make a plain object in python.ts, except JSON.parse', async () => {
  const python = join(REPO, 'packages', 'server', 'src', 'python.ts')
  const header = "export const text = '{}'\n"
  const order = async (source: string) =>
    (await errors(source, python, header)).filter((e) => ORDER_RULES.has(e.split(':')[0]!)).length

  assert.equal(await order('export const a = Object.fromEntries([])'), 1)
  assert.equal(await order('export const a: unknown = JSON.parse(text)'), 0)
})

test('eslint refuses process.cwd outside the entry points, also in python.ts, where only pyResolve disables the rule', async () => {
  const restricted = async (source: string, file = CASE_FILE, header = HEADER) =>
    (await errors(source, file, header)).filter((e) => /^no-restricted-(properties|imports|syntax):/.test(e)).length
  const python = join(REPO, 'packages', 'server', 'src', 'python.ts')
  const cli = join(REPO, 'packages', 'server', 'src', 'cli.ts')

  assert.equal(await restricted('export const a = process.cwd()'), 1)
  assert.equal(await restricted("export const a = process['cwd']()"), 1)
  assert.equal(await restricted("import { cwd } from 'node:process'\nexport const a = cwd()", CASE_FILE, ''), 1)
  assert.equal(await restricted('export const a = process.cwd()', python, ''), 1)
  assert.equal(await restricted('export const a = process.cwd()', cli, ''), 0)
})

const PLUGIN_FILE = join(REPO, 'plugins', 'ose', 'server', 'index.ts')
// Rules that need no types, so the case does not depend on which project the service opened the plugin file in.
const PLUGIN_HEADER = `export declare const dict: Record<string, number>
export const text = '{}'
`

test('eslint refuses the same copies in the server part of a plugin', async () => {
  for (const name of ['Object.fromEntries', 'JSON.parse', 'structuredClone']) {
    const found = (await errors(BYPASSES[name]!, PLUGIN_FILE, PLUGIN_HEADER)).filter((e) => ORDER_RULES.has(e.split(':')[0]!))
    assert.ok(found.length >= 1, `${name}: no error`)
  }
})
