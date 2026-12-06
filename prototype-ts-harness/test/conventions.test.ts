/**
 * Ports of the convention tests in `tests/test_conventions.py` that lint cannot hold: no em dash in a comment, and no
 * game name in the web app source. Each test reads the real source tree.
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const HERE = fileURLToPath(new URL('..', import.meta.url))
const WEB_SRC = join(HERE, '..', 'web', 'src')

function files(root: string, suffixes: string[]): string[] {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && suffixes.some((s) => e.name.endsWith(s)) && !join(e.parentPath, e.name).includes('node_modules'))
    .map((e) => join(e.parentPath, e.name))
    .sort()
}

const COMMENT = /(?<!:)\/\/[^\n]*|\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g

test('no comment holds an em dash', () => {
  const sources = [...files(join(HERE, 'src'), ['.ts']), ...files(join(HERE, 'test'), ['.ts']), ...files(WEB_SRC, ['.ts', '.svelte', '.css', '.html', '.js'])]
  const bad = sources.flatMap((path) => {
    const source = readFileSync(path, 'utf8')
    return [...source.matchAll(COMMENT)]
      .filter((m) => m[0].includes('—'))
      .map((m) => `${relative(HERE, path)}:${source.slice(0, m.index + m[0].indexOf('—')).split('\n').length}`)
  })
  assert.deepEqual(bad, [], 'A code comment holds an em dash. Write it with a period, a comma or a colon.')
})

const GAME_NAMES = new Set(['ose', 'flextale', 'ironsworn', 'mythic'])
const WORD_PART = /[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+/g

test('the web app source names no game', () => {
  const bad = files(WEB_SRC, ['.ts', '.svelte', '.css', '.html', '.js']).flatMap((path) =>
    readFileSync(path, 'utf8').split('\n').flatMap((line, i) =>
      (line.match(WORD_PART) ?? []).some((part) => GAME_NAMES.has(part.toLowerCase())) ? [`${relative(HERE, path)}:${i + 1}`] : []),
  )
  assert.deepEqual(bad, [], 'The web app source names a game; ADR 0009 says it draws every game from plugin data.')
})
