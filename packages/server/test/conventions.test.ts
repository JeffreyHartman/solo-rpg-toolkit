/**
 * Ports of the convention tests in `tests/test_conventions.py` that lint cannot hold: no comment holds an em dash,
 * and the web app source names no game. Each test reads the real source tree. The other convention tests are lint
 * rules in `eslint.config.js`.
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const REPO = fileURLToPath(new URL('../../..', import.meta.url))
const SKIPPED_FOLDERS = new Set(['node_modules', 'dist', 'e2e-output'])
const WEB_SUFFIXES = ['.ts', '.svelte', '.css', '.html', '.js']

/** The files under `folder` of the repo whose name ends in one of `suffixes`, sorted. */
function files(folder: string, suffixes: string[]): string[] {
  return readdirSync(join(REPO, folder), { recursive: true, withFileTypes: true })
    .map((e) => join(e.parentPath, e.name))
    .filter((path) => suffixes.some((s) => path.endsWith(s)))
    .filter((path) => !relative(REPO, path).split('/').some((part) => SKIPPED_FOLDERS.has(part)))
    .sort()
}

const COMMENT = /(?<!:)\/\/[^\n]*|\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g
const EM_DASH = '—'

test('no comment holds an em dash', () => {
  const sources = [
    ...files('packages', ['.ts', '.js']),
    ...files('web/src', WEB_SUFFIXES),
    ...files('web/e2e', ['.ts']),
  ]
  const bad = sources.flatMap((path) => {
    const source = readFileSync(path, 'utf8')
    return [...source.matchAll(COMMENT)]
      .filter((m) => m[0].includes(EM_DASH))
      .map((m) => `${relative(REPO, path)}:${source.slice(0, m.index + m[0].indexOf(EM_DASH)).split('\n').length}`)
  })
  assert.deepEqual(bad, [], 'A code comment holds an em dash. Write the comment with a period, a comma or a colon in its place.')
})

const GAME_NAMES = new Set(['ose', 'flextale', 'ironsworn', 'mythic'])
const WORD_PART = /[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+/g

test('the web app source names no game', () => {
  const sources = [...files('web/src', WEB_SUFFIXES), ...files('packages/shared/src', ['.ts'])]
  const bad = sources.flatMap((path) =>
    readFileSync(path, 'utf8').split('\n').flatMap((line, i) =>
      (line.match(WORD_PART) ?? []).some((part) => GAME_NAMES.has(part.toLowerCase())) ? [`${relative(REPO, path)}:${i + 1}`] : []),
  )
  assert.deepEqual(bad, [], 'The web app source names a game. ADR 0009 says that it draws every game from plugin data.')
})
