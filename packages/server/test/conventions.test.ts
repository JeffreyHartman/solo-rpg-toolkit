/**
 * Convention tests: each test reads the real tree, or lints source text with the real `eslint.config.js`, and fails
 * when a file breaks one repository rule. Ported from `tests/test_conventions.py`, with the same test names.
 *
 * A file that needs an exception goes in the allowed record of its test, with the reason as its value. A test also
 * fails on an entry that its file no longer needs.
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ESLint } from 'eslint'

const REPO = fileURLToPath(new URL('../../..', import.meta.url))
const SKIPPED_FOLDERS = new Set(['node_modules', 'dist', 'e2e-output', '.worktrees', '.git'])
const WEB_SUFFIXES = ['.ts', '.svelte', '.css', '.html', '.js']

/** The files under `folder` of the repo whose name ends in one of `suffixes`, as repo paths, sorted. */
function files(folder: string, suffixes: string[]): string[] {
  return readdirSync(join(REPO, folder), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(REPO, join(e.parentPath, e.name)))
    .filter((path) => suffixes.some((s) => path.endsWith(s)))
    .filter((path) => !path.split('/').some((part) => SKIPPED_FOLDERS.has(part)))
    .sort()
}

function read(path: string): string {
  return readFileSync(join(REPO, path), 'utf8')
}

/** `path:line` for each hit of `find(path)` outside `allowed`, and the entries of `allowed` with no hit. */
function offenders(paths: string[], find: (path: string) => (number | string)[], allowed: Record<string, string>) {
  const found: string[] = []
  const unused = new Set(Object.keys(allowed))
  for (const path of paths) {
    const hits = find(path).map((hit) => `${path}:${hit}`)
    if (Object.hasOwn(allowed, path)) {
      if (hits.length > 0) unused.delete(path)
      continue
    }
    found.push(...hits)
  }
  return { found, unused: [...unused].sort() }
}

function report(rule: string, found: string[], instead: string, allowedIn: string, unused: string[]): string {
  const parts: string[] = []
  if (found.length > 0) {
    parts.push(`${rule}\n  ${found.join('\n  ')}\nInstead: ${instead}\nIf the exception is real, add the file to `
      + `${allowedIn} with the reason as its value.`)
  }
  if (unused.length > 0) {
    parts.push(`An allowed list holds an entry that no longer breaks the rule.\n  ${unused.join('\n  ')}\n`
      + `Instead: delete the entry from ${allowedIn}.`)
  }
  return parts.join('\n')
}

function assertNone(rule: string, result: { found: string[]; unused: string[] }, instead: string, allowedIn: string) {
  assert.ok(result.found.length === 0 && result.unused.length === 0, report(rule, result.found, instead, allowedIn, result.unused))
}

// The shared package holds the message types that the web app and the server both load, so it has no dependency.
const THIRD_PARTY_IMPORT_ALLOWED: Record<string, string> = {}

