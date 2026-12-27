/**
 * Tests for the Referee's `edit` tool, which changes a party member, a monster or the party's items and coins, and its
 * `ose-monster_action` tool, which takes a monster's turn. Ported from `tests/test_harness_referee_edits.py`. The dice are
 * scripted; a test that must not roll gets no dice, so any roll fails it.
 */
import type { LightSource } from '@solo-rpg/shared/protocol'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Combat } from '../src/combat.ts'
import type { Engine } from '../src/engine.ts'
import { ActorError, IllegalActionError } from '../src/errors.ts'
import { Call } from '../src/referee/scripted.ts'
import { RefereeTools } from '../src/referee/tools.ts'
import { pyDict } from '../src/python.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { Event } from '../src/state.ts'
import { basePrompt, systemPrompt } from '../src/referee/sdk.ts'
import { ENGINE_TOOLS } from '../src/referee/tools.ts'
import { bareEngine, type CampaignOptions, goblinFight, makeCampaign, type NewMember, NO_WANDERING_PLUGINS, one, refereeTurn, reopen, tempFolder } from './fixtures.ts'

const EDIT = 'mcp__engine__edit'
const BRANNOC: NewMember = { name: 'Brannoc', class: 'Fighter', level: 1, hp: { value: 6, max: 6 }, ac_modifier: 4, abilities: { STR: 14 } }

function oseEngine(t: TestContext, options: CampaignOptions = {}): Engine {
  return reopen(makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['ose'], ...options }), options.dice, NO_WANDERING_PLUGINS)
}

function burnOutTheTorch(engine: Engine): void {
  for (let i = 0; i < 6; i++) engine.act({ type: 'procedure', name: 'ose.rest' })
  assert.deepEqual(engine.state().light, [])
}

test('the referee corrects the light with a torch that burns already', async (t) => {
  const engine = oseEngine(t)
  burnOutTheTorch(engine)

  const result = one(await refereeTurn(engine, Call(EDIT, {
    who: 'c1', change: 'light', value: 'torch', correction: true, reason: 'Brannoc takes the burning torch from the sconce.',
  })))

  assert.ok(result.ok, result.error)
  assert.deepEqual(engine.state().light, [{ id: 'l1', source: 'torch', bearer: 'c1', remaining: { value: 3600, max: 3600 } }])
  const events = engine.act({ type: 'procedure', name: 'ose.rest' })
  assert.ok(!events.some((e) => e.type === 'ose.darkness'))
  assert.equal((engine.state().light as LightSource[])[0]!.remaining.value, 3000)
  assert.deepEqual(result.events.map((e) => e.type), ['mechanics', 'light_requested', 'light_lit'])
})

test('the state tool shows the id of each party member', async (t) => {
  const engine = oseEngine(t, { party: [{ ...BRANNOC }, { ...BRANNOC, name: 'Aldo' }] })

  const [, result] = await refereeTurn(
    engine, Call(EDIT, { who: 'c2', change: 'hp', value: '-1', reason: 'A dart.' }), Call('mcp__engine__state', {}),
  )

  const members = (result!.output as { state: { party: { members: { id: string; name: string }[] } } }).state.party.members
  assert.deepEqual(members.map((m) => [m.id, m.name]), [['c1', 'Brannoc'], ['c2', 'Aldo']])
})

test('an edit that names a member by name fails with each member and id', async (t) => {
  const engine = oseEngine(t, { party: [{ ...BRANNOC }, { ...BRANNOC, name: 'Aldo' }] })

  const result = one(await refereeTurn(engine, Call(EDIT, { who: 'Aldo', change: 'hp', value: '-1', reason: 'A dart.' })))

  assert.ok(!result.ok)
  assert.ok(result.error!.includes("'Aldo' is a name, not an id; name a member by id: c1 (Brannoc), c2 (Aldo)"), result.error)
})

