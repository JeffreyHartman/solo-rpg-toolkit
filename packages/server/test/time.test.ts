/**
 * Tests for engine time (ADR 0013) through `Registry.setTimeUnits`, the helpers of `time.ts` and `Engine.act`: the
 * ruleset declares its units, pass time emits one `time_passed`, and set time emits one `time_set`.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { IllegalActionError, PluginError } from '../src/errors.ts'
import { pyDict } from '../src/python.ts'
import { buildRegistry, PLAYER, Registry, type Plugin, type Registry as RegistryType } from '../src/registry.ts'
import { describeSeconds, parseTimeUnits, toSeconds } from '../src/time.ts'
import { makeCampaign, reopen, tempFolder, testPlugin } from './fixtures.ts'

const UNITS = pyDict([
  ['round', { label: 'round', seconds: 10 }],
  ['turn', { label: 'dungeon turn', seconds: 600 }],
  ['day', { label: 'day', seconds: 86400 }],
])

/** An engine whose ruleset `owl` declares `UNITS` and whose `register` adds the rest. */
function owlEngine(t: TestContext, register: (registry: RegistryType, plugin: Plugin) => void = () => {}, time?: number): Engine {
  const owl = () => testPlugin('owl', 'ruleset', (r, p) => {
    r.setTimeUnits(p, UNITS)
    register(r, p)
  })
  const changes = time === undefined ? {} : { time }
  return reopen(makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['owl'], changes }), undefined, { owl })
}

test('the ruleset declares its time units in order', () => {
  const registry = new Registry()

  registry.setTimeUnits(testPlugin('owl', 'ruleset'), UNITS)

  assert.deepEqual(registry.timeUnits.map((u) => [u.key, u.label, u.plural, u.seconds]), [
    ['round', 'round', 'rounds', 10], ['turn', 'dungeon turn', 'dungeon turns', 600], ['day', 'day', 'days', 86400],
  ])
})

test('a campaign whose ruleset declares no units has none', () => {
  assert.deepEqual(new Registry().timeUnits, [])
})

test('the time units are declared once', () => {
  const registry = new Registry()
  const owl = testPlugin('owl', 'ruleset')
  registry.setTimeUnits(owl, UNITS)

  assert.throws(() => registry.setTimeUnits(owl, UNITS), (e) => e instanceof PluginError && /already declared/.test(e.message))
})

for (const [name, units, pattern] of [
  ['no unit', {}, /at least one/],
  ['a length of 0', { turn: { label: 'turn', seconds: 0 } }, /positive whole number of seconds/],
  ['a length that is not whole', { turn: { label: 'turn', seconds: 1.5 } }, /positive whole number of seconds/],
  ['a key with a capital', { Turn: { label: 'turn', seconds: 600 } }, /lower-case/],
  ['a blank label', { turn: { label: ' ', seconds: 600 } }, /label/],
] as const) {
  test(`time units with ${name} are refused`, () => {
    assert.throws(() => parseTimeUnits(pyDict(Object.entries(units))), (e) => e instanceof PluginError && pattern.test(e.message))
  })
}

test('an amount in a unit converts to seconds', () => {
  const units = parseTimeUnits(UNITS)

  assert.equal(toSeconds(units, 3, 'turn'), 1800)
  assert.equal(toSeconds(units, 1, 'day'), 86400)
})

test('an unknown unit is refused with the list of unit keys', () => {
  assert.throws(() => toSeconds(parseTimeUnits(UNITS), 2, 'hour'), (e) =>
    e instanceof IllegalActionError && e.message === "no time unit 'hour' (units: round, turn (dungeon turn), day)")
})

test('seconds read in the longest unit that divides them', () => {
  const units = parseTimeUnits(UNITS)

  assert.equal(describeSeconds(600, units), '1 dungeon turn')
  assert.equal(describeSeconds(28800, units), '48 dungeon turns')
  assert.equal(describeSeconds(172800, units), '2 days')
  assert.equal(describeSeconds(25, units), '25 seconds')
  assert.equal(describeSeconds(1, []), '1 second')
  assert.equal(describeSeconds(0, units), '0 seconds')
})

