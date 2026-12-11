/**
 * Tests for character death (#39): the OSE 0 HP rule, the engine's answer when no living character is left, and the
 * new character who replaces the dead one.
 *
 * The dice are scripted. A test that must not roll gets no dice, so any roll fails it.
 */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { IllegalActionError } from '../src/errors.ts'
import type { RefereeEvent, ToolResultEvent } from '../src/referee/events.ts'
import { Call, Say, ScriptedReferee } from '../src/referee/scripted.ts'
import type { Event, Member } from '../src/state.ts'
import { ScriptedDice } from '../src/rng.ts'
import { goblinFight, openOse, oseEngine } from './fixtures.ts'

const BRANNOC: Member = {
  name: 'Brannoc', class: 'Fighter', level: 1, hp: { value: 3, max: 6 }, ac: 5, abilities: { STR: 14 }, saves: {},
  items: [{ name: 'sword', quantity: 1 }],
}

/** A goblin fight on the default map in the monsters' phase, with goblin m1 waiting for the Referee. */
function monstersTurn() {
  const fight = goblinFight('level-1')
  Object.assign(fight.plugins.ose, { phase: 'monsters', waiting: ['m1'] })
  return { ...fight, phase_label: 'monsters act', round: 1 }
}

function fightEngine(t: TestContext, rolls: number[], party: Member[] = [BRANNOC]): Engine {
  return oseEngine(t, rolls, { party, changes: { combat: monstersTurn() } })
}

/** The goblin m1 attacks `target` for the Referee. */
function goblinAttacks(engine: Engine, target = 'Brannoc'): Event[] {
  return engine.act({ type: 'monster_action', monster: 'm1', kind: 'attack', target, reason: 'It hates him.' }, 'referee')
}

const types = (events: Event[]) => events.map((e) => e.type)

test('the last character drops to 0 HP and dies under the OSE rule, on a death card', (t) => {
  const engine = fightEngine(t, [20, 6]) // a natural 20 hits, then 6 damage

  const events = goblinAttacks(engine)

  const death = events.find((e) => e.type === 'mechanics' && e.procedure === 'death')!
  assert.equal(death.outcome, 'dead')
  assert.equal(death.member, 'Brannoc')
  assert.equal((death.cite as { rule: string }).rule, 'ose.damage')
  const brannoc = engine.state().party.members[0]!
  assert.deepEqual([brannoc.hp!.value, brannoc.conditions], [0, ['dead']])
  assert.ok(types(events).includes('party_fallen'))
})

test('a Referee edit to 0 HP outside a fight kills the character once', (t) => {
  const engine = oseEngine(t, [], { party: [BRANNOC] })
  const edit = { type: 'edit', who: 'Brannoc', change: 'hp', value: '-5', reason: 'The ceiling falls.' }

  const first = engine.act(edit, 'referee')
  const second = engine.act(edit, 'referee')

  assert.deepEqual(first.filter((e) => e.procedure === 'death').map((e) => e.member), ['Brannoc'])
  assert.ok(!second.some((e) => e.procedure === 'death' || e.type === 'party_fallen'))
  assert.deepEqual(engine.state().party.members[0]!.conditions, ['dead'])
})

test('after the death the Referee still narrates and edits the state', async (t) => {
  const engine = fightEngine(t, [20, 6])
  goblinAttacks(engine)
  const referee = new ScriptedReferee(engine, engine.paths, [[
    Say('A pale shape rises from the body.'),
    Call('mcp__engine__edit', { who: 'Brannoc', change: 'condition', value: 'ghost', reason: 'He haunts the hall.' }),
    Call('mcp__engine__edit', { who: 'party', change: 'add_item', value: 'grave candle', reason: 'The ghost points to it.' }),
  ]])

  const events: RefereeEvent[] = []
  for await (const event of referee.turn('Brannoc is dead. Go on.')) events.push(event)

  const results = events.filter((e): e is ToolResultEvent => e.type === 'tool_result')
  assert.deepEqual(results.map((r) => [r.ok, r.error]), [[true, undefined], [true, undefined]])
  assert.ok(events.some((e) => e.type === 'text' && e.text.includes('pale shape')))
  const state = engine.state()
  assert.deepEqual(state.party.members[0]!.conditions, ['dead', 'ghost'])
  assert.deepEqual(state.party.gear!.map((g) => g.name).filter((n) => n === 'grave candle'), ['grave candle'])
})

/** An OSE engine whose only character died to a Referee edit, with no dice left. */
function fallenEngine(t: TestContext, party: Member[] = [BRANNOC]): Engine {
  const engine = oseEngine(t, [], { party })
  engine.act({ type: 'edit', who: 'Brannoc', change: 'hp', value: '-5', reason: 'The ceiling falls.' }, 'referee')
  return engine
}

const refusedDead = (pattern: RegExp) => (error: unknown) => error instanceof IllegalActionError && pattern.test(error.message)

test('a fallen party is offered no procedure or move as if it were alive', (t) => {
  const engine = fallenEngine(t)

  assert.deepEqual(engine.availableActions(), [])
  assert.throws(() => engine.act({ type: 'procedure', name: 'search' }), refusedDead(/no living character/))
  assert.throws(() => engine.act({ type: 'move', to: 'hall' }), refusedDead(/no living character/))
})

