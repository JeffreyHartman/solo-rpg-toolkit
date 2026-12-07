/**
 * Tests for `PathGuard.check` on input that JavaScript reads otherwise than Python: notes with `\r\n` or `\r` line
 * ends, empty glob patterns and a `replace_all` that is an empty list or dict. Each expected decision is the one that
 * `referee/guard.py` gives.
 */
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { PathGuard } from '../src/referee/guard.ts'
import { oseEngine } from './fixtures.ts'

const ENGINE_BLOCK =
  'The engine writes the mechanical block between the engine markers. Leave it as it is, and change mechanical state through the engine tools.'

function guardWith(t: TestContext, notes: Record<string, string>): PathGuard {
  const { paths } = oseEngine(t)
  for (const [name, text] of Object.entries(notes)) {
    const path = join(paths.vault, name)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
  return new PathGuard(paths)
}

const CRLF_NOTE = 'intro\r\n%% engine:begin %%\r\nHP 5\r\n%% engine:end %%\r\nfree\r\ntext\r\n'

const LINE_END_CASES: [string, Record<string, unknown>, string | null][] = [
  ['Edit', { file_path: 'Characters/B.md', old_string: '%% engine:begin %%\nHP 5', new_string: '%% engine:begin %%\nHP 500' }, ENGINE_BLOCK],
  ['Edit', { file_path: 'Characters/B.md', old_string: 'HP 5\n%% engine:end %%', new_string: 'x' }, ENGINE_BLOCK],
  ['Write', { file_path: 'Characters/B.md', content: '%% engine:begin %%\nHP 5\n%% engine:end %%\nnew' }, null],
  ['Write', { file_path: 'Characters/B.md', content: '%% engine:begin %%\r\nHP 5\r\n%% engine:end %%\r\nnew' }, ENGINE_BLOCK],
  ['Edit', { file_path: 'Characters/R.md', old_string: 'a\nb', new_string: '%% engine:end %%' }, ENGINE_BLOCK],
]

LINE_END_CASES.forEach(([tool, toolInput, want], i) => {
  test(`the guard reads a note with \\r\\n or \\r line ends as Python read_text() does [${tool}-${i}]`, (t) => {
    const guard = guardWith(t, { 'Characters/B.md': CRLF_NOTE, 'Characters/R.md': 'a\rb\r' })

    assert.equal(guard.check(tool, toolInput), want)
  })
})

const EMPTY_PATTERN_CASES: [string, Record<string, unknown>][] = [
  ['Glob', { pattern: '' }],
  ['Grep', { pattern: 'x', glob: '' }],
  ['Glob', { pattern: '{,a}' }],
  ['Glob', { pattern: '', path: 'NPCs' }],
]

for (const [tool, toolInput] of EMPTY_PATTERN_CASES) {
  test(`an empty glob pattern searches the vault and is allowed [${tool}-${JSON.stringify(toolInput)}]`, (t) => {
    assert.equal(guardWith(t, {}).check(tool, toolInput), null)
  })
}

for (const replaceAll of [[], {}, 0, '']) {
  test(`a replace_all that Python reads as false replaces only the first match [${JSON.stringify(replaceAll)}]`, (t) => {
    const guard = guardWith(t, { 'Characters/F.md': 'X\nXbegin %%\n' })

    assert.equal(guard.check('Edit', { file_path: 'Characters/F.md', old_string: 'X', new_string: '%% engine:', replace_all: replaceAll }), null)
  })
}

test('a replace_all of true replaces every match', (t) => {
  const guard = guardWith(t, { 'Characters/F.md': 'X\nXbegin %%\n' })

  assert.equal(guard.check('Edit', { file_path: 'Characters/F.md', old_string: 'X', new_string: '%% engine:', replace_all: true }), ENGINE_BLOCK)
})

const NUL_CASES: [string, Record<string, unknown>][] = [
  ['Read', { file_path: 'a\0b.md' }],
  ['Write', { file_path: 'NPCs/a\0b.md', content: 'x' }],
  ['Glob', { pattern: '*.md', path: 'NPCs\0' }],
  ['Grep', { pattern: 'x', glob: 'a\0/*.md' }],
]

NUL_CASES.forEach(([tool, toolInput]) => {
  test(`the guard denies a path with a nul character, where Python raised [${tool}]`, (t) => {
    const guard = guardWith(t, {})

    assert.equal(guard.check(tool, toolInput), 'A path cannot hold a NUL character.')
  })
})
