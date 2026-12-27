/**
 * Tests for `makeDungeon` of `plugins/flextale/server/layout.ts` against the maps that `layout.py` makes for the same
 * dice, from the Python harness (`test/data/flextale-values.json`). The key order of each map must match too.
 * The values hold no label on a connection, because the engine names the ways of a made map.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { HarnessError } from '../src/errors.ts'
import { makeDungeon } from '../../../plugins/flextale/server/layout.ts'
import type { MapData } from '../src/mapstate.ts'
import { pyDict, type PyValue } from '../src/python.ts'
import { ScriptedDice } from '../src/rng.ts'
import { CampaignSettings } from '../src/settings.ts'
import { DEFAULT_TABLES, writeTables } from './flextale-fakes.ts'
import { bareEngine, tempFolder } from './fixtures.ts'

type Ranges = [number, number, string][]

const VALUES = JSON.parse(readFileSync(new URL('./data/flextale-values.json', import.meta.url), 'utf8')) as {
  words: Ranges
  obstacles: Ranges
  cases: { rolls: number[]; params: Record<string, PyValue>; facts: Record<string, PyValue>; made: Record<string, unknown> }[]
}

for (const [index, { rolls, params, facts, made }] of VALUES.cases.entries()) {
  test(`make dungeon makes the saved map of the rolls [${index}: ${rolls.join(' ')}]`, (t) => {
    const data = tempFolder(t)
    writeTables(data, { ...DEFAULT_TABLES, 'map-generator-w': VALUES.words, 'obstacle-w': VALUES.obstacles })
    const request = {
      params: pyDict<PyValue>([['count', 12], ['down', false], ...Object.entries(params)]),
      facts: pyDict<PyValue>(Object.entries(facts)),
      settings: new CampaignSettings(join(data, 'settings.json')),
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

test('the party sees one door of a made dungeon on the east side of an area and on the west side of the next', (t) => {
  const data = tempFolder(t)
  writeTables(data, { 'map-generator-a': [[1, 10, 'Right turn hall'], [11, 20, 'Dead end chamber']] })
  const { map } = makeDungeon(data, {
    params: pyDict<PyValue>([['count', 2], ['down', false]]), facts: pyDict<PyValue>(),
    settings: new CampaignSettings(join(data, 'settings.json')), dice: new ScriptedDice([1, 20]),
  })
  const engine = bareEngine(t, { mapData: map as MapData, start: 'area-1' })
  const labels = () => engine.availableActions().map((a) => a.label)
  assert.deepEqual(labels(), ['Open the east door'])

  const events = engine.act({ type: 'move', to: 'area-2' })

  assert.equal(events.find((e) => e.type === 'door_opened')!.text, 'The party opens the east door.')
  assert.deepEqual(labels(), ['Go to Area 1', 'Close the west door'])
})
