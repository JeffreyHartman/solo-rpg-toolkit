/**
 * Tests for the Referee's `edit` tool: it changes a party member, a monster or the party gear. Ported from
 * `tests/test_harness_referee_edits.py`. The dice are scripted; a test that must not roll gets no dice, so any roll
 * fails it.
 *
 * OSE combat is #156, so the tests write a combat frame into the state for the monster. Not ported:
 *
 * The `monster_action` tests and the monster part of `the referee has no tool that rolls or takes a die result` are
 * #156.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { IllegalActionError } from '../src/errors.ts'
import type { RefereeEvent, ToolResultEvent } from '../src/referee/events.ts'
import { Call, ScriptedReferee, type Step } from '../src/referee/scripted.ts'
import { RefereeTools } from '../src/referee/tools.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { Member } from '../src/state.ts'
import type { LightSource } from '../src/light.ts'
import { basePrompt } from '../src/referee/sdk.ts'
import { ENGINE_TOOLS } from '../src/referee/tools.ts'
import { bareEngine, makeCampaign, NO_WANDERING_PLUGINS, reopen, tempFolder, type CampaignOptions } from './fixtures.ts'

const EDIT = 'mcp__engine__edit'
const BRANNOC: Member = { name: 'Brannoc', class: 'Fighter', level: 1, hp: { value: 6, max: 6 }, ac: 5, abilities: { STR: 14 }, saves: {} }

async function runTurn(engine: Engine, ...steps: Step[]): Promise<ToolResultEvent[]> {
  const referee = new ScriptedReferee(engine, engine.paths, [steps])
  const events: RefereeEvent[] = []
  for await (const event of referee.turn('Go on.')) events.push(event)
  return events.filter((e): e is ToolResultEvent => e.type === 'tool_result')
}

function oseEngine(t: TestContext, options: CampaignOptions = {}): Engine {
  return reopen(makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['ose'], ...options }), options.dice, NO_WANDERING_PLUGINS)
}

function burnOutTheTorch(engine: Engine): void {
  for (let i = 0; i < 6; i++) engine.act({ type: 'procedure', name: 'rest' })
  assert.deepEqual(engine.state().light, [])
}

test('the referee lights a torch for a character and the light burns', async (t) => {
  const engine = oseEngine(t)
  burnOutTheTorch(engine)

  const [result] = await runTurn(engine, Call(EDIT, {
    who: 'Brannoc', change: 'light', value: 'torch', reason: 'Brannoc found a torch in the sconce.',
  }))

  assert.ok(result!.ok, result!.error)
  assert.deepEqual(engine.state().light, [{ id: 'l1', source: 'torch', bearer: 'Brannoc', remaining: { value: 6, max: 6 } }])
  const events = engine.act({ type: 'procedure', name: 'rest' })
  assert.ok(!events.some((e) => e.type === 'darkness'))
  assert.equal((engine.state().light as LightSource[])[0]!.remaining.value, 5)
  assert.deepEqual(result!.events.map((e) => e.type), ['mechanics', 'light_requested', 'light_lit'])
})

/** The fight of `goblin_fight` in `tests/harness_fixtures.py`, against one goblin `m1`. */
function goblinFight(map: string) {
  return {
    map, round: 0, phase_label: 'party acts',
    rows: [{ id: 'm1', name: 'goblin', token: null, out: false, hp: { value: 4, max: 4 }, status: 'alive' }],
    plugins: {},
  }
}

test('the referee cannot light a torch for a monster', async (t) => {
  const engine = oseEngine(t, { party: [{ ...BRANNOC }], changes: { combat: goblinFight('level-1') } })
  const light = engine.state().light

  const [result] = await runTurn(engine, Call(EDIT, { who: 'm1', change: 'light', value: 'torch', reason: 'The goblin grabs a torch.' }))

  assert.equal(result!.ok, false)
  assert.ok(result!.error!.includes('party member'))
  assert.deepEqual(engine.state().light, light)
})

test('a light edit is refused when no plugin keeps the light', (t) => {
  const engine = bareEngine(t, { party: [{ ...BRANNOC }] })

  assert.throws(
    () => engine.act({ type: 'edit', who: 'Brannoc', change: 'light', value: 'torch', reason: 'Found one.' }),
    (e) => e instanceof IllegalActionError && e.message.includes('light'),
  )
})