test('the referee cannot light a torch for a monster', async (t) => {
  const engine = oseEngine(t, { party: [{ ...BRANNOC }], changes: { combat: goblinFight('level-1') } })
  const light = engine.state().light

  const result = one(await refereeTurn(engine, Call(EDIT, { who: 'm1', change: 'light', value: 'torch', reason: 'The goblin grabs a torch.' })))

  assert.equal(result.ok, false)
  assert.ok(result.error!.includes('party member'))
  assert.deepEqual(engine.state().light, light)
})

test('a light edit is refused when no plugin keeps the light', (t) => {
  const engine = bareEngine(t, { party: [{ ...BRANNOC }] })

  assert.throws(
    () => engine.act({ type: 'edit', who: 'c1', change: 'light', value: 'torch', reason: 'Found one.' }),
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
    ['remove_item', 'i1', 'Brannoc loses rope'],
    ['condition', 'poisoned', 'Brannoc is poisoned'],
    ['clear_condition', 'poisoned', 'Brannoc is no longer poisoned'],
    ['hp', '+0', 'Brannoc gains 0 HP'],
  ]

  const results = await refereeTurn(engine, ...edits.map(([change, value], n) => Call(EDIT, { who: 'c1', change, value, reason: `Reason ${n}.` })))

  assert.equal(results.length, edits.length)
  results.forEach((result, n) => {
    assert.ok(result.ok, result.error ?? undefined)
    const card = result.events[0]!
    assert.equal(card.type, 'mechanics')
    assert.deepEqual([card.outcome_label, card.reason, (card.cite as { rule: string }).rule], ['Referee edit', `Reason ${n}.`, 'toolkit.edit'])
    assert.equal(card.text, `${edits[n]![2]!}. Reason: Reason ${n}.`)
  })
  assert.deepEqual(engine.state().items, [])
})

test('the edit tool label names the member, the monster or the party, never a member id', (t) => {
  const engine = oseEngine(t, { party: [{ ...BRANNOC }], changes: { combat: goblinFight('level-1') } })
  const label = (who: string) => new RefereeTools(engine, engine.paths).label(EDIT, { who, change: 'hp', value: '-1', reason: 'r' })

  assert.deepEqual(['c1', 'm1', 'party', 'c9'].map(label), ['Changing Brannoc', 'Changing goblin m1', 'Changing the party', 'Changing c9'])
})

test('the referee edits the party items and coins with who party', async (t) => {
  const engine = oseEngine(t)

  const results = await refereeTurn(
    engine,
    Call(EDIT, { who: 'party', change: 'add_item', value: 'rope', reason: 'Found in the hall.' }),
    Call(EDIT, { who: 'party', change: 'coins', value: '+30 gp', reason: 'A purse.' }),
  )

  assert.deepEqual(results.map((r) => r.ok), [true, true], results.map((r) => r.error).join(', '))
  assert.deepEqual(results.map((r) => r.events[0]!.type), ['mechanics', 'mechanics'])
  const party = engine.state().party
  assert.deepEqual(engine.state().items!.map((i) => [i.name, i.carrier]), [['rope', 'party']])
  assert.equal(party.coins!.gp, 30)
})

test('an edit with no reason is refused and changes nothing', async (t) => {
  const engine = oseEngine(t)

  const result = one(await refereeTurn(engine, Call(EDIT, { who: 'c1', change: 'add_item', value: 'rope', reason: ' ' })))

  assert.equal(result.ok, false)
  assert.deepEqual(engine.state().items, [])
})

test('the referee adds a stack with quantity, and add_item and remove_item on a monster are refused', async (t) => {
  const engine = oseEngine(t, { party: [{ ...BRANNOC }], changes: { combat: goblinFight('level-1') } })

  const results = await refereeTurn(
    engine,
    Call(EDIT, { who: 'c1', change: 'add_item', value: 'arrows', quantity: 20, reason: 'A full quiver.' }),
    Call(EDIT, { who: 'm1', change: 'add_item', value: 'rope', reason: 'The goblin finds rope.' }),
    Call(EDIT, { who: 'm1', change: 'remove_item', value: 'i1', reason: 'The goblin drops it.' }),
  )

  assert.deepEqual(results.map((r) => r.ok), [true, false, false])
  assert.ok(results[1]!.error!.includes('a monster carries no items'), results[1]!.error)
  assert.ok(results[2]!.error!.includes('a monster carries no items'), results[2]!.error)
  assert.deepEqual(engine.state().items!.map((i) => [i.name, i.quantity, i.carrier]), [['arrows', 20, 'c1']])
})

