/**
 * Tests for the setting `mythic.interpretation` and the Mythic Referee guide (#194): which player-started Mythic
 * procedures wake the Referee, and when the guide holds the fate check line.
 */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { Call } from '../src/referee/scripted.ts'
import { WAKE, type Event } from '../src/state.ts'
import { mythicEngine, one, refereeTurn } from './fixtures.ts'

/** `mythicEngine` with the setting `mythic.interpretation`, after the Referee has seen every event so far. */
function interpretingEngine(t: TestContext, rolls: number[], interpretation?: string): Engine {
  const engine = mythicEngine(t, rolls, { interpretation })
  engine.moveCursor()
  return engine
}

function wakes(events: Event[]): Event[] {
  return events.filter((e) => e.type === WAKE)
}

function fateCheck(engine: Engine): Event[] {
  return engine.act({ type: 'procedure', name: 'mythic.fate_check', inputs: { question: 'Is the gate open?', odds: '50_50' } })
}

test('with player interpretation, a fate check starts no referee turn and its card is in the next digest', (t) => {
  const engine = interpretingEngine(t, [30])

  assert.deepEqual(wakes(fateCheck(engine)), [])
  assert.deepEqual(engine.unseenDigest().referee!.split('\n').slice(1), [
    '- Fate check: Is the gate open? (50/50, chaos factor 5): d100 30 vs 50. Yes.',
  ])
})

test('with referee interpretation, a random event wakes the referee', (t) => {
  const engine = interpretingEngine(t, [40, 1, 100], 'referee')

  const events = engine.act({ type: 'procedure', name: 'mythic.random_event', inputs: { table: 'actions' } })

  assert.equal(wakes(events).length, 1)
  assert.equal(wakes(events)[0]!.reason, 'interpret the Mythic result: Random event: NPC Action. Actions: Abandon / Around.')
})

function startScene(engine: Engine): Event[] {
  return engine.act({ type: 'procedure', name: 'mythic.start_scene', inputs: { expected: '' } })
}

test('with referee interpretation, an altered or interrupted scene wakes the referee and an expected one does not', (t) => {
  assert.equal(wakes(startScene(interpretingEngine(t, [3, 2], 'referee'))).length, 1)
  assert.equal(wakes(startScene(interpretingEngine(t, [4, 40, 1, 100], 'referee'))).length, 1)
  assert.deepEqual(wakes(startScene(interpretingEngine(t, [6], 'referee'))), [])
})

test('with player interpretation, a scene interrupted by a random event wakes no one', (t) => {
  assert.deepEqual(wakes(startScene(interpretingEngine(t, [4, 40, 1, 100]))), [])
})

test('with referee interpretation, a fate check on doubles wakes the referee for its random event', (t) => {
  const engine = interpretingEngine(t, [44, 40, 1, 100], 'referee')

  assert.equal(wakes(fateCheck(engine)).length, 1)
  assert.deepEqual(wakes(fateCheck(interpretingEngine(t, [30], 'referee'))), [])
})

test('the player ending a scene wakes the referee under player interpretation', (t) => {
  const engine = interpretingEngine(t, [], 'player')

  const events = engine.act({ type: 'procedure', name: 'mythic.end_scene', inputs: {} })

  assert.equal(wakes(events).length, 1)
})

test('a random event that the referee starts holds no wake, since the referee reads it in its own turn', async (t) => {
  const engine = interpretingEngine(t, [40, 1, 100], 'referee')

  const result = one(await refereeTurn(engine, Call('mcp__engine__mythic-random_event', { table: 'actions' })))
  assert.ok(!JSON.stringify(result).includes('The Referee must answer'), JSON.stringify(result))
  assert.ok(JSON.stringify(result).includes('NPC Action'))
})

test('the referee guide holds the fate check line only when mythic is loaded', (t) => {
  const fateLine = (engine: Engine) => engine.refereeGuides().some((g) => g.includes('ask a fate check'))

  assert.ok(fateLine(interpretingEngine(t, [])))
  assert.ok(!fateLine(mythicEngine(t, [], { plugins: ['fake'] })))
})
