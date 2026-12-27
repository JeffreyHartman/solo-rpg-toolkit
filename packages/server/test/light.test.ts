/**
 * Tests for the engine light list through `Engine.act`: the burn on each `time_passed` event, the `light` command, and renames.
 * Ported from `tests/test_harness_light.py`.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { writeJson } from '../src/campaign.ts'
import type { Engine } from '../src/engine.ts'
import { ActorError, IllegalActionError, PluginError } from '../src/errors.ts'
import type { LightSource } from '../src/light.ts'
import { pyDict } from '../src/python.ts'
import { addMember } from '../src/party.ts'
import { PLAYER, Registry, type Plugin } from '../src/registry.ts'
import type { State } from '../src/state.ts'
import { bareEngine, NO_WANDERING_PLUGINS, oseEngine, oseRegistry, reopen, one } from './fixtures.ts'

function rest(engine: Engine, times = 1) {
  let events = engine.act({ type: 'procedure', name: 'ose.rest' })
  for (let i = 1; i < times; i++) events = engine.act({ type: 'procedure', name: 'ose.rest' })
  return events
}

const light = (engine: Engine) => engine.state().light as LightSource[]

function throwsMatching(run: () => unknown, kind: new (...args: never[]) => Error, pattern: RegExp): void {
  assert.throws(run, (error) => error instanceof kind && pattern.test(error.message))
}

test('the ose starting torch burns one turn on the engine list', (t) => {
  const engine = oseEngine(t)
  rest(engine)

  assert.deepEqual(light(engine), [{ id: 'l1', source: 'torch', bearer: 'c1', remaining: { value: 3000, max: 3600 } }])
})

test('a source at zero leaves the list and the party is in darkness', (t) => {
  const engine = oseEngine(t)
  rest(engine, 5)

  const events = rest(engine)

  assert.deepEqual(events.map((e) => e.type), ['time_passed', 'light_out', 'ose.darkness'])
  assert.equal(events[1]!.text, "Brannoc's torch burns out.")
  assert.deepEqual(light(engine), [])
  assert.ok(readFileSync(engine.paths.stateNote, 'utf8').includes('Light: darkness'))
})

test('the state note shows each source', (t) => {
  const engine = oseEngine(t)
  rest(engine)

  assert.ok(readFileSync(engine.paths.stateNote, 'utf8').includes('Light: torch 5/6 (Brannoc)'))
})

test('the player lights a source with no card', (t) => {
  const engine = oseEngine(t)
  const events = engine.act({ type: 'light', op: 'light', who: 'c1', source: 'lantern' })

  assert.deepEqual(events.map((e) => e.type), ['light_requested', 'light_lit'])
  assert.deepEqual(light(engine)[1], { id: 'l2', source: 'lantern', bearer: 'c1', remaining: { value: 14400, max: 14400 } })
  rest(engine)
  assert.deepEqual(light(engine)[1]!.remaining, { value: 13800, max: 14400 })
})

test('the ruleset refuses a source it has no burn time for', (t) => {
  const engine = oseEngine(t)
  throwsMatching(() => engine.act({ type: 'light', op: 'light', who: 'c1', source: 'glowworm' }), IllegalActionError, /burn time/)
  assert.equal(light(engine).length, 1)
})

test('only a party member lights a source', (t) => {
  const engine = oseEngine(t)
  throwsMatching(() => engine.act({ type: 'light', op: 'light', who: 'Nobody', source: 'torch' }), IllegalActionError, /party member/)
})

function reopenWith(engine: Engine, state: State): Engine {
  writeJson(engine.paths.state, state)
  return reopen(engine.paths.root, undefined, NO_WANDERING_PLUGINS)
}

test('the player changes the bearer with a free edit', (t) => {
  const first = oseEngine(t)
  const state = first.state()
  state.party.members.push({ id: 'c2', name: 'Aldo' })
  const engine = reopenWith(first, state)

  const [event, ...rest_] = engine.act({ type: 'light', op: 'set', id: 'l1', cell: 'bearer', value: 'c2' })

  assert.deepEqual(rest_, [])
  assert.equal(event!.type, 'field_edited')
  assert.equal(event!.text, 'Light torch 6/6 (Brannoc) bearer Brannoc → Aldo')
  assert.equal(light(engine)[0]!.bearer, 'c2')
})

test('the bearer is a party member', (t) => {
  const engine = oseEngine(t)
  throwsMatching(
    () => engine.act({ type: 'light', op: 'set', id: 'l1', cell: 'bearer', value: 'Ghost' }), IllegalActionError, /party member/,
  )
})

test('a correction of the remaining time shows a player edit card', (t) => {
  const engine = oseEngine(t)
  const [card, ...others] = engine.act({ type: 'light', op: 'set', id: 'l1', cell: 'remaining', part: 'value', value: 2 })

  assert.deepEqual(others, [])
  assert.deepEqual([card!.type, card!.outcome_label], ['mechanics', 'Player edit'])
  assert.equal(card!.text, 'Player edit. Light: torch 6/6 (Brannoc) → torch 2/6 (Brannoc)')
  assert.deepEqual(light(engine)[0]!.remaining, { value: 1200, max: 3600 })
})

test('a correction to zero puts the source out', (t) => {
  const engine = oseEngine(t)
  const events = engine.act({ type: 'light', op: 'set', id: 'l1', cell: 'remaining', part: 'value', value: 0 })

  assert.deepEqual(events.map((e) => e.type), ['mechanics', 'light_out'])
  assert.deepEqual(light(engine), [])
})

test('a correction past the maximum is refused', (t) => {
  const engine = oseEngine(t)
  throwsMatching(
    () => engine.act({ type: 'light', op: 'set', id: 'l1', cell: 'remaining', part: 'value', value: 9 }), IllegalActionError, /from 0 to 6/,
  )
})

test('the player removes a source with a free edit', (t) => {
  const engine = oseEngine(t)
  const [event, ...others] = engine.act({ type: 'light', op: 'remove', id: 'l1' })

  assert.deepEqual(others, [])
  assert.equal(event!.type, 'field_edited')
  assert.equal(event!.text, 'Light − torch 6/6 (Brannoc)')
  assert.deepEqual(light(engine), [])
})

test('only the player sends a light command', (t) => {
  const engine = oseEngine(t)
  assert.throws(() => engine.act({ type: 'light', op: 'remove', id: 'l1' }, 'referee'), ActorError)
})

test('a renamed bearer keeps the source, and the status line shows the new name', (t) => {
  const engine = oseEngine(t)
  engine.act({ type: 'set_field', who: 'c1', field: 'name', value: 'Bran' })

  assert.equal(light(engine)[0]!.bearer, 'c1')
  assert.ok(readFileSync(engine.paths.stateNote, 'utf8').includes('Light: torch 6/6 (Bran)'))
})

test('a rename waits until no proposal waits for the player', (t) => {
  const engine = oseEngine(t)
  engine.act({
    type: 'propose', procedure: 'ose.saving_throw', reason: 'The gas spreads.',
    inputs: { member: 'c1', save: 'death', target: 12 },
  }, 'referee')

  throwsMatching(
    () => engine.act({ type: 'set_field', who: 'c1', field: 'name', value: 'Bran' }), IllegalActionError, /proposal or judgment call/,
  )
  assert.equal(engine.state().party.members[0]!.name, 'Brannoc')
})

test('a rename waits until no judgment call waits for the player', (t) => {
  const engine = oseEngine(t)
  engine.act({ type: 'judgment', category: 'ose.rules', question: 'Does the rope hold?', suggestion: 'yes', reason: 'Old rope.' }, 'referee')

  throwsMatching(
    () => engine.act({ type: 'set_field', who: 'c1', field: 'name', value: 'Bran' }), IllegalActionError, /proposal or judgment call/,
  )
})

test('a rename emits one member renamed event after the edit', (t) => {
  const engine = oseEngine(t)
  const events = engine.act({ type: 'set_field', who: 'c1', field: 'name', value: 'Bran' })

  assert.deepEqual(events.map((e) => [e.type, e.old ?? null, e.new ?? null]), [
    ['field_edited', 'Brannoc', 'Bran'], ['member_renamed', 'Brannoc', 'Bran'],
  ])
})

test('the light continues when the party changes maps', (t) => {
  const engine = oseEngine(t)
  engine.act({
    type: 'make_map', source: 'referee', map: 'cellar', name: 'Cellar', reason: 'Below.',
    grid: { type: 'square', size: 10, distance: 10, units: 'ft' }, size: [40, 40], ground: 'rock',
    areas: [{ id: 'steps', name: 'Steps', shape: [{ rect: [0, 0, 20, 20] }] }, { id: 'vault', name: 'Vault', shape: [{ rect: [20, 0, 20, 20] }] }],
    connections: [{ id: 'c1', a: 'steps', b: 'vault', label: 'arch' }],
  }, 'referee')
  engine.act({ type: 'place_party', map: 'cellar', area: 'steps', reason: 'Down.' }, 'referee')

  rest(engine)

  assert.equal(engine.state().active_map, 'cellar')
  assert.deepEqual(light(engine)[0]!.remaining, { value: 3000, max: 3600 })
})

test('the ose status line gives the clock and the light source names', (t) => {
  const engine = oseEngine(t)
  rest(engine, 2)

  const { clock, light_sources, light_unit } = engine.statusLine()
  assert.deepEqual({ clock, light_sources, light_unit }, {
    clock: 'Day 1, turn 3', light_sources: ['torch', 'lantern'], light_unit: { label: 'dungeon turn', plural: 'dungeon turns', seconds: 600 },
  })
})

test('a ruleset with no clock, light sources or time units gives none and empty lists', (t) => {
  const engine = bareEngine(t, { party: [{ name: 'Wren' }] }, (registry, plugin) => {
    registry.addMemberFields(plugin, pyDict([['name', { type: 'string', label: 'Name', edit: 'free' }]]))
  })

  assert.deepEqual(engine.statusLine(), { clock: null, light_sources: [], light_unit: null, time: 0, time_units: [] })
})

test('only the ruleset sets the clock and the light sources', () => {
  const extra = { name: 'gen', kind: 'module' as const, register: () => {} }
  throwsMatching(() => new Registry().setClock(extra, () => 'turn 1'), PluginError, /only the ruleset/)
  throwsMatching(() => new Registry().setLightSources(extra, ['torch'], 'turn'), PluginError, /only the ruleset/)
})

test('a light edit of the player answers each bad value as Python does', (t: TestContext) => {
  const engine = oseEngine(t)
  const refusals: [Record<string, unknown>, string][] = [
    [{ op: 'light', who: 'c1', source: '  ' }, 'name the light source to light, for example a torch'],
    [{ op: 'light', source: 'torch' }, "no party member has the id 'None'; name a member by id: c1 (Brannoc)"],
    [{ op: 'set', id: 'l9' }, "no light source 'l9'"],
    [{ op: 'set', id: 'l1', cell: 'bearer', value: 'Brannoc' }, "'Brannoc' is a name, not an id; name a member by id: c1 (Brannoc)"],
    [{ op: 'set', id: ['l1'] }, "no light source ['l1']"],
    [{ op: 'burn', id: 'l1' }, "a light edit lights, removes, or changes a source, not 'burn'"],
    [{ op: 'set', id: 'l1', cell: 'colour' }, "a light source has a bearer and a remaining time, not 'colour'"],
    [{ op: 'set', id: 'l1', cell: 'remaining', part: 'min', value: 2 }, "a correction of the remaining time sets its value or its max, not 'min'"],
    [{ op: 'set', id: 'l1', cell: 'remaining', part: 'value', value: true }, 'the remaining time is a whole number of dungeon turns, got True'],
    [{ op: 'set', id: 'l1', cell: 'remaining', part: 'value', value: '2.5' }, "the remaining time is a whole number of dungeon turns, got '2.5'"],
    [{ op: 'set', id: 'l1', cell: 'remaining', part: 'value', value: 1e21 }, 'the remaining time is a whole number of dungeon turns, got 1e+21'],
    [{ op: 'set', id: 'l1', cell: 'remaining', part: 'value', value: null }, 'the remaining time is a whole number of dungeon turns, got None'],
    [{ op: 'set', id: 'l1', cell: 'remaining', part: 'max', value: -1 }, 'the remaining time must be from 0 to 6, got -1'],
  ]
  for (const [command, message] of refusals) {
    assert.throws(() => engine.act({ type: 'light', ...command }), new IllegalActionError(message), JSON.stringify(command))
  }
  const card = one(engine.act({ type: 'light', op: 'set', id: 'l1', cell: 'remaining', part: 'max', value: ' ٣ ' }))
  assert.equal(card.text, 'Player edit. Light: torch 6/6 (Brannoc) → torch 3/3 (Brannoc)')
})

/** The ruleset `bare` with the units round, turn and hour, whose torch burns for one hour, and commands that pass or set time. */
function lampEngine(t: TestContext): Engine {
  return bareEngine(t, { party: [{ name: 'Wren' }] }, (registry, plugin) => {
    registry.addMemberFields(plugin, pyDict([['name', { type: 'string', label: 'Name', edit: 'free' }]]))
    registry.setTimeUnits(plugin, pyDict([
      ['round', { label: 'round', seconds: 10 }], ['turn', { label: 'turn', seconds: 600 }], ['hour', { label: 'hour', seconds: 3600 }],
    ]))
    registry.setLightSources(plugin, ['torch'], 'turn')
    registry.addResponder('light_requested', (_state, event) => [
      { type: 'light_lit', source: event.source, bearer: event.who, amount: 1, unit: 'hour', text: 'The torch burns for an hour.' },
    ])
    registry.addCommand('bare.wait', (state, command, ctx) => [ctx.passTime(state, command.seconds as number)], [PLAYER])
    registry.addCommand('bare.reset', (state, command, ctx) => [ctx.setTime(state, command.time as number)], [PLAYER])
  })
}