test('a procedure for a dead member is refused while another member lives', (t) => {
  const engine = fallenEngine(t, [BRANNOC, { ...BRANNOC, name: 'Aldo' }])
  const check = (member: string) => ({ type: 'procedure', name: 'ability_check', inputs: { member, ability: 'STR' } })

  assert.throws(() => engine.act(check('Brannoc')), refusedDead(/Brannoc is dead/))
  assert.ok(engine.availableActions().some((a) => a.id === 'search'))
})

const WREN_ROLLS = [...Array<number>(18).fill(4), 5] // 3d6 of 12 for each ability, then a d8 hit die of 5

test('a new character replaces the dead one, whose body and gear stay in the area', (t) => {
  const engine = fallenEngine(t)
  const area = engine.state().maps['level-1']!.tokens.find((tk) => tk.kind === 'party')!.area
  const create = { type: 'procedure', name: 'create_character', inputs: { class: 'Fighter', character_name: 'Wren' } }
  const replaced = openOse(engine.paths.root, new ScriptedDice(WREN_ROLLS))

  const events = replaced.act(create)

  const state = replaced.state()
  assert.deepEqual(state.party.members.map((m) => m.name), ['Wren'])
  const body = state.maps['level-1']!.tokens.find((tk) => tk.kind === 'body')!
  assert.deepEqual([body.ref, body.label, body.area], ['Brannoc', "Brannoc's body", area])
  assert.deepEqual((body.member as Member).items, [{ name: 'sword', quantity: 1 }])
  assert.deepEqual(types(events).slice(-2), ['character_created', 'member_left'])
  assert.deepEqual((state.light as { bearer: string }[]).map((l) => l.bearer), ['Wren'])
  assert.ok(replaced.availableActions().some((a) => a.id === 'search'))
})

test('the body stays where the character died when the Referee moves the party before the new character joins', (t) => {
  const engine = fallenEngine(t)
  const died = engine.state().maps['level-1']!.tokens.find((tk) => tk.kind === 'party')!.area
  engine.act({ type: 'place_party', map: 'level-1', area: 'hall', reason: 'Wren waits in the hall.' }, 'referee')
  const replaced = openOse(engine.paths.root, new ScriptedDice(WREN_ROLLS))

  const events = replaced.act({ type: 'procedure', name: 'create_character', inputs: { class: 'Fighter', character_name: 'Wren' } })

  const tokens = replaced.state().maps['level-1']!.tokens
  assert.equal(tokens.find((tk) => tk.kind === 'body')!.area, died)
  assert.equal(tokens.find((tk) => tk.kind === 'party')!.area, 'hall')
  assert.match(events.at(-1)!.text as string, /^Brannoc's body and gear stay in Gate/)
})

test('a dead member that the Referee gave hit points gets no attack action', (t) => {
  const dead = { ...BRANNOC, conditions: ['dead'] }
  const engine = oseEngine(t, [], { party: [dead, { ...BRANNOC, name: 'Aldo' }], changes: { combat: goblinFight('level-1') } })

  const attackers = engine.availableActions().filter((a) => a.id.startsWith('attack:')).map((a) => a.id)

  assert.deepEqual(attackers, ['attack:Aldo:m1'])
})

test('the Referee cannot propose a procedure for a dead member', (t) => {
  const engine = fallenEngine(t)
  const propose = { type: 'propose', procedure: 'saving_throw', reason: 'Poison.', inputs: { member: 'Brannoc', save: 'death' } }

  assert.throws(() => engine.act(propose, 'referee'), refusedDead(/no living character/))
  assert.deepEqual(engine.state().proposals!.pending, [])
})

test('a body in an area does not stop the party there as a monster does', (t) => {
  const engine = fallenEngine(t)
  const replaced = openOse(engine.paths.root, new ScriptedDice(WREN_ROLLS))
  replaced.act({ type: 'procedure', name: 'create_character', inputs: { class: 'Fighter', character_name: 'Wren' } })

  replaced.act({ type: 'move', to: 'hall' })
  const back = replaced.act({ type: 'move', to: 'gate' })

  assert.ok(!types(back).includes('wake'))
})

test('a judgment call that waits when its character dies lapses on the answer', (t) => {
  const card = {
    id: 'j1', category: 'rules', question: 'Does the poison count?', suggestion: 'yes', reason: 'It is old.', options: [],
    raised_by: 'player',
    resume: { procedure: 'saving_throw', inputs: { member: 'Brannoc', save: 'death', modifier: 0 }, target: { value: 12, source: 'save' }, data: null },
  }
  const engine = oseEngine(t, [], { party: [BRANNOC], changes: { judgments: { pending: [card], next_id: 2 } } })
  engine.act({ type: 'edit', who: 'Brannoc', change: 'hp', value: '-5', reason: 'The poison.' }, 'referee')

  const events = engine.act({ type: 'answer_judgment', id: 'j1', answer: 'yes' })

  assert.deepEqual(types(events), ['judgment_answered', 'judgment_lapsed'])
  assert.deepEqual(engine.state().judgments!.pending, [])
})

test('a monster cannot attack a dead member, even one with hit points', (t) => {
  const ghost = { ...BRANNOC, hp: { value: 3, max: 6 }, conditions: ['dead', 'ghost'] }
  const engine = fightEngine(t, [20, 6], [ghost, { ...BRANNOC, name: 'Aldo' }])

  assert.throws(() => goblinAttacks(engine), refusedDead(/Brannoc is dead/))
})
