/**
 * Tests for stockers: the engine runs the stocking triggers of the stocker that a map names, only on that map. Ported
 * from `tests/test_harness_stockers.py`.
 *
 * The tests that make a map with `make_map` or change the stocker with `set_map` come with the port of those commands.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { PluginError } from '../src/errors.ts'
import type { Encounter } from '../src/plugins/flextale/encounters.ts'
import { pyCopy } from '../src/python.ts'
import { Registry, type Plugin } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { Event } from '../src/state.ts'
import { enter, makeEngine } from './flextale-fakes.ts'
import { HAND_MADE_MAP, makeCampaign, reopen, tempFolder, testPlugin } from './fixtures.ts'

function encounters(events: Event[]): Event[] {
  return events.filter((e) => e.type === 'encounter')
}

test('on a map with no stocker flextale rolls nothing on entry rest or backtrack', (t) => {
  const { engine } = makeEngine(t, [], { stocker: null }) // ScriptedDice runs out if anything rolls

  const events = enter(engine)
  events.push(...engine.act({ type: 'procedure', name: 'rest' }))
  for (const to of ['start', 'area-2', 'start', 'area-2', 'start', 'area-2', 'start', 'area-2']) {
    events.push(...engine.act({ type: 'move', to }))
  }

  assert.deepEqual(encounters(events), [])
  assert.equal((engine.state().encounter as Encounter).current, null)
})

/** A fake ruleset that is a stocker: each move on a map that names it emits a `stocked` event. */
function countingStocker(): Plugin {
  return testPlugin('counter', 'ruleset', (registry, plugin) => {
    registry.addStocker(plugin, {
      moved: (_state, event) => [{ type: 'stocked', map: event.map, area: event.to, text: 'Stocked.' }],
    })
  })
}

test('a fake stocker runs only on the map that names it', (t) => {
  const stairs = { id: 'down', area: 'hall', label: 'stairs down', target: { map: 'below', area: 'gate' } }
  const below = { ...pyCopy(HAND_MADE_MAP), name: 'Below' }
  const campaign = makeCampaign(join(tempFolder(t), 'campaign'), {
    plugins: ['counter'], mapData: { ...pyCopy(HAND_MADE_MAP), stocker: 'counter', links: [stairs] }, start: 'gate',
    party: [{ name: 'Brannoc' }], extraMaps: { below },
  })
  const engine = reopen(campaign, new ScriptedDice([]), { counter: countingStocker })

  const above = engine.act({ type: 'move', to: 'hall' })
  const down = engine.act({ type: 'move', link: 'down' })
  const there = engine.act({ type: 'move', to: 'hall' })

  assert.deepEqual(above.filter((e) => e.type === 'stocked').map((e) => e.area), ['hall'])
  assert.deepEqual([...down, ...there].filter((e) => e.type === 'stocked'), [])
})

test('a plugin registers as a stocker only once', () => {
  const registry = new Registry()
  const plugin = testPlugin('counter', 'ruleset')
  registry.addStocker(plugin, {})

  assert.throws(() => registry.addStocker(plugin, {}), (e: Error) => e instanceof PluginError && /counter/.test(e.message))
})
