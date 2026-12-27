/** Tests for the services of a settlement in OSE through `Engine.act`: the rest at an inn (#227) and the visit to a temple (#229). */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import type { MapData } from '../src/mapstate.ts'
import { pyCopy } from '../src/python.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { Event, GameMap } from '../src/state.ts'
import { goblinFight, HAND_MADE_MAP, makeCampaign, one, reopen, tempFolder, type CampaignOptions, type NewMember } from './fixtures.ts'

/** The map of the party in the gate, with a feature of `kind` in the hall. */
function mapWith(kind: string): GameMap {
  const map = pyCopy(HAND_MADE_MAP)
  map.areas.hall!.features = [{ label: 'The Fox', at: [5, 5], kind }]
  return map
}
const settlementWith = (kind: string): MapData => ({ ...mapWith(kind), settlement: true, stocker: null })

const hurt = (name: string, value: number, max: number, more: Partial<NewMember> = {}): NewMember => ({ name, hp: { value, max }, ...more })

/** An engine with the shipped OSE ruleset, wandering checks included, on a settlement with an inn and the dice `rolls`. */
function townEngine(t: TestContext, rolls: number[], options: CampaignOptions = {}): Engine {
  return reopen(makeCampaign(join(tempFolder(t), 'c'), { plugins: ['ose'], mapData: settlementWith('inn'), ...options }), new ScriptedDice(rolls))
}

const rest = (engine: Engine, until_healed: boolean) => engine.act({ type: 'ose.rest_days', until_healed })
const cardOf = (events: Event[]) => one(events.filter((e) => e.type === 'mechanics')) as Event & { cite: { rule: string }; detail: string }
const hitPoints = (engine: Engine) => engine.state().party.members.map((m) => m.hp!.value)
const offers = (engine: Engine) =>
  engine.availableActions().filter((a) => a.command.type === 'ose.rest_days').map((a) => [a.label, a.command.until_healed])

test('a day of rest heals each hurt living member by the roll, not above the maximum', (t) => {
  const party = [hurt('Brannoc', 1, 8), hurt('Ysolde', 5, 6), hurt('Wren', 4, 4), hurt('Odo', 0, 5, { conditions: ['dead'] })]
  const engine = townEngine(t, [2, 3], { party })

  const events = rest(engine, false)

  assert.deepEqual(hitPoints(engine), [3, 6, 4, 0])
  assert.equal(engine.statusLine().clock, 'Day 2, turn 1')
  const card = cardOf(events)
  assert.equal(card.text, 'The party rests for 1 day. HP: Brannoc 1 to 3, Ysolde 5 to 6.')
  assert.equal(card.detail, '1d3 for each day: Brannoc 2; Ysolde 3')
  assert.equal(card.cite.rule, 'ose.natural_healing')
})

test('a rest until healed ends with the last hurt member, and a healed member rolls no more', (t) => {
  const engine = townEngine(t, [1, 2, 3, 2, 1], { party: [hurt('Brannoc', 1, 5), hurt('Ysolde', 1, 6)] })

  const events = rest(engine, true)

  assert.deepEqual(hitPoints(engine), [5, 6])
  assert.equal(engine.statusLine().clock, 'Day 4, turn 1')
  const card = cardOf(events)
  assert.equal(card.text, 'The party rests for 3 days. HP: Brannoc 1 to 5, Ysolde 1 to 6.')
  assert.equal(card.detail, '1d3 for each day: Brannoc 1, 3; Ysolde 2, 2, 1')
})

test('a rest until healed stops after 30 days', (t) => {
  const engine = townEngine(t, Array<number>(30).fill(1), { party: [hurt('Brannoc', 1, 40)] })

  rest(engine, true)

  assert.deepEqual(hitPoints(engine), [31])
  assert.equal(engine.statusLine().clock, 'Day 31, turn 1')
})

test('a rest burns the lights down and brings no wandering check, no warning and no Referee turn', (t) => {
  const engine = townEngine(t, [])

  const events = rest(engine, false) // ScriptedDice runs out if a check rolls

  assert.deepEqual(events.map((e) => e.type), ['mechanics', 'time_passed', 'light_out'])
  assert.equal(cardOf(events).text, 'The party rests for 1 day. Nobody is hurt.')
})

const REFUSED: [where: string, options: CampaignOptions, message: RegExp][] = [
  ['on a settlement with no inn', { mapData: settlementWith('shop') }, /no inn is open here/],
  ['on a dungeon map that has an inn', { mapData: mapWith('inn') }, /no inn is open here/],
  ['in a fight', { changes: { combat: goblinFight('level-1') } }, /during a fight/],
]
for (const [where, options, message] of REFUSED) {
  test(`the inn is closed ${where}`, (t) => {
    const engine = townEngine(t, [], { party: [hurt('Brannoc', 1, 8)], ...options })

    for (const until_healed of [false, true]) assert.throws(() => rest(engine, until_healed), message)
    assert.deepEqual(offers(engine), [])
  })
}

test('a rest until healed is offered and allowed only while a living member is hurt', (t) => {
  const engine = townEngine(t, [3], { party: [hurt('Brannoc', 6, 8), hurt('Odo', 0, 5, { conditions: ['dead'] })] })
  assert.deepEqual(offers(engine), [['Rest for a day', false], ['Rest until healed', true]])

  rest(engine, true)

  assert.deepEqual(offers(engine), [['Rest for a day', false]])
  assert.throws(() => rest(engine, true), /nobody in the party is hurt/)
})

test('the action bar offers Search, Listen and Rest on a dungeon map and not on a settlement', (t) => {
  const engine = townEngine(t, [], { mapData: mapWith('inn') })
  const dungeonTurns = () => engine.availableActions().filter((a) => a.command.type === 'procedure').map((a) => a.command.name)
  assert.deepEqual(dungeonTurns(), ['ose.search', 'ose.listen', 'ose.rest'])

  engine.act({ type: 'set_map', change: 'settlement', settlement: true, reason: 'the keep is safe' }, 'referee')

  assert.deepEqual(dungeonTurns(), [])
})

const VISIT = { type: 'ose.visit_temple' }
const templeOffers = (engine: Engine) => engine.availableActions().filter((a) => a.command.type === VISIT.type).map((a) => a.label)

test('a visit to the temple of a settlement names it and wakes the Referee', (t) => {
  const engine = townEngine(t, [], { mapData: settlementWith('temple') })
  assert.deepEqual(templeOffers(engine), ['Visit the temple'])

  const events = engine.act(VISIT)

  assert.deepEqual(events.map((e) => e.type), ['ose.temple_visited', 'wake'])
  assert.equal(events[0]!.text, 'The party goes to The Fox.')
})

for (const [where, options, message] of [
  ['on a settlement with no temple', { mapData: settlementWith('inn') }, /no temple is open here/],
  ['on a dungeon map that has a temple', { mapData: mapWith('temple') }, /no temple is open here/],
  ['in a fight', { mapData: settlementWith('temple'), changes: { combat: goblinFight('level-1') } }, /during a fight/],
] as [string, CampaignOptions, RegExp][]) {
  test(`the temple is closed ${where}`, (t) => {
    const engine = townEngine(t, [], options)

    assert.throws(() => engine.act(VISIT), message)
    assert.deepEqual(templeOffers(engine), [])
  })
}