test('the referee edits the coins of a member, and a coins edit on a monster is refused', async (t) => {
  const engine = oseEngine(t, { party: [{ ...BRANNOC }], changes: { combat: goblinFight('level-1') } })

  const results = await refereeTurn(
    engine,
    Call(EDIT, { who: 'c1', change: 'coins', value: '+20 gp', reason: 'His share of the hoard.' }),
    Call(EDIT, { who: 'c1', change: 'coins', value: '-5 gp', reason: 'A pickpocket in the market.' }),
    Call(EDIT, { who: 'm1', change: 'coins', value: '+1 gp', reason: 'The goblin finds a coin.' }),
  )

  assert.deepEqual(results.map((r) => r.ok), [true, true, false])
  assert.equal(engine.state().party.members[0]!.coins!.gp, 15)
  assert.equal(engine.state().party.coins!.gp, 0)
  assert.equal(results[1]!.events[1]!.text, 'Brannoc loses 5 gp.')
  assert.ok(results[2]!.error!.includes('a monster holds no coins'), results[2]!.error)
})

test('the referee adds to the XP of a member and takes from it, but never below 0', async (t) => {
  const engine = oseEngine(t, { party: [{ ...BRANNOC, xp: 30 }], changes: { combat: goblinFight('level-1') } })
  const xp = (value: string, who = 'c1') => Call(EDIT, { who, change: 'xp', value, reason: 'He talked the ogre round.' })

  const results = await refereeTurn(engine, xp('50'), xp('-10'), xp('-71'), xp('1d6'), xp('5', 'm1'))

  assert.deepEqual(results.map((r) => r.ok), [true, true, false, false, false])
  assert.equal(engine.state().party.members[0]!.xp, 70)
  assert.equal(results[0]!.events[0]!.text, 'Brannoc: XP 30 → 80. Reason: He talked the ogre round.')
  assert.ok(results[2]!.error!.includes('Brannoc has only 70 XP'), results[2]!.error)
})

test('an xp edit is refused with a ruleset that has no XP', (t) => {
  const engine = bareEngine(t, { party: [{ ...BRANNOC }] })

  assert.throws(
    () => engine.act({ type: 'edit', who: 'c1', change: 'xp', value: '5', reason: 'A good idea.' }, 'referee'),
    (e) => e instanceof IllegalActionError && e.message.includes("no field 'xp'"),
  )
})

test('an hp change in dice is rolled with the engine dice and heals no higher than the maximum', async (t) => {
  const engine = fighterEngine(t, 3, [4])
  engine.act({ type: 'edit', who: 'c1', change: 'hp', value: '+10', reason: 'Healed at the shrine.' })
  assert.deepEqual(engine.state().party.members[0]!.hp, { value: 6, max: 6 })

  const result = one(await refereeTurn(engine, Call(EDIT, { who: 'c1', change: 'hp', value: '-1d6', reason: 'The ceiling falls on him.' })))

  const card = result.events[0]!
  assert.deepEqual([card.dice, card.rolls, card.total], ['1d6', [4], 4])
  assert.deepEqual(engine.state().party.members[0]!.hp, { value: 2, max: 6 })
  assert.equal(result.events[1]!.hp, 2)
})

const members = (engine: Engine) => engine.state().party.members

