/** Tests for the services of a settlement in OSE through `Engine.act`: the rest at an inn, the visit to a temple and the shop. */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { oseData } from '../../../plugins/ose/server/data.ts'
import { shopOf } from '../../../plugins/ose/server/shop-view.ts'
import type { Engine } from '../src/engine.ts'
import { PLAYER, REFEREE, type Actor } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { Event } from '../src/state.ts'
import { goblinFight, makeCampaign, mapWith, one, reopen, settlement, tempFolder, type CampaignOptions, type NewMember } from './fixtures.ts'

const settlementWith = (kind: string) => settlement(mapWith(kind))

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
  assert.deepEqual([card.procedure, card.cite.rule], ['ose.rest_days', 'ose.natural_healing'])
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

test('a rest at the inn puts the rest counter at 0', (t) => {
  const engine = townEngine(t, [], { changes: { ose: { turns_since_rest: 5, encounters: {} } } })

  rest(engine, false)

  assert.equal(oseData(engine.state()).turns_since_rest, 0)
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

/** An engine on a settlement with a shop, where Hob holds `gp` gold and 50 silver, and the party `partyGp` gold. */
function shopEngine(t: TestContext, gp: number, partyGp = 0, options: CampaignOptions = {}): Engine {
  const party = [hurt('Hob', 4, 4, { coins: { gp, sp: 50 } }), hurt('Odo', 0, 5, { coins: { gp: 100 }, conditions: ['dead'] })]
  const engine = townEngine(t, [], { mapData: settlementWith('shop'), party, ...options })
  engine.act({ type: 'set_field', who: 'party', field: 'coins', part: 'gp', value: partyGp })
  return engine
}

const buy = (engine: Engine, item: string, quantity = 1, buyer = 'c1', actor: Actor = PLAYER) =>
  engine.act({ type: 'ose.buy', item, quantity, buyer }, actor)
const gold = (engine: Engine) => {
  const { party } = engine.state()
  return { buyer: party.members[0]!.coins!.gp, party: party.coins!.gp }
}
const carried = (engine: Engine) => (engine.state().items ?? []).map(({ id: _, ...item }) => item)
const shopRows = (engine: Engine) => shopOf(engine.playerState())

test('a purchase takes the price from the buyer, adds the item of the equipment list and shows one card', (t) => {
  const engine = shopEngine(t, 30)

  const events = buy(engine, 'Sword')

  assert.deepEqual(gold(engine), { buyer: 20, party: 0 })
  assert.deepEqual(carried(engine), [{ name: 'Sword', quantity: 1, carrier: 'c1', kind: 'weapon', data: { damage: '1d8', equipped: true } }])
  assert.deepEqual(events.map((e) => e.type), ['mechanics'])
  assert.equal(cardOf(events).text, 'Hob buys 1 × sword for 10 gp. Hob equips it.')
  assert.equal(cardOf(events).cite.rule, 'ose.buying_equipment')
})

const PACKS: [item: string, quantity: number, count: number, paid: number, text: string][] = [
  ['Torch', 1, 6, 1, 'Hob buys 6 × torch for 1 gp.'],
  ['Torch', 2, 12, 2, 'Hob buys 12 × torch for 2 gp.'],
  ["Thieves' tools", 2, 2, 50, "Hob buys 2 × thieves' tools for 50 gp."],
]
for (const [item, quantity, count, paid, text] of PACKS) {
  test(`a purchase of ${quantity} x ${item} gives ${count} for ${paid} gp`, (t) => {
    const engine = shopEngine(t, 60)

    const events = buy(engine, item, quantity)

    assert.deepEqual(carried(engine).map((i) => [i.name, i.quantity]), [[item, count]])
    assert.equal(gold(engine).buyer, 60 - paid)
    assert.equal(cardOf(events).text, text)
  })
}

test('a member puts on or equips a bought item only when it uses no other of the kind', (t) => {
  const engine = shopEngine(t, 300)
  const shown = (item: string, quantity = 1) => cardOf(buy(engine, item, quantity)).text

  assert.equal(shown('Plate mail'), 'Hob buys 1 × plate mail for 60 gp. Hob wears it.')
  assert.equal(shown('Shield'), 'Hob buys 1 × shield for 10 gp. Hob wears it.')
  assert.equal(shown('Dagger', 3), 'Hob buys 3 × dagger for 9 gp. Hob equips one.')
  assert.equal(shown('Chainmail'), 'Hob buys 1 × chainmail for 40 gp.')
  assert.equal(shown('Sword'), 'Hob buys 1 × sword for 10 gp.')

  assert.deepEqual(carried(engine).filter((i) => i.data.worn || i.data.equipped).map((i) => i.name), ['Plate mail', 'Shield', 'Dagger'])
  assert.equal(engine.state().party.members[0]!.ac, 2)
})

test('the party pays the gold that the buyer lacks', (t) => {
  const engine = shopEngine(t, 4, 10)

  buy(engine, 'Sword')

  assert.deepEqual(gold(engine), { buyer: 0, party: 4 })
})

const NO_SALE: [why: string, item: string, quantity: number, buyer: string, message: RegExp][] = [
  ['that costs more than the gold at hand', 'Sword', 1, 'c1', /the price is 10 gp, and Hob and the party have 7 gp/],
  ['of an item that is not on the equipment list', 'Vorpal sword', 1, 'c1', /the shop does not sell 'Vorpal sword'/],
  ['of no items', 'Torch', 0, 'c1', /quantity of 1 or more/],
  ['by a dead buyer', 'Torch', 1, 'c2', /Odo is dead/],
]
for (const [why, item, quantity, buyer, message] of NO_SALE) {
  test(`a purchase ${why} is refused and changes nothing`, (t) => {
    const engine = shopEngine(t, 4, 3)
    const before = engine.state()

    assert.throws(() => buy(engine, item, quantity, buyer), message)

    assert.deepEqual(engine.state(), before)
  })
}

const SHUT: [where: string, options: CampaignOptions, message: RegExp][] = [
  ['on a settlement with no shop', { mapData: settlementWith('inn') }, /no shop is open here/],
  ['on a dungeon map that has a shop', { mapData: mapWith('shop') }, /no shop is open here/],
  ['in a fight', { changes: { combat: goblinFight('level-1') } }, /during a fight/],
]
for (const [where, options, message] of SHUT) {
  test(`the shop is closed ${where}`, (t) => {
    const engine = shopEngine(t, 30, 0, options)

    assert.throws(() => buy(engine, 'Torch'), message)
    assert.equal(shopRows(engine), undefined)
  })
}

test('the player gets the rows of the equipment list while the shop is open, and engine state does not keep them', (t) => {
  const engine = shopEngine(t, 30)

  const rows = shopRows(engine)!

  assert.deepEqual(rows.find((r) => r.name === 'Torch'), { name: 'Torch', kind: 'item', price: 1, count: 6 })
  assert.deepEqual(rows.find((r) => r.name === 'Sword'), { name: 'Sword', kind: 'weapon', data: { damage: '1d8' }, price: 10, count: 1 })
  assert.ok(!('shop' in (engine.state().ose as object)))
})

test('the Referee cannot buy', (t) => {
  assert.throws(() => buy(shopEngine(t, 30), 'Torch', 1, 'c1', REFEREE), /only the player can send 'ose.buy'/)
})
