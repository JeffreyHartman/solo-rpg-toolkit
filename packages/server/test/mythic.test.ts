/**
 * Tests for the Mythic module (#190): the chaos factor in `state.mythic`, and the fate check by the fate chart and by
 * the 2d10 fate check, with scripted dice. Expected answers come from the Mythic 2e Fate Chart and Fate Check tables.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { ActorError, IllegalActionError } from '../src/errors.ts'
import { buildRegistry, REFEREE } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import { rulePage } from '../src/rulebook.ts'
import type { RefereeEvent, ToolResultEvent } from '../src/referee/events.ts'
import { Call, ScriptedReferee } from '../src/referee/scripted.ts'
import type { Event } from '../src/state.ts'
import { BUILTIN_PLUGINS, makeCampaign, one, reopen, tempFolder } from './fixtures.ts'

/** An engine on a campaign of the fake ruleset and Mythic, with the scripted dice `rolls` and `chaos` as its chaos factor. */
function mythicEngine(t: TestContext, rolls: number[] = [], chaos?: number, plugins = ['fake', 'mythic']): Engine {
  const changes = chaos === undefined ? {} : { mythic: { chaos_factor: chaos } }
  const root = makeCampaign(join(tempFolder(t), 'mythic'), { plugins, changes })
  return reopen(root, new ScriptedDice(rolls))
}

/** The fate card of a fate check. Doubles within the chaos factor also roll a random event, which takes `EVENT` dice. */
function fateCheck(engine: Engine, odds: string, question = 'Is the door locked?'): Event {
  const events = engine.act({ type: 'procedure', name: 'mythic.fate_check', inputs: { question, odds } })
  return one(events.filter((e) => e.procedure === 'mythic.fate_check'))
}

const EVENT = [21, 1, 1]

test('a new campaign with mythic starts with chaos factor 5', (t) => {
  const engine = mythicEngine(t)

  assert.equal((engine.state().mythic as { chaos_factor: number }).chaos_factor, 5)
})

test('a campaign with ose and mythic opens', (t) => {
  const engine = mythicEngine(t, [], undefined, ['ose', 'mythic'])

  assert.equal((engine.state().mythic as { chaos_factor: number }).chaos_factor, 5)
})

test('the fate chart answers 50/50 at chaos 5 by the book: 1-10, 11-50, 51-90, 91-100', (t) => {
  const engine = mythicEngine(t, [10, 11, ...EVENT, 50, 51, 90, 91, 100])

  const answers = [10, 11, 50, 51, 90, 91, 100].map(() => fateCheck(engine, '50_50').outcome)

  assert.deepEqual(answers, ['exceptional_yes', 'yes', 'yes', 'no', 'no', 'exceptional_no', 'exceptional_no'])
})

test('an X on the fate chart gives no exceptional yes: impossible at chaos 1 is X 1 81', (t) => {
  const engine = mythicEngine(t, [1, 2, 80, 81], 1)

  const answers = [1, 2, 80, 81].map(() => fateCheck(engine, 'impossible').outcome)

  assert.deepEqual(answers, ['yes', 'no', 'no', 'exceptional_no'])
})

test('an X on the fate chart gives no exceptional no: certain at chaos 9 is 20 99 X', (t) => {
  const engine = mythicEngine(t, [20, 21, 99, ...EVENT, 100], 9)

  const answers = [20, 21, 99, 100].map(() => fateCheck(engine, 'certain').outcome)

  assert.deepEqual(answers, ['exceptional_yes', 'yes', 'yes', 'no'])
})

test('a fate chart card shows the d100 roll against the yes chance of the odds and the chaos factor', (t) => {
  const engine = mythicEngine(t, [37], 6)

  const card = fateCheck(engine, 'likely', 'Is the guard asleep?')

  assert.equal(card.procedure, 'mythic.fate_check')
  assert.equal(card.dice, 'd100')
  assert.deepEqual(card.rolls, [37])
  assert.equal(card.total, 37)
  assert.deepEqual(card.target, { value: 75, compare: '<=' })
  assert.equal(card.text, 'Fate check: Is the guard asleep? (Likely, chaos factor 6): d100 37 vs 75. Yes.')
  assert.deepEqual((card.cite as { rule: string }).rule, 'mythic.fate_chart')
})