test('max_hp sets the maximum, and the hit points drop to it only from above', async (t) => {
  const engine = fighterEngine(t, 3)

  const [raised, lowered] = await refereeTurn(
    engine,
    Call(EDIT, { who: 'c1', change: 'max_hp', value: '10', reason: 'The sheet was wrong.' }),
    Call(EDIT, { who: 'c1', change: 'max_hp', value: '2', reason: 'The wight drains him.' }),
  )

  assert.equal(raised!.events[0]!.text, 'Brannoc: Hit points 3/6 → 3/10. Reason: The sheet was wrong.')
  assert.equal(lowered!.events[0]!.text, 'Brannoc: Hit points 3/10 → 2/2. Reason: The wight drains him.')
  assert.deepEqual(members(engine)[0]!.hp, { value: 2, max: 2 })
})

test('a max_hp below 1 is refused', async (t) => {
  const engine = fighterEngine(t)

  const result = one(await refereeTurn(engine, Call(EDIT, { who: 'c1', change: 'max_hp', value: '0', reason: 'A curse.' })))

  assert.ok(result.error!.includes('the maximum HP must be at least 1, got 0'), result.error)
  assert.deepEqual(members(engine)[0]!.hp, { value: 6, max: 6 })
})

test('an ac_modifier of 1 more lowers the AC by 1', async (t) => {
  const engine = fighterEngine(t)
  const before = members(engine)[0]!.ac as number

  const result = one(await refereeTurn(engine, Call(EDIT, { who: 'c1', change: 'ac_modifier', value: '5', reason: 'A ring of protection.' })))

  assert.equal(result.events[0]!.text, 'Brannoc: AC modifier 4 → 5. Reason: A ring of protection.')
  assert.equal(members(engine)[0]!.ac, before - 1)
})

test('max_hp and ac_modifier are refused for a monster', async (t) => {
  const engine = oseEngine(t, { party: [{ ...BRANNOC }], changes: { combat: goblinFight('level-1') } })

  const results = await refereeTurn(engine, ...['max_hp', 'ac_modifier'].map((change) => Call(EDIT, { who: 'm1', change, value: '3', reason: 'A blessing.' })))

  for (const result of results) assert.ok(result.error!.includes('goblin m1 has no character sheet'), result.error)
})

test('an hp change over the maximum answers that the hit points are at the maximum and names max_hp', async (t) => {
  const engine = fighterEngine(t, 4)
  const heal = (value: string) => Call(EDIT, { who: 'c1', change: 'hp', value, reason: 'A potion.' })

  const [toTheMaximum, over] = await refereeTurn(engine, heal('+2'), heal('+7'))

  assert.equal((toTheMaximum!.output as { note?: string }).note, undefined)
  assert.equal((over!.output as { note?: string }).note, 'The hit points are at the maximum, 6. The change max_hp raises the maximum.')
  assert.deepEqual(members(engine)[0]!.hp, { value: 6, max: 6 })
})

test('the referee adds an item with its kind and data, checked against the item kinds', async (t) => {
  const engine = fighterEngine(t)
  const sword = (item: Record<string, unknown>) => Call(EDIT, { who: 'c1', change: 'add_item', value: 'Moonblade', reason: 'The lady of the lake.', ...item })

  const [added, noKind, noField] = await refereeTurn(
    engine,
    sword({ kind: 'weapon', data: { damage: '1d10' } }),
    sword({ kind: 'wand' }),
    sword({ kind: 'weapon', data: { edge: 'keen' } }),
  )

  assert.equal(added!.events[0]!.text, 'Brannoc gains Moonblade. Reason: The lady of the lake.')
  assert.ok(noKind!.error!.includes("no item kind 'wand'; the kinds are item, weapon, armour, shield"), noKind!.error)
  assert.ok(noField!.error!.includes("the item kind 'weapon' has no field 'edge'"), noField!.error)
  assert.deepEqual(engine.state().items!.map((i) => [i.name, i.kind, i.data]), [['Moonblade', 'weapon', { damage: '1d10', equipped: false }]])
})

