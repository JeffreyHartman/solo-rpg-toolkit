/**
 * Tests for the git hooks `.githooks/commit-msg` and `.githooks/pre-commit`, and for `scripts/enable-hooks`. Each test
 * runs the file as a program, as git runs it. Ported from `tests/test_git_hooks.py`.
 */
import assert from 'node:assert/strict'
import { spawnSync, type SpawnSyncReturns } from 'node:child_process'
import { accessSync, chmodSync, constants, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../..', import.meta.url))
const HOOKS = join(ROOT, '.githooks')
const TRAILER = 'Agent-Model: claude-sonnet-5-5'
const SCISSORS = '# ------------------------ >8 ------------------------'

function tempDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'git-hooks-'))
  t.after(() => spawnSync('rm', ['-rf', dir]))
  return dir
}

function commitMsg(t: TestContext, message: string | Buffer): SpawnSyncReturns<string> {
  const path = join(tempDir(t), 'COMMIT_EDITMSG')
  writeFileSync(path, message)
  return spawnSync(join(HOOKS, 'commit-msg'), [path], { encoding: 'utf8' })
}

function good(subject = 'fix(harness): stop the door from jamming'): string {
  return `${subject}\n\n${TRAILER}\n`
}

test('good message passes', (t) => {
  const result = commitMsg(t, good())
  assert.equal(result.status, 0, result.stderr)
})

for (const subject of ['feat: add x', 'feat!: drop x', 'refactor(web)!: move x', 'chore(a-b): y']) {
  test(`conventional forms pass [${subject}]`, (t) => {
    const result = commitMsg(t, good(subject))
    assert.equal(result.status, 0, result.stderr)
  })
}

test('subject of 72 characters passes', (t) => {
  const subject = 'fix: ' + 'x'.repeat(67)
  assert.equal(subject.length, 72)
  assert.equal(commitMsg(t, good(subject)).status, 0)
})

test('subject counts characters not bytes', (t) => {
  const subject = 'fix: ' + 'é'.repeat(67)
  assert.ok([...subject].length === 72 && Buffer.byteLength(subject) > 72)
  assert.equal(commitMsg(t, good(subject)).status, 0)
})

test('subject counts code points, not UTF-16 units', (t) => {
  const passes = 'fix: ' + '😀'.repeat(67)
  assert.equal(commitMsg(t, good(passes)).status, 0)
  const result = commitMsg(t, good(passes + '😀'))
  assert.equal(result.status, 1)
  assert.match(result.stderr, /subject is 73 characters/)
})

test('long subject is refused', (t) => {
  const result = commitMsg(t, good('fix: ' + 'x'.repeat(68)))
  assert.equal(result.status, 1)
  assert.match(result.stderr, /subject is 73 characters/)
  assert.match(result.stderr, /72 or fewer/)
})

for (const subject of ['Update the thing', 'fix stuff', 'wip: x', 'fix:no space', 'fix: ']) {
  test(`non conventional subject is refused [${subject}]`, (t) => {
    const result = commitMsg(t, good(subject))
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Conventional Commits/)
    assert.match(result.stderr, /type\(scope\): subject/)
  })
}

test('missing trailer is refused', (t) => {
  const result = commitMsg(t, 'fix: a thing\n')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Agent-Model:/)
  assert.match(result.stderr, /last paragraph/)
})

test('trailer in a comment does not count', (t) => {
  const result = commitMsg(t, `fix: a thing\n\n# ${TRAILER}\n`)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Agent-Model:/)
})

test('text after scissors line is ignored', (t) => {
  assert.equal(commitMsg(t, `fix: a thing\n\n${SCISSORS}\n${TRAILER}\n`).status, 1)
})

for (const line of ['Co-Authored-By: A <a@b.c>', 'co-authored-by: A <a@b.c>', 'CO-AUTHORED-BY: A']) {
  test(`co authored by is refused in any case [${line}]`, (t) => {
    const result = commitMsg(t, `fix: a thing\n\n${line}\n${TRAILER}\n`)
    assert.equal(result.status, 1)
    assert.match(result.stderr, /Co-Authored-By/)
    assert.match(result.stderr, /Remove/)
  })
}

test('co authored by in a comment is ignored', (t) => {
  assert.equal(commitMsg(t, `fix: a thing\n\n${TRAILER}\n# Co-Authored-By: A\n`).status, 0)
})

test('merge subject passes without the checks', (t) => {
  const subject = "Merge branch 'ticket/140-git-hooks' into feat/" + 'x'.repeat(80)
  assert.equal(commitMsg(t, subject + '\n').status, 0)
})

for (const subject of [
  "Merge branch 'x'",
  'Merge pull request #1 from a/b',
  'Merge ticket/137-check-command: the check command (#137)',
  "Merge remote-tracking branch 'origin/main'",
  "Merge tag 'v1'",
]) {
  test(`git merge subjects pass [${subject}]`, (t) => {
    assert.equal(commitMsg(t, subject + '\n').status, 0)
  })
}