function fighterEngine(t: TestContext, hp = 6, rolls: number[] = []): Engine {
  return oseEngine(t, { party: [{ ...BRANNOC, hp: { value: hp, max: 6 } }], dice: new ScriptedDice(rolls) })
}

test('each edit shows a mechanics card with what changed and the reason', async (t) => {
  const engine = fighterEngine(t)
  const edits = [
    ['add_item', 'rope', 'Brannoc gains rope'],
    ['remove_item', 'rope', 'Brannoc loses rope'],
    ['condition', 'poisoned', 'Brannoc is poisoned'],
    ['clear_condition', 'poisoned', 'Brannoc is no longer poisoned'],
    ['hp', '+0', 'Brannoc gains 0 HP'],
  ]

  const results = await runTurn(engine, ...edits.map(([change, value], n) => Call(EDIT, { who: 'Brannoc', change, value, reason: `Reason ${n}.` })))

  assert.equal(results.length, edits.length)
  results.forEach((result, n) => {
    assert.ok(result.ok, result.error ?? undefined)
    const card = result.events[0]!
    assert.equal(card.type, 'mechanics')
    assert.deepEqual([card.outcome_label, card.reason, (card.cite as { rule: string }).rule], ['Referee edit', `Reason ${n}.`, 'toolkit.edit'])
    assert.equal(card.text, `${edits[n]![2]!}. Reason: Reason ${n}.`)
  })
  assert.deepEqual(engine.state().party.members[0]!.items, [])
})

test('the referee edits the party gear and coins with who party', async (t) => {
  const engine = oseEngine(t)

  const results = await runTurn(
    engine,
    Call(EDIT, { who: 'party', change: 'add_item', value: 'rope', reason: 'Found in the hall.' }),
    Call(EDIT, { who: 'party', change: 'coins', value: '+30 gp', reason: 'A purse.' }),
  )

  assert.deepEqual(results.map((r) => r.ok), [true, true], results.map((r) => r.error).join(', '))
  assert.deepEqual(results.map((r) => r.events[0]!.type), ['mechanics', 'mechanics'])
  const party = engine.state().party
  assert.deepEqual(party.gear, [{ name: 'rope', quantity: 1 }])
  assert.equal(party.coins!.gp, 30)
})

test('an edit with no reason is refused and changes nothing', async (t) => {
  const engine = oseEngine(t)

  const [result] = await runTurn(engine, Call(EDIT, { who: 'Brannoc', change: 'add_item', value: 'rope', reason: ' ' }))

  assert.equal(result!.ok, false)
  assert.ok(!('items' in engine.state().party.members[0]!))
})

test('an hp change in dice is rolled with the engine dice and heals no higher than the maximum', async (t) => {
  const engine = fighterEngine(t, 3, [4])
  engine.act({ type: 'edit', who: 'Brannoc', change: 'hp', value: '+10', reason: 'Healed at the shrine.' })
  assert.deepEqual(engine.state().party.members[0]!.hp, { value: 6, max: 6 })

  const [result] = await runTurn(engine, Call(EDIT, { who: 'Brannoc', change: 'hp', value: '-1d6', reason: 'The ceiling falls on him.' }))

  const card = result!.events[0]!
  assert.deepEqual([card.dice, card.rolls, card.total], ['1d6', [4], 4])
  assert.deepEqual(engine.state().party.members[0]!.hp, { value: 2, max: 6 })
  assert.equal(result!.events[1]!.hp, 2)
})

test('an hp change for a member with no hit points is refused', (t) => {
  const engine = oseEngine(t)

  assert.throws(
    () => engine.act({ type: 'edit', who: 'Brannoc', change: 'hp', value: '+1', reason: 'A potion.' }),
    (e) => e instanceof IllegalActionError && e.message.includes('no hit points'),
  )
})

test('the referee has no tool that rolls or takes a die result', (t) => {
  const engine = oseEngine(t)
  const tools = new RefereeTools(engine, engine.paths)

  assert.deepEqual(tools.engineToolNames.filter((name) => name.includes('roll') || name.includes('dice')), [])
})

test('the base prompt and the engine tools name no plugin state', () => {
  const texts = [basePrompt('{referee}'), ...ENGINE_TOOLS.map((tool) => tool.description)]

  assert.deepEqual(texts.filter((text) => text.includes('plugins.ose') || text.includes('plugins.flextale')), [])
})
