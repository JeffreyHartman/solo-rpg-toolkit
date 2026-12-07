/** Tests for the programs of `bin/`, run through a symlink in another folder, as npm links them into `node_modules/.bin`. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const BIN = fileURLToPath(new URL('../bin', import.meta.url))
const PACKAGE = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { bin: Record<string, string> }

test('the package declares the three programs and no solo-roll or solo-campaign', () => {
  assert.deepEqual(Object.keys(PACKAGE.bin).sort(), ['solo-flextale-import', 'solo-harness', 'solo-ose-import'])
  for (const [name, path] of Object.entries(PACKAGE.bin)) assert.equal(basename(path), name)
})

for (const name of Object.keys(PACKAGE.bin)) {
  test(`${name} runs through a symlink in another folder`, (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'bin-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    symlinkSync(join(BIN, name), join(dir, name))
    const result = spawnSync(join(dir, name), ['--help'], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, new RegExp(`^usage: ${name}`))
  })
}