for (const subject of ['Merged the parser fix', 'Merge-sort: whatever']) {
  test(`subject that only starts with merge is refused [${subject}]`, (t) => {
    assert.equal(commitMsg(t, subject + '\n').status, 1)
  })
}

test('trailer in the middle is refused', (t) => {
  const result = commitMsg(t, `fix: a thing\n\n${TRAILER}\n\nMore body\n`)
  assert.equal(result.status, 1)
  assert.match(result.stderr, /last paragraph/)
})

test('trailer with another trailer after it passes', (t) => {
  const message = `fix: a thing\n\nBody\n\n${TRAILER}\nRefs: #1\nSigned-off-by: A <a@b.c>\n`
  assert.equal(commitMsg(t, message).status, 0)
})

test('trailing blank lines and comments are ignored', (t) => {
  assert.equal(commitMsg(t, `fix: a thing\n\n${TRAILER}\n\n# note\n\n`).status, 0)
})

test('trailer without a value is refused', (t) => {
  const result = commitMsg(t, 'fix: a thing\n\nAgent-Model:\n')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Agent-Model:/)
})

test('every failed rule is reported', (t) => {
  const result = commitMsg(t, 'Bad ' + 'x'.repeat(80) + '\n')
  assert.equal(result.status, 1)
  assert.match(result.stderr, /characters/)
  assert.match(result.stderr, /Conventional Commits/)
  assert.match(result.stderr, /Agent-Model:/)
})

test('a refused message prints each rule under one heading', (t) => {
  const result = commitMsg(t, 'Bad ' + 'x'.repeat(80) + '\n')
  assert.equal(result.stderr, [
    'commit-msg: commit refused.',
    '  Rule 1: the subject is 84 characters. Shorten it to 72 or fewer.',
    '  Rule 2: the subject is not in the Conventional Commits form. Write `type(scope): subject`, where type is one of '
      + 'feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert, the scope is optional, and `!` before '
      + 'the colon marks a breaking change.',
    '  Rule 3: the last paragraph has no Agent-Model trailer with a value. End the message with a paragraph that holds '
      + 'the line `Agent-Model: <model id>`, which names the model that wrote the change.',
    '',
  ].join('\n'))
  assert.equal(result.stdout, '')
})

// Python's str.splitlines() ends a line at \r, \v, \f, \x1c to \x1e, \x85, U+2028 and U+2029 too, and its
// str.strip() and \s treat \x1c to \x1f and \x85 as space, but not U+FEFF.
for (const [name, message, status] of [
  ['\\r\\n line ends', `fix: a thing\r\n\r\n${TRAILER}\r\n`, 0],
  ['\\r line ends', `fix: a thing\r\r${TRAILER}\r`, 0],
  ['a form feed ends the subject', `fix: a thing\f\f${TRAILER}\n`, 0],
  ['\\u2028 ends the subject', `fix: a thing\u2028\u2028${TRAILER}\n`, 0],
  ['\\x1c ends a line', `fix: a thing\n\n${TRAILER}\x1c\n`, 0],
  ['\\x1f is a blank line between paragraphs', `fix: a thing\n\n${TRAILER}\n\x1f\nMore body\n`, 1],
  ['\\ufeff is not a blank line', `fix: a thing\n\nBody\n\ufeff\n${TRAILER}\n`, 0],
  ['\\x85 after the colon is not a subject', `fix:\x85x\n\n${TRAILER}\n`, 1],
  ['\\x1f after the colon space is not a subject', `fix: \x1fx\n\n${TRAILER}\n`, 1],
  ['\\ufeff after the colon space is a subject', `fix: \ufeffx\n\n${TRAILER}\n`, 0],
  ['a space in the scope is refused', `fix(a b): x\n\n${TRAILER}\n`, 1],
  ['\\x1f after Agent-Model: is no value', `fix: a thing\n\nAgent-Model:\x1f\n`, 1],
  ['\\x85 before co-authored-by is refused', `fix: a thing\n\n\x85co-authored-by: A\n${TRAILER}\n`, 1],
  ['a byte order mark before the subject is refused', `\ufefffix: a thing\n\n${TRAILER}\n`, 1],
  ['a byte order mark before Merge is refused', `\ufeffMerge branch 'x'\n`, 1],
] as const) {
  test(`the message is read as Python reads it [${name}]`, (t) => {
    assert.equal(commitMsg(t, message).status, status)
  })
}

test('a message that is not UTF-8 is refused', (t) => {
  assert.equal(commitMsg(t, Buffer.from([0x66, 0x69, 0x78, 0x3a, 0x20, 0xff, 0x0a])).status, 1)
})