test('a torch lit for one hour goes out after six dungeon turns pass', (t) => {
  const engine = lampEngine(t)
  engine.act({ type: 'light', op: 'light', who: 'c1', source: 'torch' })

  for (let turn = 1; turn < 6; turn++) assert.deepEqual(engine.act({ type: 'bare.wait', seconds: 600 }).map((e) => e.type), ['time_passed'])
  const events = engine.act({ type: 'bare.wait', seconds: 600 })

  assert.deepEqual(events.map((e) => e.type), ['time_passed', 'light_out'])
  assert.deepEqual(light(engine), [])
})

test('setting the time back or forward neither burns nor restores light', (t) => {
  const engine = lampEngine(t)
  engine.act({ type: 'light', op: 'light', who: 'c1', source: 'torch' })
  engine.act({ type: 'bare.wait', seconds: 1200 })

  assert.deepEqual(engine.act({ type: 'bare.reset', time: 0 }).map((e) => e.type), ['time_set'])
  assert.deepEqual(engine.act({ type: 'bare.reset', time: 86400 }).map((e) => e.type), ['time_set'])

  assert.deepEqual(light(engine)[0]!.remaining, { value: 2400, max: 3600 })
})

test('the state note shows the time left in the light unit, rounded up', (t) => {
  const engine = lampEngine(t)
  engine.act({ type: 'light', op: 'light', who: 'c1', source: 'torch' })

  engine.act({ type: 'bare.wait', seconds: 10 })

  assert.ok(readFileSync(engine.paths.stateNote, 'utf8').includes('Light: torch 6/6 (Wren)'))
  engine.act({ type: 'bare.wait', seconds: 590 })
  assert.ok(readFileSync(engine.paths.stateNote, 'utf8').includes('Light: torch 5/6 (Wren)'))
})