test('the player cannot send max_hp, ac_modifier, xp, or an add_item with a kind or data', (t) => {
  const engine = fighterEngine(t)
  const refused = [
    { change: 'max_hp', value: '10' },
    { change: 'ac_modifier', value: '1' },
    { change: 'xp', value: '100' },
    { change: 'add_item', value: 'Moonblade', kind: 'weapon' },
    { change: 'add_item', value: 'sword', data: { damage: '1d10' } },
  ]

  for (const change of refused) {
    assert.throws(() => engine.act({ type: 'edit', who: 'c1', reason: 'x', ...change }, 'player'), ActorError)
  }
})

test('an hp change for a member with no hit points is refused', (t) => {
  const engine = oseEngine(t)

  assert.throws(
    () => engine.act({ type: 'edit', who: 'c1', change: 'hp', value: '+1', reason: 'A potion.' }),
    (e) => e instanceof IllegalActionError && e.message.includes('no hit points'),
  )
})

test('an hp change that is not a number or dice is refused', async (t) => {
  for (const value of ['+²', '+x']) {
    const engine = fighterEngine(t)

    const result = one(await refereeTurn(engine, Call(EDIT, { who: 'c1', change: 'hp', value, reason: 'A dart.' })))

    assert.equal(result.error, `invalid dice '${value.slice(1)}' — expected NdN, NdN+M, or dN`)
    assert.deepEqual(members(engine)[0]!.hp, { value: 6, max: 6 })
  }
})

const MONSTER_ACTION = 'mcp__engine__ose-monster_action'
const MONSTERS_FIRST = [2, 5]
const PARTY_FIRST = [5, 2]

/** An OSE campaign with no FlexTale, in a fight with one goblin, after an initiative roll. */
function oseFight(t: TestContext, rolls: number[], rules: string[] = []): [Engine, Event[]] {
  const settings = pyDict([['ose', pyDict(rules.map((rule) => [rule, 'on'] as const))]])
  const engine = oseEngine(t, { party: [{ ...BRANNOC }], changes: { combat: goblinFight('level-1') }, settings, dice: new ScriptedDice(rolls) })
  return [engine, engine.act({ type: 'procedure', name: 'ose.initiative' }, 'referee')]
}

const fight = (engine: Engine) => engine.state().combat as Combat

test('with no monster turn responder the engine wakes the referee, and the monster waits for it', (t) => {
  const [engine, events] = oseFight(t, MONSTERS_FIRST)

  const turn = events.findIndex((e) => e.type === 'monster_turn')
  assert.deepEqual(events.slice(turn).map((e) => e.type), ['monster_turn', 'wake'])
  assert.equal(events[turn + 1]!.reason, 'no plugin answers monster_turn: goblin m1 acts.')
  assert.deepEqual(fight(engine).plugins.ose!.waiting, ['m1'])
})

test('the referee attacks for the monster and the engine rolls the attack', async (t) => {
  // d20 15 against THAC0 19 vs AC 5 (needs 14) hits; 1d6 damage 3. The party acts second.
  const [engine] = oseFight(t, [...MONSTERS_FIRST, 15, 3])

  const result = one(await refereeTurn(engine, Call(MONSTER_ACTION, {
    monster: 'm1', kind: 'attack', action: 'stabs', target: 'c1', reason: 'Cornered, the goblin fights.',
  })))

  assert.ok(result.ok, result.error)
  const cards = result.events.filter((e) => e.type === 'mechanics')
  assert.ok(cards[0]!.reason === 'Cornered, the goblin fights.' && (cards[0]!.cite as { rule: string }).rule === 'toolkit.edit')
  const attack = cards.find((c) => c.procedure === 'ose.monster_attack')!
  assert.deepEqual([attack.rolls, attack.outcome, attack.tone], [[15], 'hit', 'bad'])
  assert.deepEqual([attack.attacker, attack.defender], ['goblin m1', 'Brannoc'])
  assert.deepEqual(engine.state().party.members[0]!.hp, { value: 3, max: 6 })
  const combat = fight(engine)
  assert.deepEqual([combat.round, combat.phase_label, combat.plugins.ose!.waiting], [1, 'party acts', []])
})