for (const name of ['commit-msg', 'pre-commit']) {
  test(`hook files are executable [${name}]`, () => {
    accessSync(join(HOOKS, name), constants.X_OK)
    const mode = spawnSync('git', ['ls-files', '--stage', name], { cwd: HOOKS, env: gitEnv(), encoding: 'utf8' }).stdout
    assert.ok(mode.startsWith('100755'), 'executable bit is not in git')
  })
}

/**
 * A folder with a fake `npm` first on the PATH. The fake appends its arguments to `calls.txt`, and fails with exit
 * code 3 when its arguments are the text of the file `fail`.
 */
function fakeNpm(t: TestContext): { dir: string; path: string } {
  const dir = tempDir(t)
  const npm = join(dir, 'npm')
  writeFileSync(npm, `#!/bin/sh
echo "$*" >> "${dir}/calls.txt"
if [ -f "${dir}/fail" ] && [ "$*" = "$(cat "${dir}/fail")" ]; then exit 3; fi
exit 0
`)
  chmodSync(npm, 0o755)
  return { dir, path: `${dir}:${process.env.PATH}` }
}

const PRE_COMMIT_STEPS = [
  'run --silent lint',
  'run --silent check --workspace @solo-rpg/shared',
  'run --silent check --workspace @solo-rpg/server',
]

function preCommit(path: string): SpawnSyncReturns<string> {
  return spawnSync(join(HOOKS, 'pre-commit'), [], { cwd: ROOT, env: { ...process.env, PATH: path }, encoding: 'utf8' })
}

test('the pre-commit hook runs eslint, then the shared and the server checks', (t) => {
  const npm = fakeNpm(t)
  assert.equal(preCommit(npm.path).status, 0)
  assert.equal(readFileSync(join(npm.dir, 'calls.txt'), 'utf8'), PRE_COMMIT_STEPS.map((s) => `${s}\n`).join(''))
})

for (const [i, step] of PRE_COMMIT_STEPS.entries()) {
  test(`the pre-commit hook stops at a failed step [${step}]`, (t) => {
    const npm = fakeNpm(t)
    writeFileSync(join(npm.dir, 'fail'), step)
    assert.equal(preCommit(npm.path).status, 1)
    const ran = PRE_COMMIT_STEPS.slice(0, i + 1)
    assert.equal(readFileSync(join(npm.dir, 'calls.txt'), 'utf8'), ran.map((s) => `${s}\n`).join(''))
  })
}

const REDIRECTS = new Set(['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_CONFIG', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_PARAMETERS'])

/** The environment with no variable that sends git to another repository or config. */
function gitEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries({ ...process.env, ...extra })) {
    if (REDIRECTS.has(key) || key.startsWith('GIT_CONFIG_KEY_') || key.startsWith('GIT_CONFIG_VALUE_')) continue
    env[key] = value
  }
  return env
}

/** A new git repository in a temp folder, with an empty global config and no system config. */
function repo(t: TestContext): { path: string; env: NodeJS.ProcessEnv } {
  const dir = tempDir(t)
  const env = gitEnv({ GIT_CONFIG_GLOBAL: join(dir, 'gitconfig'), GIT_CONFIG_SYSTEM: '/dev/null' })
  const path = join(dir, 'repo')
  mkdirSync(path)
  assert.equal(spawnSync('git', ['init', '-q'], { cwd: path, env }).status, 0)
  return { path, env }
}

function enableHooks(cwd: string, env: NodeJS.ProcessEnv): SpawnSyncReturns<string> {
  return spawnSync(join(ROOT, 'scripts', 'enable-hooks'), [], { cwd, env, encoding: 'utf8' })
}

function hooksPath(cwd: string, env: NodeJS.ProcessEnv): string {
  return spawnSync('git', ['config', '--local', '--get', 'core.hooksPath'], { cwd, env, encoding: 'utf8' }).stdout.trim()
}

test('enable hooks sets an empty hooks path', (t) => {
  const { path, env } = repo(t)
  assert.equal(enableHooks(path, env).status, 0)
  assert.equal(hooksPath(path, env), '.githooks')
})

test('enable hooks leaves a set hooks path alone', (t) => {
  const { path, env } = repo(t)
  assert.equal(spawnSync('git', ['config', 'core.hooksPath', 'mine'], { cwd: path, env }).status, 0)
  assert.equal(enableHooks(path, env).status, 0)
  assert.equal(hooksPath(path, env), 'mine')
})

test('inherited git dir does not redirect the tests', (t) => {
  const { path, env } = repo(t)
  const other = join(tempDir(t), 'other')
  mkdirSync(other)
  assert.equal(spawnSync('git', ['init', '-q'], { cwd: other, env }).status, 0)
  const inherited = { ...env, GIT_DIR: join(other, '.git'), GIT_WORK_TREE: other }
  assert.equal(enableHooks(path, gitEnv(inherited as Record<string, string>)).status, 0)
  assert.equal(hooksPath(path, env), '.githooks')
  assert.equal(hooksPath(other, env), '')
})