test('a correction in the light unit sets the time left in seconds', (t) => {
  const engine = lampEngine(t)
  engine.act({ type: 'light', op: 'light', who: 'c1', source: 'torch' })

  const card = one(engine.act({ type: 'light', op: 'set', id: 'l1', cell: 'remaining', part: 'value', value: 4 }))

  assert.equal(card.text, 'Player edit. Light: torch 6/6 (Wren) → torch 4/6 (Wren)')
  assert.deepEqual(light(engine)[0]!.remaining, { value: 2400, max: 3600 })
})

test('a burn time in a unit the ruleset does not declare is refused', (t) => {
  const engine = bareEngine(t, { party: [{ name: 'Wren' }] }, (registry, plugin) => {
    registry.setTimeUnits(plugin, pyDict([['turn', { label: 'turn', seconds: 600 }]]))
    registry.setLightSources(plugin, ['torch'], 'turn')
    registry.addResponder('light_requested', (_state, event) => [
      { type: 'light_lit', source: event.source, bearer: event.who, amount: 1, unit: 'hour', text: 'The torch burns.' },
    ])
  })

  throwsMatching(() => engine.act({ type: 'light', op: 'light', who: 'c1', source: 'torch' }), IllegalActionError, /no time unit 'hour'/)
})

test('a light unit that is not a time unit of the ruleset stops the campaign from opening', (t) => {
  throwsMatching(() => bareEngine(t, {}, (registry, plugin) => {
    registry.setTimeUnits(plugin, pyDict([['turn', { label: 'turn', seconds: 600 }]]))
    registry.setLightSources(plugin, ['torch'], 'hour')
  }), PluginError, /'hour', which is not a time unit/)
})