test('each of the four fate answers carries the tone mixed', (t) => {
  const engine = mythicEngine(t, [10, 11, ...EVENT, 51, 91])

  const tones = [10, 11, 51, 91].map(() => fateCheck(engine, '50_50').tone)

  assert.deepEqual(tones, ['mixed', 'mixed', 'mixed', 'mixed'])
})

test('a fate check refuses odds that are not on the fate chart', (t) => {
  const engine = mythicEngine(t)

  assert.throws(() => fateCheck(engine, 'maybe'), IllegalActionError)
})

/** An engine as `mythicEngine` gives, with the setting `mythic.fate_method` set to the 2d10 fate check. */
test('the odds input names each fate chart row by its label, from Certain to Impossible', (t) => {
  const input = mythicEngine(t).procedureMenu().find((p) => p.name === 'mythic.fate_check')!.inputs.find((i) => i.name === 'odds')!

  assert.deepEqual(input.choices!.map((c) => input.labels![c as string]), [
    'Certain', 'Nearly certain', 'Very likely', 'Likely', '50/50', 'Unlikely', 'Very unlikely', 'Nearly impossible', 'Impossible',
  ])
})

function checkEngine(t: TestContext, rolls: number[], chaos?: number): Engine {
  const engine = mythicEngine(t, rolls, chaos)
  engine.changeSetting('mythic', 'fate_method', 'check')
  return engine
}

test('the 2d10 fate check reads the book example: 3 and 3, nearly impossible at chaos 6, is 3, an exceptional no', (t) => {
  const engine = checkEngine(t, [3, 3, ...EVENT], 6)

  const card = fateCheck(engine, 'nearly_impossible', 'Does the bridge look stable?')

  assert.equal(card.outcome, 'exceptional_no')
  assert.equal(card.dice, '2d10')
  assert.deepEqual(card.rolls, [3, 3])
  assert.equal(card.total, 3)
  assert.equal(card.text, 'Fate check: Does the bridge look stable? (Nearly impossible, chaos factor 6): 2d10 3 + 3 -3 = 3. Exceptional no.')
  assert.equal((card.cite as { rule: string }).rule, 'mythic.fate_check')
})

test('the 2d10 fate check at 50/50 and chaos 5: 18-20 exceptional yes, 11 or more yes, 10 or less no, 2-4 exceptional no', (t) => {
  const pairs = [[9, 9], [10, 10], [5, 6], [5, 5], [2, 2], [1, 1]]
  const engine = checkEngine(t, pairs.flatMap((pair) => (pair[0] === pair[1] && pair[0]! <= 5 ? [...pair, ...EVENT] : pair)))

  const answers = pairs.map(() => fateCheck(engine, '50_50').outcome)

  assert.deepEqual(answers, ['exceptional_yes', 'exceptional_yes', 'yes', 'no', 'exceptional_no', 'exceptional_no'])
})

test('a modified 2d10 total past 20 is a plain yes, and one under 2 a plain no', (t) => {
  const high = checkEngine(t, [6, 6, ...EVENT], 9)
  const low = checkEngine(t, [2, 2], 1)

  assert.equal(fateCheck(high, 'certain').outcome, 'yes')
  assert.equal(fateCheck(low, 'impossible').outcome, 'no')
})

test('the player sets the chaos factor, and the card shows the old and the new value', (t) => {
  const engine = mythicEngine(t)

  const card = one(engine.act({ type: 'mythic.set_chaos', value: 7 }))

  assert.equal((engine.state().mythic as { chaos_factor: number }).chaos_factor, 7)
  assert.equal(card.text, 'Chaos factor 5 → 7.')
  assert.equal(card.tone, 'mixed')
})

