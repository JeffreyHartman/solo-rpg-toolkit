/**
 * Tests for the import graph of `src/engine.ts` and `src/plugins/index.ts`: they load without `ws` and the Agent SDK.
 * Ported from `engine_and_plugins_import_without_the_server_stack` of `tests/test_harness_packaging.py`. The other two
 * tests of that file checked `pyproject.toml`, which no longer exists.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const SRC = fileURLToPath(new URL('../src/', import.meta.url))
const SERVER_STACK = ['ws', '@anthropic-ai/claude-agent-sdk', '@modelcontextprotocol/sdk']

/** The module specifiers that `source` imports or re-exports, and the ones it imports with `import()`. */
function specifiersOf(source: string): string[] {
  const found = source.matchAll(/(?:^|\n)\s*(?:import|export)\b[^;'"`]*?\bfrom\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)
  return [...found].map((match) => (match[1] ?? match[2] ?? match[3])!)
}

/** Every file under `src/` that `entries` reach through relative imports, and every package that those files import. */
function reach(entries: string[]): { files: Set<string>; packages: Map<string, string> } {
  const files = new Set<string>()
  const packages = new Map<string, string>()
  const queue = [...entries]
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (files.has(file)) continue
    files.add(file)
    for (const specifier of specifiersOf(readFileSync(file, 'utf8'))) {
      if (specifier.startsWith('.')) queue.push(resolve(dirname(file), specifier))
      else if (!specifier.startsWith('node:')) packages.set(specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/'), file)
    }
  }
  return { files, packages }
}

test('specifiersOf reads imports, re-exports, side-effect imports and dynamic imports', () => {
  const source = [
    "import a from './a.ts'",
    "import type { B } from '@scope/b/sub'",
    "import {\n  c,\n  d,\n} from 'c'",
    "export * from './e.ts'",
    "export { f } from 'f'",
    "import 'g'",
    "const h = await import('h')",
    "const text = 'not an import from x'",
  ].join('\n')

  assert.deepEqual(specifiersOf(source), ['./a.ts', '@scope/b/sub', 'c', './e.ts', 'f', 'g', 'h'])
})

test('the engine and the plugins import without the server stack', () => {
  const { files, packages } = reach([resolve(SRC, 'engine.ts'), resolve(SRC, 'plugins/index.ts')])

  assert.ok(files.size > 20, `the walk reached only ${files.size} files`)
  for (const name of SERVER_STACK) assert.ok(!packages.has(name), `${name} is imported by ${packages.get(name)}`)
})