/** A ruleset with dungeon turns and a candle, which a new campaign starts with, lit for two turns. */
function candleRuleset(registry: Registry, plugin: Plugin): void {
  registry.setTimeUnits(plugin, pyDict([['turn', { label: 'turn', seconds: 600 }]]))
  registry.setLightSources(plugin, ['candle'], 'turn', { source: 'candle', amount: 2 })
  registry.addCommand('bare.recruit', (state) => {
    const added = addMember(state, pyDict([['name', 'Wren']]))
    return [{ type: 'character_created', member: added.id, text: 'Wren joins the party.' }]
  }, [PLAYER])
}

test('a new campaign starts with the starting light of the ruleset, held by the first member', (t) => {
  const engine = bareEngine(t, { party: [{ name: 'Aldo' }] }, candleRuleset)

  assert.deepEqual(light(engine), [{ id: 'l1', source: 'candle', bearer: 'c1', remaining: { value: 1200, max: 1200 } }])
})

test('the first character created carries a source that no member holds', (t) => {
  const engine = bareEngine(t, { party: [] }, candleRuleset)
  assert.equal(light(engine)[0]!.bearer, null)

  engine.act({ type: 'bare.recruit' })

  assert.equal(light(engine)[0]!.bearer, 'c1')
})

test('the starting light is one of the light sources and burns a positive whole number of the unit', () => {
  const ruleset = { name: 'bare', kind: 'ruleset' as const, register: () => {} }
  throwsMatching(() => new Registry().setLightSources(ruleset, ['torch'], 'turn', { source: 'lamp', amount: 2 }), PluginError, /'lamp' is not one of torch/)
  throwsMatching(() => new Registry().setLightSources(ruleset, ['torch'], 'turn', { source: 'torch', amount: 0 }), PluginError, /positive whole number/)
})

test('the engine seeds the light and the fight, and no ruleset does', (t) => {
  const state = bareEngine(t).state()

  assert.deepEqual([state.light, state.combat], [[], null])
  assert.deepEqual(Object.keys(oseRegistry().stateDefaults), ['ose'])
})