test('pass time emits one time_passed with the boundaries crossed of each unit', (t) => {
  const engine = owlEngine(t, (r) => {
    r.addCommand('owl.wait', (state, _command, ctx) => [ctx.passTime(state, 1200)], [PLAYER])
  }, 590)

  const [passed, ...rest] = engine.act({ type: 'owl.wait' })

  assert.deepEqual(rest, [])
  assert.deepEqual(passed, {
    type: 'time_passed', from: 590, to: 1790, seconds: 1200, crossed: { round: 120, turn: 2, day: 0 }, text: '2 dungeon turns pass.',
  })
  assert.equal(engine.state().time, 1790)
})

test('a pass takes a text and the rest flag from the plugin', (t) => {
  const engine = owlEngine(t, (r) => {
    r.addCommand('owl.rest', (state, _command, ctx) => [ctx.passTime(state, 600, { text: 'Turn 1. The party rests.', rested: true })], [PLAYER])
  })

  const [passed] = engine.act({ type: 'owl.rest' })

  assert.equal(passed!.text, 'Turn 1. The party rests.')
  assert.equal(passed!.rested, true)
})

test('a new campaign starts at time 0', (t) => {
  assert.equal(owlEngine(t).state().time, 0)
})

for (const seconds of [0, -10, 2.5]) {
  test(`a pass of ${seconds} seconds is refused`, (t) => {
    const engine = owlEngine(t, (r) => r.addCommand('owl.wait', (state, _command, ctx) => [ctx.passTime(state, seconds)], [PLAYER]))

    assert.throws(() => engine.act({ type: 'owl.wait' }), (e) => e instanceof IllegalActionError && /positive whole number/.test(e.message))
    assert.equal(engine.state().time, 0)
  })
}

test('set time moves time back with one time_set', (t) => {
  const engine = owlEngine(t, (r) => {
    r.addCommand('owl.fix', (state, _command, ctx) => [ctx.setTime(state, 600)], [PLAYER])
  }, 1800)

  const events = engine.act({ type: 'owl.fix' })

  assert.deepEqual(events, [{ type: 'time_set', from: 1800, to: 600, text: 'The time is set to 1 dungeon turn.' }])
  assert.equal(engine.state().time, 600)
})

test('set time refuses a time before 0', (t) => {
  const engine = owlEngine(t, (r) => r.addCommand('owl.fix', (state, _command, ctx) => [ctx.setTime(state, -1)], [PLAYER]))

  assert.throws(() => engine.act({ type: 'owl.fix' }), (e) => e instanceof IllegalActionError && /whole number of seconds, 0 or more/.test(e.message))
})

test('the registry refuses a trigger on time_set', () => {
  assert.throws(
    () => buildRegistry(['owl'], { owl: () => testPlugin('owl', 'ruleset', (r) => r.addTrigger('time_set', () => [])) }),
    (e) => e instanceof PluginError && /no trigger acts on time_set/.test(e.message),
  )
})

test('the status line gives the clock text from engine time', (t) => {
  const engine = owlEngine(t, (r, p) => r.setClock(p, (time) => `turn ${Math.floor(time / 600)}`), 8400)

  assert.equal(engine.statusLine().clock, 'turn 14')
})

test('the status line gives the time and the units for the time editor', (t) => {
  const status = owlEngine(t, () => {}, 8400).statusLine()

  assert.equal(status.time, 8400)
  assert.deepEqual(status.time_units.map((u) => [u.key, u.label, u.plural, u.seconds]), [
    ['round', 'round', 'rounds', 10], ['turn', 'dungeon turn', 'dungeon turns', 600], ['day', 'day', 'days', 86400],
  ])
})