test('the chaos factor stays from 1 to 9', (t) => {
  const engine = mythicEngine(t)

  for (const value of [0, 10, 2.5, '6']) {
    assert.throws(() => engine.act({ type: 'mythic.set_chaos', value }), IllegalActionError, String(value))
  }
  assert.equal((engine.state().mythic as { chaos_factor: number }).chaos_factor, 5)
})

test('only the player sets the chaos factor by hand', (t) => {
  const engine = mythicEngine(t)

  assert.throws(() => engine.act({ type: 'mythic.set_chaos', value: 3 }, REFEREE), ActorError)
})

test('the fate check reads the chaos factor that the player set', (t) => {
  const engine = mythicEngine(t, [60])
  engine.act({ type: 'mythic.set_chaos', value: 7 })

  const card = fateCheck(engine, '50_50')

  assert.equal(card.outcome, 'yes')
  assert.deepEqual(card.target, { value: 75, compare: '<=' })
})

async function refereeCalls(engine: Engine, input: Record<string, unknown>): Promise<ToolResultEvent> {
  const referee = new ScriptedReferee(engine, engine.paths, [[Call('mcp__engine__mythic-fate_check', input)]])
  const events: RefereeEvent[] = []
  for await (const event of referee.turn('Go on.')) events.push(event)
  return one(events.filter((e): e is ToolResultEvent => e.type === 'tool_result'))
}

test('the referee calls mythic-fate_check, and at the default confirm level Auto it rolls at once', async (t) => {
  const engine = mythicEngine(t, [37])

  const result = await refereeCalls(engine, { question: 'Is the inn full?', odds: 'likely', reason: 'the party seeks a room' })

  assert.ok(result.ok, result.error)
  const card = one(result.events.filter((e) => e.type === 'mechanics'))
  assert.equal(card.outcome, 'yes')
  assert.equal(card.question, 'Is the inn full?')
  assert.equal(engine.confirmLevel('mythic.fate_check'), 'auto')
})

test('a referee fate check at the confirm level Confirm waits as a proposal for the player', async (t) => {
  const engine = mythicEngine(t, [37])
  engine.changeSetting('confirm', 'mythic.fate_check', 'confirm')

  const result = await refereeCalls(engine, { question: 'Is the inn full?', odds: 'likely', reason: 'the party seeks a room' })

  assert.ok(result.ok, result.error)
  assert.deepEqual(result.events.map((e) => e.type), ['proposal'])
  const answered = engine.act({ type: 'answer_proposal', id: 'p1', answer: 'confirm' })
  assert.equal(one(answered.filter((e) => e.type === 'mechanics')).outcome, 'yes')
})

test('the referee fate check tool refuses odds that are not on the fate chart', async (t) => {
  const engine = mythicEngine(t)

  const result = await refereeCalls(engine, { question: 'Is it raining?', odds: 'maybe' })

  assert.equal(result.ok, false)
})

test('mythic works with the fake ruleset and reads no ose facts', (t) => {
  const engine = mythicEngine(t, [5], 3, ['fake', 'mythic'])

  assert.equal(fateCheck(engine, 'very_likely').outcome, 'exceptional_yes')
})

test('a fate chart card citation opens its bundled rule page with no rules library', (t) => {
  const engine = mythicEngine(t, [37])

  const page = engine.rulePage((fateCheck(engine, 'likely').cite as { rule: string }).rule)

  assert.match(page.text ?? '', /^## The Fate Chart\n/)
  assert.match(page.text ?? '', /Exceptional Yes/)
  assert.ok(!('message' in page))
})

test('every mythic rule opens the section of its heading from the bundled text, with no rules library', () => {
  const rules = buildRegistry(['mythic'], BUILTIN_PLUGINS).rules
  const keys = Object.keys(rules).filter((key) => key.startsWith('mythic.'))

  assert.ok(keys.length >= 3, `only ${keys.length} mythic rules`)
  for (const key of keys) {
    const page = rulePage(rules, key, null)
    assert.ok(page.text?.match(/^#+ (.*)\n/)?.[1] === rules[key]!.heading, `${key}: ${page.text?.slice(0, 80) ?? page.message}`)
  }
})
