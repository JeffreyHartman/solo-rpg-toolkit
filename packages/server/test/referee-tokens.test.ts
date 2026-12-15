/**
 * Tests for the Referee tools `token` and `ose-start_fight`, run through the scripted Referee. Ported from
 * `tests/test_harness_referee_tokens.py`.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Combat } from '../src/combat.ts'
import type { Engine } from '../src/engine.ts'
import type { RefereeEvent, ToolResultEvent } from '../src/referee/events.ts'
import { Call, ScriptedReferee, type Step } from '../src/referee/scripted.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { Token } from '../src/state.ts'
import { makeCampaign, NO_WANDERING_PLUGINS, reopen, tempFolder, one } from './fixtures.ts'

const TOKEN = 'mcp__engine__token'
const PLACE = { change: 'place', kind: 'monster', ref: 'goblin', label: '3 goblins', area: 'hall', reason: 'Goblins guard the hall.' }

/** `open_engine(make_campaign(...))` of `harness_fixtures.py`: OSE with no wandering checks, the party at the gate. */
function engineAtGate(t: TestContext, rolls: number[] = []): Engine {
  return reopen(makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['ose'] }), new ScriptedDice(rolls), NO_WANDERING_PLUGINS)
}

async function runTurn(engine: Engine, ...steps: Step[]): Promise<ToolResultEvent[]> {
  const referee = new ScriptedReferee(engine, engine.paths, [steps])
  const events: RefereeEvent[] = []
  for await (const event of referee.turn('Go on.')) events.push(event)
  return events.filter((e): e is ToolResultEvent => e.type === 'tool_result')
}

function monsters(engine: Engine): Token[] {
  return engine.state().maps['level-1']!.tokens.filter((t) => t.kind !== 'party')
}

function tokenOf(result: ToolResultEvent): Token {
  return (result.output as { token: Token }).token
}

test('a scripted referee places moves and removes a token', async (t) => {
  const engine = engineAtGate(t)

  const placed = one(await runTurn(engine, Call(TOKEN, PLACE)))
  const tokenId = tokenOf(placed).id
  const moved = one(await runTurn(engine, Call(TOKEN, { change: 'move', id: tokenId, area: 'crypt', reason: 'r' })))
  const afterMove = monsters(engine)
  const removed = one(await runTurn(engine, Call(TOKEN, { change: 'remove', id: tokenId, reason: 'r' })))

  assert.ok(placed.ok && moved.ok && removed.ok)
  assert.deepEqual(afterMove.map((m) => m.area), ['crypt'])
  assert.deepEqual(monsters(engine), [])
})

test('the engine refuses each token call with no reason', async (t) => {
  const engine = engineAtGate(t)
  const placed = one(await runTurn(engine, Call(TOKEN, PLACE)))
  const tokenId = tokenOf(placed).id

  const results = await runTurn(
    engine,
    Call(TOKEN, { ...PLACE, reason: '' }),
    Call(TOKEN, { change: 'move', id: tokenId, area: 'crypt' }),
    Call(TOKEN, { change: 'remove', id: tokenId, reason: ' ' }),
  )

  assert.deepEqual(results.map((r) => r.ok), [false, false, false])
  assert.ok(results.every((r) => r.error!.includes('reason')))
  assert.deepEqual(monsters(engine).map((m) => m.area), ['hall'])
})

test('a token that leaves the area of the party is shown with its new area', async (t) => {
  const engine = engineAtGate(t)
  const placed = one(await runTurn(engine, Call(TOKEN, { ...PLACE, area: 'gate' })))

  const moved = one(await runTurn(engine, Call(TOKEN, { change: 'move', id: tokenOf(placed).id, area: 'hall', reason: 'r' })))

  assert.equal((moved.output as { shown: unknown }).shown, true)
  assert.equal(tokenOf(moved).area, 'hall')
})

test('the referee starts a fight against a token it placed', async (t) => {
  const engine = engineAtGate(t, [4, 3, 2, 5, 2])
  engine.act({ type: 'move', to: 'hall' })
  const placed = one(await runTurn(engine, Call(TOKEN, PLACE)))

  const fight = one(await runTurn(engine, Call('mcp__engine__ose-start_fight', { tokens: [tokenOf(placed).id], reason: 'The goblins charge.' })))

  assert.ok(fight.ok, fight.error)
  assert.deepEqual((engine.state().combat as Combat).rows.map((r) => r.name), ['goblin', 'goblin', 'goblin'])
})
