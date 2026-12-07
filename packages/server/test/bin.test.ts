/** Tests for the programs of `bin/`, run through a symlink in another folder, as npm links them into `node_modules/.bin`. */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const BIN = fileURLToPath(new URL('../bin', import.meta.url))

for (const name of ['solo-harness', 'solo-ose-import', 'solo-flextale-import']) {
  test(`${name} runs through a symlink in another folder`, (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'bin-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    symlinkSync(join(BIN, name), join(dir, name))
    const result = spawnSync(join(dir, name), ['--help'], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, new RegExp(`^usage: ${name}`))
  })
}
