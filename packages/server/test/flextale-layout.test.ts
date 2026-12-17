/**
 * Tests for `makeDungeon` of `plugins/flextale/server/layout.ts` against the maps that `layout.py` makes for the same
 * dice, from the Python harness (`test/data/flextale-values.json`). The key order of each map must match too.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { HarnessError } from '../src/errors.ts'
import { makeDungeon } from '../../../plugins/flextale/server/layout.ts'
import { pyDict, type PyValue } from '../src/python.ts'
import { ScriptedDice } from '../src/rng.ts'
import { DEFAULT_TABLES, writeTables } from './flextale-fakes.ts'
import { tempFolder } from './fixtures.ts'

type Ranges = [number, number, string][]

const VALUES = JSON.parse(readFileSync(new URL('./data/flextale-values.json', import.meta.url), 'utf8')) as {
  words: Ranges
  obstacles: Ranges
  cases: { rolls: number[]; params: Record<string, PyValue>; facts: Record<string, PyValue>; made: Record<string, unknown> }[]
}

for (const [index, { rolls, params, facts, made }] of VALUES.cases.entries()) {
  test(`make dungeon makes the map that python makes [${index}: ${rolls.join(' ')}]`, (t) => {
    const data = tempFolder(t)
    writeTables(data, { ...DEFAULT_TABLES, 'map-generator-w': VALUES.words, 'obstacle-w': VALUES.obstacles })
    const request = {
      params: pyDict<PyValue>([['count', 12], ['down', false], ...Object.entries(params)]),
      facts: pyDict<PyValue>(Object.entries(facts)),
      settings: null,
      dice: new ScriptedDice(rolls),
    }
    let got: unknown
    try {
      got = makeDungeon(data, request)
    } catch (error) {
      if (!(error instanceof HarnessError)) throw error
      got = { error: error.name, message: error.message.replaceAll(data, '<data>') }
    }
    assert.equal(JSON.stringify(got), JSON.stringify(made))
  })
}