test('a referee driven attack uses ascending ac', async (t) => {
  const [engine] = oseFight(t, [...MONSTERS_FIRST, 1], ['ascending_ac'])

  const result = one(await refereeTurn(engine, Call(MONSTER_ACTION, {
    monster: 'm1', kind: 'attack', action: 'stabs', target: 'c1', reason: 'It attacks.',
  })))

  const attack = result.events.find((e) => e.procedure === 'ose.monster_attack')!
  assert.ok((attack.target as { source: string }).source.includes('ascending AC'))
})

test('a monster takes an obvious action with no procedure and no roll', async (t) => {
  const [engine] = oseFight(t, MONSTERS_FIRST)

  const result = one(await refereeTurn(engine, Call(MONSTER_ACTION, {
    monster: 'm1', kind: 'flee', action: 'runs for the door', target: '', reason: 'Its friends are dead and it is terrified.',
  })))

  assert.ok(result.ok, result.error)
  const card = result.events[0]!
  assert.deepEqual([card.type, card.dice, card.rolls], ['mechanics', '', []])
  assert.equal(card.reason, 'Its friends are dead and it is terrified.')
  assert.ok(result.events.some((e) => e.type === 'monster_fled'))
  assert.equal(engine.state().combat, null)
})

test('the referee cannot act for a monster that is not waiting', async (t) => {
  const [engine] = oseFight(t, PARTY_FIRST)

  const result = one(await refereeTurn(engine, Call(MONSTER_ACTION, { monster: 'm1', kind: 'flee', action: 'runs', target: '', reason: 'Scared.' })))

  assert.equal(result.ok, false)
  assert.equal(fight(engine).rows[0]!.status, 'alive')
})

test('the referee has no tool that rolls or takes a die result', async (t) => {
  const [engine] = oseFight(t, [...MONSTERS_FIRST, 2])
  const tools = new RefereeTools(engine, engine.paths)

  assert.deepEqual(tools.engineToolNames.filter((name) => name.includes('roll') || name.includes('dice')), [])
  const result = one(await refereeTurn(engine, Call(MONSTER_ACTION, {
    monster: 'm1', kind: 'attack', action: 'stabs', target: 'c1', reason: 'It attacks.', roll: 20, rolls: [20],
  })))
  const attack = result.events.find((e) => e.procedure === 'ose.monster_attack')!
  assert.deepEqual([attack.rolls, attack.outcome, attack.tone], [[2], 'miss', 'good'])
})

test('an hp edit that takes a waiting monster to zero kills it and ends the fight', async (t) => {
  const [engine] = oseFight(t, MONSTERS_FIRST)

  const result = one(await refereeTurn(engine, Call(EDIT, { who: 'm1', change: 'hp', value: '-4', reason: 'The rotten floor gives way under it.' })))

  assert.deepEqual(result.events.map((e) => e.type).slice(-6), ['hp_changed', 'monster_down', 'round_ended', 'combat_ended', 'wake', 'time_passed'])
  assert.equal(engine.state().combat, null)
})

test('the referee guide gives the rule for when to roll', (t) => {
  const engine = oseEngine(t)

  const prompt = systemPrompt(engine.refereeGuides(), engine.paths)

  assert.ok(prompt.includes('outcome is obvious') && prompt.includes('outcome is uncertain'))
  assert.ok(prompt.includes('mcp__engine__edit') && prompt.includes('`ose-monster_action`'))
  assert.ok(prompt.includes("the player's own choices"))
})

test('monsters that wait for the referee wake it', (t) => {
  const [, events] = oseFight(t, MONSTERS_FIRST)

  const woken = events.filter((e) => e.type === 'wake')
  assert.equal(woken.length, 1)
  assert.ok((woken[0]!.reason as string).includes('goblin'))
})

test('the base prompt and the engine tools name no plugin state', () => {
  const texts = [basePrompt('{referee}'), ...ENGINE_TOOLS.map((tool) => tool.description)]

  assert.deepEqual(texts.filter((text) => text.includes('plugins.ose') || text.includes('plugins.flextale')), [])
})
