/** Shared test helpers: temp folders and the test data that Python computed. */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'

function data(name: string): unknown {
  return JSON.parse(readFileSync(new URL(`./data/${name}`, import.meta.url), 'utf8'))
}

/** The output of `test/data/python_values.py`. */
export const PYTHON_VALUES = data('python-values.json') as Record<string, unknown>

/** A new temp folder that is removed when the test `t` ends. */
export function tempFolder(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'solo-harness-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