const IMPORT = /^\s*(?:import|export)\b[^'"]*?\bfrom\s*['"]([^'"]+)['"]|^\s*import\s*['"]([^'"]+)['"]/gm

function thirdPartyImports(path: string): number[] {
  const source = read(path)
  return [...source.matchAll(IMPORT)]
    .filter((m) => !/^(\.|node:)/.test(m[1] ?? m[2]!))
    .map((m) => source.slice(0, m.index).split('\n').length)
}

test('only the harness imports third party packages', () => {
  assertNone(
    'A file of packages/shared imports a third-party package; the package has no dependencies.',
    offenders(files('packages/shared/src', ['.ts']), thirdPartyImports, THIRD_PARTY_IMPORT_ALLOWED),
    'write the code with no package, or move it into packages/server, which holds the dependency.',
    'THIRD_PARTY_IMPORT_ALLOWED',
  )
})

// PROTOTYPE (#131): the client half of a plugin is the one place in the web app that names its game (#148).
const GAME_NAME_ALLOWED: Record<string, string> = {
  'web/src/plugins/mythic/client.ts': 'the client half of the Mythic module adds its own dock panel',
  'web/src/plugins/mythic/MythicPanel.svelte': 'the panel that the Mythic module draws with its own code',
}
const GAME_NAMES = new Set(['ose', 'flextale', 'ironsworn', 'mythic'])
const WORD_PART = /[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+/g

function gameNames(path: string): number[] {
  return read(path).split('\n').flatMap((line, i) =>
    (line.match(WORD_PART) ?? []).some((part) => GAME_NAMES.has(part.toLowerCase())) ? [i + 1] : [])
}

// Scope is the web app and the shared types. The e2e specs drive the demo rulesets by name, so they are not app code.
test('web app source names no game', () => {
  assertNone(
    'The web app source names a game (ose, flextale, ironsworn, mythic); ADR 0009 says it draws every game from plugin data.',
    offenders([...files('web/src', WEB_SUFFIXES), ...files('packages/shared/src', ['.ts'])], gameNames, GAME_NAME_ALLOWED),
    'read the name, label or field spec from the plugin data the server sends, or move the game-specific part into a '
      + 'plugin under packages/server/src/plugins.',
    'GAME_NAME_ALLOWED',
  )
})

const eslint = new ESLint({ cwd: REPO })

/** The rule ids of the errors of ESLint on `source`, read in place of the text of the repo file `path`. */
async function lintErrors(source: string, path: string): Promise<string[]> {
  const [result] = await eslint.lintText(source, { filePath: join(REPO, path) })
  return result!.messages.filter((m) => m.severity === 2).map((m) => m.ruleId ?? m.message)
}

/** The entry points of `eslint.config.js`, the files that may read paths and the environment and end the process. */
async function entryPoints(): Promise<string[]> {
  const config = (await import(pathToFileURL(join(REPO, 'eslint.config.js')).href)) as { ENTRY_POINTS: string[] }
  return config.ENTRY_POINTS
}

const HELPER = 'packages/server/src/main.ts'
const PATH_LOOKUPS = [
  "import { homedir } from 'node:os'\nexport const home = homedir()",
  "import os from 'node:os'\nexport const home = os.homedir()",
  'export const home = process.env.HOME',
  'export const here = import.meta.url',
  "export const home = process['env'].HOME",
  'export const { env } = process',
  'export const home = globalThis.process.env.HOME',
]
const EXITS = [
  'process.exit(1)',
  'process.abort()',
  "import { exit } from 'node:process'\nexit(1)",
  'process.exitCode = 1',
  'process.kill(process.pid)',
  "process['exit'](1)",
]
const LOOKUP_OR_EXIT = /homedir|process\.env|import\.meta|process\.exit/

test('path lookups stay in allowed files', async () => {
  for (const source of PATH_LOOKUPS) assert.notDeepEqual(await lintErrors(source, HELPER), [], `a helper may not: ${source}`)
  const unused: string[] = []
  for (const path of await entryPoints()) {
    for (const source of PATH_LOOKUPS) assert.deepEqual(await lintErrors(source, path), [], `${path} may: ${source}`)
    if (!existsSync(join(REPO, path)) || !LOOKUP_OR_EXIT.test(read(path))) unused.push(path)
  }
  assert.deepEqual(unused, [], report('', [], '', 'ENTRY_POINTS of eslint.config.js', unused))
})

test('only entry points end the process', async () => {
  for (const source of EXITS) assert.notDeepEqual(await lintErrors(source, HELPER), [], `a helper may not: ${source}`)
  for (const path of await entryPoints()) {
    for (const source of EXITS) assert.deepEqual(await lintErrors(source, path), [], `${path} may: ${source}`)
  }
})

const RANDOM_DICE = [
  "import { RandomDice } from '../src/rng.ts'\nexport const dice = new RandomDice(7n)",
  "import * as rng from '../src/rng.ts'\nexport const dice = new rng.RandomDice(7n)",
  "import { RandomDice as R } from '../src/rng.ts'\nexport const dice = new R(7n)",
]

test('only the rng tests build random dice', async () => {
  for (const source of RANDOM_DICE) {
    assert.ok((await lintErrors(source, 'packages/server/test/dice.test.ts')).some((id) => id.startsWith('no-restricted')), source)
    assert.deepEqual(await lintErrors(source, 'packages/server/test/rng.test.ts'), [], source)
  }
  assert.match(read('packages/server/test/rng.test.ts'), /new RandomDice\(/, 'rng.test.ts no longer builds a RandomDice: delete its override in eslint.config.js.')
})

const EM_DASH_COMMENT_ALLOWED: Record<string, string> = {}
const COMMENT = /(?<!:)\/\/[^\n]*|\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g
const EM_DASH = '\u2014'

function commentDashes(path: string): number[] {
  const source = read(path)
  return [...source.matchAll(COMMENT)]
    .filter((m) => m[0].includes(EM_DASH))
    .map((m) => source.slice(0, m.index + m[0].indexOf(EM_DASH)).split('\n').length)
}

test('no comment holds an em dash', () => {
  const sources = [
    ...files('packages', ['.ts', '.js']),
    ...files('web/src', WEB_SUFFIXES),
    ...files('web/e2e', ['.ts']),
    '.githooks/commit-msg',
    '.githooks/pre-commit',
    'eslint.config.js',
  ]
  assertNone(
    'A code comment holds an em dash.',
    offenders(sources, commentDashes, EM_DASH_COMMENT_ALLOWED),
    'write the comment with a period, a comma or a colon in its place.',
    'EM_DASH_COMMENT_ALLOWED',
  )
})

// Docs and doc folders that record a past state: such a doc can name a path that does not exist.
const DOC_PATH_ALLOWED: Record<string, string> = {
  'docs/bugs/ironsworn-skill-architecture.md': 'bug report on the Ironsworn skill, which moved to JeffreyHartman/solo-roll (#132); it proposes a script that was never written',
  'docs/superpowers/': 'plans and specs of the `solo-roll` CLI and the skills, which moved to JeffreyHartman/solo-roll (#132)',
}

// Paths that the docs name on purpose and that a clean clone does not hold (a repo-relative path or folder prefix).
const DOC_PATH_UNTRACKED_ALLOWED: Record<string, string> = {
  'reference/': "ignored by git: copyrighted books, extracted text and datasets kept on the author's disk",
  'pdfs/': 'ignored by git: source PDFs, never committed',
  'data/mythic2e.md': 'ignored by git: extracted book text, never committed',
  'web/dist': 'ignored by git: the build output that the server serves',
  'web/e2e-output/': 'ignored by git: Playwright screenshots and traces',
}

const IGNORED_TOP_LEVEL_FOLDERS = Object.keys(DOC_PATH_UNTRACKED_ALLOWED)
  .filter((prefix) => prefix.endsWith('/') && prefix.split('/').length === 2)
  .map((prefix) => prefix.slice(0, -1))

const PATH_PLACEHOLDER = /[<>*{}$]|YYYY|\.\.\./

function topLevelFolders(): string[] {
  const result = spawnSync('git', ['ls-files'], { cwd: REPO, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  const tracked = result.stdout.split('\n').filter((line) => line.includes('/')).map((line) => line.split('/')[0]!)
  return [...new Set([...tracked, ...IGNORED_TOP_LEVEL_FOLDERS])].sort()
}

function missingDocPaths(doc: string, folders: string[]): string[] {
  const escaped = folders.map((f) => f.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|')
  // `[\p{L}\p{N}_]` is the Unicode `\w` of the Python test.
  const named = new RegExp(`(?<![\\p{L}\\p{N}_./@-])(?:${escaped})/[^\\s\`'"()\\[\\],;:|]*`, 'gu')
  const missing: string[] = []
  for (const match of read(doc).matchAll(named)) {
    const path = match[0].replace(/\.+$/, '')
    if (PATH_PLACEHOLDER.test(path) || existsSync(join(REPO, path))) continue
    if (Object.keys(DOC_PATH_UNTRACKED_ALLOWED).some((prefix) => path.startsWith(prefix))) continue
    missing.push(path)
  }
  return missing
}

test('docs name only paths that exist', () => {
  const folders = topLevelFolders()
  const docs = ['CLAUDE.md', ...files('docs', ['.md'])]
  const bad: string[] = []
  const unused = new Set(Object.keys(DOC_PATH_ALLOWED))
  for (const doc of docs) {
    const missing = [...new Set(missingDocPaths(doc, folders))].sort()
    const entry = Object.keys(DOC_PATH_ALLOWED).find((prefix) => doc.startsWith(prefix))
    if (entry === undefined) bad.push(...missing.map((path) => `${doc}: ${path}`))
    else if (missing.length > 0) unused.delete(entry)
  }
  assert.ok(bad.length === 0 && unused.size === 0, report(
    'A doc names a path of this repository that does not exist.',
    bad,
    'correct the path, or delete the sentence.',
    'DOC_PATH_ALLOWED (a doc or a doc folder that records a past state) or DOC_PATH_UNTRACKED_ALLOWED (a path that a clean clone lacks)',
    [...unused].sort(),
  ))
})
