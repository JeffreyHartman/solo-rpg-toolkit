/**
 * Tests for the setting `mythic.interpretation` and the Mythic Referee guide (#194): which player-started Mythic
 * procedures wake the Referee, and when the guide holds the fate check line.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import type { RefereeEvent, ToolResultEvent } from '../src/referee/events.ts'
import { Call, ScriptedReferee } from '../src/referee/scripted.ts'
import { ScriptedDice } from '../src/rng.ts'
import { WAKE, type Event } from '../src/state.ts'
import { makeCampaign, one, reopen, tempFolder } from './fixtures.ts'

function mythicEngine(t: TestContext, rolls: number[], interpretation: string | null = null, plugins = ['fake', 'mythic']): Engine {
  const root = makeCampaign(join(tempFolder(t), 'mythic'), { plugins })
  const engine = reopen(root, new ScriptedDice(rolls))
  if (interpretation !== null) engine.changeSetting('mythic', 'interpretation', interpretation)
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
  const engine = mythicEngine(t, [30])

  assert.deepEqual(wakes(fateCheck(engine)), [])
  assert.deepEqual(engine.unseenDigest().referee!.split('\n').slice(1), [
    '- Fate check: Is the gate open? (50/50, chaos factor 5): d100 30 vs 50. Yes.',
  ])
})

test('with referee interpretation, a random event wakes the referee', (t) => {
  const engine = mythicEngine(t, [40, 1, 100], 'referee')

  const events = engine.act({ type: 'procedure', name: 'mythic.random_event', inputs: { table: 'actions' } })

  assert.equal(wakes(events).length, 1)
  assert.equal(wakes(events)[0]!.reason, 'interpret the Mythic result: Random event: NPC Action. Actions: Abandon / Around.')
})

function startScene(engine: Engine): Event[] {
  return engine.act({ type: 'procedure', name: 'mythic.start_scene', inputs: { expected: '' } })
}

test('with referee interpretation, an altered or interrupted scene wakes the referee and an expected one does not', (t) => {
  assert.equal(wakes(startScene(mythicEngine(t, [3, 2], 'referee'))).length, 1)
  assert.equal(wakes(startScene(mythicEngine(t, [4, 40, 1, 100], 'referee'))).length, 1)
  assert.deepEqual(wakes(startScene(mythicEngine(t, [6], 'referee'))), [])
})

test('with player interpretation, a scene interrupted by a random event wakes no one', (t) => {
  assert.deepEqual(wakes(startScene(mythicEngine(t, [4, 40, 1, 100]))), [])
})

test('with referee interpretation, a fate check on doubles wakes the referee for its random event', (t) => {
  const engine = mythicEngine(t, [44, 40, 1, 100], 'referee')

  assert.equal(wakes(fateCheck(engine)).length, 1)
  assert.deepEqual(wakes(fateCheck(mythicEngine(t, [30], 'referee'))), [])
})

test('the player ending a scene wakes the referee under player interpretation', (t) => {
  const engine = mythicEngine(t, [], 'player')

  const events = engine.act({ type: 'procedure', name: 'mythic.end_scene', inputs: {} })

  assert.equal(wakes(events).length, 1)
})

test('a random event that the referee starts holds no wake, since the referee reads it in its own turn', async (t) => {
  const engine = mythicEngine(t, [40, 1, 100], 'referee')
  const referee = new ScriptedReferee(engine, engine.paths, [[Call('mcp__engine__mythic-random_event', { table: 'actions' })]])
  const seen: RefereeEvent[] = []
  for await (const event of referee.turn('Go on.')) seen.push(event)

  const result = one(seen.filter((e): e is ToolResultEvent => e.type === 'tool_result'))
  assert.ok(!JSON.stringify(result).includes('The Referee must answer'), JSON.stringify(result))
  assert.ok(JSON.stringify(result).includes('NPC Action'))
})

test('the referee guide holds the fate check line only when mythic is loaded', (t) => {
  const fateLine = (engine: Engine) => engine.refereeGuides().some((g) => g.includes('ask a fate check'))

  assert.ok(fateLine(mythicEngine(t, [])))
  assert.ok(!fateLine(mythicEngine(t, [], null, ['fake'])))
})
