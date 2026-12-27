/**
 * Tests for character death: the OSE 0 HP rule, the engine's answer when no living character is left, the
 * new character who replaces the dead one, and what a dead member can still do beside a living one.
 *
 * The dice are scripted. A test that must not roll gets no dice, so any roll fails it.
 */
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { ActorError, IllegalActionError } from '../src/errors.ts'
import type { JudgmentCard } from '../src/judgment.ts'
import type { RefereeEvent, ToolResultEvent } from '../src/referee/events.ts'
import { Call, Say, ScriptedReferee } from '../src/referee/scripted.ts'
import { pyCopy, pyDict, type PyValue } from '../src/python.ts'
import type { Event, Member } from '../src/state.ts'
import { ScriptedDice } from '../src/rng.ts'
import { characterNote } from '../src/vault.ts'
import { goblinFight, HAND_MADE_MAP, openOse, oseEngine, type CampaignOptions, type NewMember } from './fixtures.ts'

/** Brannoc, who gets the id `c1` as the first member of a test campaign. */
const BRANNOC: NewMember = {
  name: 'Brannoc', class: 'Fighter', level: 1, hp: { value: 3, max: 6 }, ac_modifier: 4, abilities: { STR: 14 },
}

/** A goblin fight on the default map in the monsters' phase, with goblin m1 waiting for the Referee. */
function monstersTurn() {
  const fight = goblinFight('level-1')
  Object.assign(fight.plugins.ose, { phase: 'monsters', waiting: ['m1'] })
  return { ...fight, phase_label: 'monsters act', round: 1 }
}

function fightEngine(t: TestContext, rolls: number[], party: NewMember[] = [BRANNOC]): Engine {
  return oseEngine(t, rolls, { party, changes: { combat: monstersTurn() } })
}

/** The goblin m1 attacks the member with the id `target` for the Referee. */
function goblinAttacks(engine: Engine, target = 'c1'): Event[] {
  return engine.act({ type: 'ose.monster_action', monster: 'm1', kind: 'attack', target, reason: 'It hates him.' }, 'referee')
}

const types = (events: Event[]) => events.map((e) => e.type)

test('the last character drops to 0 HP and dies under the OSE rule, on a death card', (t) => {
  const engine = fightEngine(t, [20, 6]) // a natural 20 hits, then 6 damage

  const events = goblinAttacks(engine)

  const death = events.find((e) => e.type === 'mechanics' && e.procedure === 'ose.death')!
  assert.equal(death.outcome, 'dead')
  assert.equal(death.member, 'c1')
  assert.equal((death.cite as { rule: string }).rule, 'ose.damage')
  const brannoc = engine.state().party.members[0]!
  assert.deepEqual([brannoc.hp!.value, brannoc.conditions], [0, ['dead']])
  assert.ok(types(events).includes('party_fallen'))
})

test('a Referee edit to 0 HP outside a fight kills the character once', (t) => {
  const engine = oseEngine(t, [], { party: [BRANNOC] })
  const edit = { type: 'edit', who: 'c1', change: 'hp', value: '-5', reason: 'The ceiling falls.' }

  const first = engine.act(edit, 'referee')
  const second = engine.act(edit, 'referee')

  assert.deepEqual(first.filter((e) => e.procedure === 'ose.death').map((e) => e.member), ['c1'])
  assert.ok(!second.some((e) => e.procedure === 'ose.death' || e.type === 'party_fallen'))
  assert.deepEqual(engine.state().party.members[0]!.conditions, ['dead'])
})

test('after the death the Referee still narrates and edits the state', async (t) => {
  const engine = fightEngine(t, [20, 6])
  goblinAttacks(engine)
  const referee = new ScriptedReferee(engine, engine.paths, [[
    Say('A pale shape rises from the body.'),
    Call('mcp__engine__edit', { who: 'c1', change: 'condition', value: 'ghost', reason: 'He haunts the hall.' }),
    Call('mcp__engine__edit', { who: 'party', change: 'add_item', value: 'grave candle', reason: 'The ghost points to it.' }),
  ]])

  const events: RefereeEvent[] = []
  for await (const event of referee.turn('Brannoc is dead. Go on.')) events.push(event)

  const results = events.filter((e): e is ToolResultEvent => e.type === 'tool_result')
  assert.deepEqual(results.map((r) => [r.ok, r.error]), [[true, undefined], [true, undefined]])
  assert.ok(events.some((e) => e.type === 'text' && e.text.includes('pale shape')))
  const state = engine.state()
  assert.deepEqual(state.party.members[0]!.conditions, ['dead', 'ghost'])
  assert.deepEqual(state.items!.filter((i) => i.name === 'grave candle').map((i) => i.carrier), ['party'])
})

/** An OSE engine whose only character died to a Referee edit, with no dice left. */
function fallenEngine(t: TestContext, party: NewMember[] = [BRANNOC]): Engine {
  const engine = oseEngine(t, [], { party })
  engine.act({ type: 'edit', who: 'c1', change: 'hp', value: '-5', reason: 'The ceiling falls.' }, 'referee')
  return engine
}

const refusedDead = (pattern: RegExp) => (error: unknown) => error instanceof IllegalActionError && pattern.test(error.message)

test('a fallen party is offered no procedure or move as if it were alive', (t) => {
  const engine = fallenEngine(t)

  assert.deepEqual(engine.availableActions(), [])
  assert.throws(() => engine.act({ type: 'procedure', name: 'ose.search' }), refusedDead(/no living character/))
  assert.throws(() => engine.act({ type: 'move', to: 'hall' }), refusedDead(/no living character/))
})

test('a procedure for a dead member is refused while another member lives', (t) => {
  const engine = fallenEngine(t, [BRANNOC, { ...BRANNOC, name: 'Aldo' }])
  const check = (member: string) => ({ type: 'procedure', name: 'ose.ability_check', inputs: { member, ability: 'STR' } })

  assert.throws(() => engine.act(check('c1')), refusedDead(/Brannoc is dead/))
  assert.ok(engine.availableActions().some((a) => a.id === 'ose.search'))
})

const WREN_ROLLS = [...Array<number>(18).fill(4), 5, 3, 4, 4] // 3d6 of 12 for each ability, a d8 hit die of 5, then 3d6 for the gold

const ROLL_SCORES = { type: 'ose.roll_scores', method: '3d6' }
const CREATE_WREN = { type: 'procedure', name: 'ose.create_character', inputs: { class: 'Fighter', character_name: 'Wren' } }

test('a new character replaces the dead one, whose body and gear stay in the area', (t) => {
  const engine = oseEngine(t, [], { party: [BRANNOC] })
  engine.act({ type: 'edit', who: 'c1', change: 'add_item', value: 'sword', reason: 'His father\'s blade.' }, 'referee')
  engine.act({ type: 'edit', who: 'c1', change: 'hp', value: '-5', reason: 'The ceiling falls.' }, 'referee')
  const area = engine.state().maps['level-1']!.tokens.find((tk) => tk.kind === 'party')!.area
  const replaced = openOse(engine.paths.root, new ScriptedDice(WREN_ROLLS))
  replaced.act(ROLL_SCORES)

  const events = replaced.act(CREATE_WREN)

  const state = replaced.state()
  assert.deepEqual(state.party.members.map((m) => [m.id, m.name]), [['c2', 'Wren']])
  assert.equal(state.party.members[0]!.coins!.gp, 110)
  const body = state.maps['level-1']!.tokens.find((tk) => tk.kind === 'body')!
  assert.deepEqual([body.ref, body.label, body.area], ['c1', "Brannoc's body", area])
  assert.deepEqual([(body.member as Member).id, (body.member as Member).conditions], ['c1', ['dead']])
  assert.deepEqual(state.items!.filter((i) => i.name === 'sword').map((i) => i.carrier), ['c1'])
  assert.deepEqual(types(events).slice(-3), ['character_created', 'light_passed', 'member_left'])
  assert.equal(events.at(-2)!.text, 'Wren takes the torch from Brannoc.')
  assert.deepEqual((state.light as { bearer: string }[]).map((l) => l.bearer), ['c2'])
  assert.ok(replaced.availableActions().some((a) => a.id === 'ose.search'))
})

test('the body stays where the character died when the Referee moves the party before the new character joins', (t) => {
  const engine = fallenEngine(t)
  const died = engine.state().maps['level-1']!.tokens.find((tk) => tk.kind === 'party')!.area
  engine.act({ type: 'place_party', map: 'level-1', area: 'hall', reason: 'Wren waits in the hall.' }, 'referee')
  const replaced = openOse(engine.paths.root, new ScriptedDice(WREN_ROLLS))
  replaced.act(ROLL_SCORES)

  const events = replaced.act(CREATE_WREN)

  const tokens = replaced.state().maps['level-1']!.tokens
  assert.equal(tokens.find((tk) => tk.kind === 'body')!.area, died)
  assert.equal(tokens.find((tk) => tk.kind === 'party')!.area, 'hall')
  assert.match(events.at(-1)!.text as string, /^Brannoc's body and gear stay in Gate/)
})

test('a dead member that the Referee gave hit points gets no attack action', (t) => {
  const dead = { ...BRANNOC, conditions: ['dead'] }
  const engine = oseEngine(t, [], { party: [dead, { ...BRANNOC, name: 'Aldo' }], changes: { combat: goblinFight('level-1') } })

  const attackers = engine.availableActions().filter((a) => a.id.startsWith('attack:')).map((a) => a.id)

  assert.deepEqual(attackers, ['attack:c2:m1'])
})

test('the Referee cannot propose a procedure for a dead member', (t) => {
  const engine = fallenEngine(t)
  const propose = { type: 'propose', procedure: 'ose.saving_throw', reason: 'Poison.', inputs: { member: 'c1', save: 'death' } }

  assert.throws(() => engine.act(propose, 'referee'), refusedDead(/no living character/))
  assert.deepEqual(engine.state().proposals!.pending, [])
})

test('a body in an area does not stop the party there as a monster does', (t) => {
  const engine = fallenEngine(t)
  const replaced = openOse(engine.paths.root, new ScriptedDice(WREN_ROLLS))
  replaced.act(ROLL_SCORES)
  replaced.act(CREATE_WREN)

  replaced.act({ type: 'move', to: 'hall' })
  const back = replaced.act({ type: 'move', to: 'gate' })

  assert.ok(!types(back).includes('wake'))
})

test('a judgment call that waits when its character dies lapses on the answer', (t) => {
  const card: JudgmentCard = {
    id: 'j1', category: 'rules', question: 'Does the poison count?', suggestion: 'yes', reason: 'It is old.', options: [],
    raised_by: 'player',
    resume: { procedure: 'ose.saving_throw', inputs: pyDict<PyValue>([['member', 'c1'], ['save', 'death'], ['modifier', 0]]), target: { value: 12, source: 'save' }, data: null },
  }
  const engine = oseEngine(t, [], { party: [BRANNOC], changes: { judgments: { pending: [card], next_id: 2 } } })
  engine.act({ type: 'edit', who: 'c1', change: 'hp', value: '-5', reason: 'The poison.' }, 'referee')

  const events = engine.act({ type: 'answer_judgment', id: 'j1', answer: 'yes' })

  assert.deepEqual(types(events), ['judgment_answered', 'judgment_lapsed'])
  assert.deepEqual(engine.state().judgments!.pending, [])
})

test('a monster cannot attack a dead member, even one with hit points', (t) => {
  const ghost = { ...BRANNOC, hp: { value: 3, max: 6 }, conditions: ['dead', 'ghost'] }
  const engine = fightEngine(t, [20, 6], [ghost, { ...BRANNOC, name: 'Aldo' }])

  assert.throws(() => goblinAttacks(engine), refusedDead(/Brannoc is dead/))
})

/** An OSE engine in which the strong Brannoc (c1), who carried a sword (i1), is dead and the weak Aldo (c2) lives. */
function halfFallenEngine(t: TestContext, options: CampaignOptions = {}, rolls: number[] = []): Engine {
  const party = [{ ...BRANNOC, abilities: { STR: 18 } }, { ...BRANNOC, name: 'Aldo', abilities: { STR: 9 } }]
  const engine = oseEngine(t, rolls, { party, ...options })
  engine.act({ type: 'edit', who: 'c1', change: 'add_item', value: 'sword', reason: 'His father\'s blade.' }, 'referee')
  engine.act({ type: 'edit', who: 'c1', change: 'coins', value: '+5 gp', reason: 'His pay.' }, 'referee')
  engine.act({ type: 'edit', who: 'c1', change: 'hp', value: '-5', reason: 'The ceiling falls.' }, 'referee')
  return engine
}

test('the strongest living member forces a door, not a stronger dead one', (t) => {
  const mapData = pyCopy(HAND_MADE_MAP)
  mapData.connections[0]!.door = { state: 'closed' }
  const engine = halfFallenEngine(t, { mapData }, [2])

  const events = engine.act({ type: 'move', to: 'hall' })

  assert.equal(events[0]!.text, 'Aldo forces the east arch: rolled 2, needs 2 or less. Success.')
})

test('a dead member cannot light or bear a light source', (t) => {
  const engine = halfFallenEngine(t)

  assert.throws(() => engine.act({ type: 'light', op: 'light', who: 'c1', source: 'torch' }), refusedDead(/^Brannoc is dead$/))
  assert.throws(() => engine.act({ type: 'light', op: 'set', id: 'l1', cell: 'bearer', value: 'c1' }), refusedDead(/^Brannoc is dead$/))
  const edit = { type: 'edit', who: 'c1', change: 'light', value: 'torch', reason: 'His hand twitches.' }
  assert.throws(() => engine.act(edit, 'referee'), refusedDead(/^Brannoc is dead$/))
})

test('a dead member gives its gear to a living one and receives none', (t) => {
  const engine = halfFallenEngine(t)

  engine.act({ type: 'give', item: 'i1', to: 'c2' })
  engine.act({ type: 'give', coin: 'gp', amount: 5, from: 'c1', to: 'c2' })

  assert.equal(engine.state().items![0]!.carrier, 'c2')
  assert.equal(engine.state().party.members[1]!.coins!.gp, 5)
  assert.throws(() => engine.act({ type: 'give', item: 'i1', to: 'c1' }), refusedDead(/^Brannoc is dead$/))
  assert.throws(() => engine.act({ type: 'give', coin: 'gp', amount: 5, from: 'c2', to: 'c1' }), refusedDead(/^Brannoc is dead$/))
})

test('each light source of a member who dies passes to the first living member', (t) => {
  const engine = oseEngine(t, [], { party: [BRANNOC, { ...BRANNOC, name: 'Aldo' }, { ...BRANNOC, name: 'Wren' }] })
  for (const [who, value] of [['c1', 'lantern'], ['c3', 'torch']]) {
    engine.act({ type: 'edit', who, change: 'light', value, correction: true, reason: 'It was lit before.' }, 'referee')
  }

  const events = engine.act({ type: 'edit', who: 'c1', change: 'hp', value: '-5', reason: 'The ceiling falls.' }, 'referee')

  assert.deepEqual((engine.state().light as { bearer: string }[]).map((l) => l.bearer), ['c2', 'c2', 'c3'])
  assert.deepEqual(events.filter((e) => e.type === 'light_passed').map((e) => e.text), ['Aldo takes the torch and the lantern from Brannoc.'])
})

const LEAVE_BRANNOC = { type: 'leave_behind', member: 'c1' }

test('a light that a fallen party left on a dead member passes on when a revived member leaves the body behind', (t) => {
  const engine = oseEngine(t, [], { party: [BRANNOC, { ...BRANNOC, name: 'Aldo' }] })
  for (const who of ['c2', 'c1']) engine.act({ type: 'edit', who, change: 'hp', value: '-5', reason: 'The ceiling falls.' }, 'referee')
  engine.act({ type: 'edit', who: 'c2', change: 'clear_condition', value: 'dead', reason: 'He still breathes.' }, 'referee')

  const events = engine.act(LEAVE_BRANNOC)

  assert.deepEqual(events.map((e) => e.text), ['Aldo takes the torch from Brannoc.', "Brannoc's body and gear stay in Gatehouse."])
  assert.deepEqual((engine.state().light as { bearer: string }[]).map((l) => l.bearer), ['c2'])
})

test('the player leaves a body behind where the member died, with no Referee turn', (t) => {
  const engine = halfFallenEngine(t)
  engine.act({ type: 'move', to: 'hall' })
  engine.moveCursor()

  const events = engine.act(LEAVE_BRANNOC)

  assert.deepEqual(types(events), ['member_left'])
  assert.match(engine.unseenDigest().referee!, /Brannoc's body and gear stay in Gate/)
  const state = engine.state()
  assert.deepEqual(state.party.members.map((m) => m.name), ['Aldo'])
  const body = state.maps['level-1']!.tokens.find((tk) => tk.kind === 'body')!
  assert.deepEqual([body.ref, body.area, (body.member as Member).coins!.gp], ['c1', 'gate', 5])
  assert.equal(state.items![0]!.carrier, 'c1')
})

test('the note of a dead member keeps the area where it died while the party moves on', (t) => {
  const engine = halfFallenEngine(t)
  const position = (name: string) => /> - Position: (.*)/.exec(readFileSync(join(engine.paths.vault, 'Characters', `${name}.md`), 'utf8'))![1]

  engine.act({ type: 'move', to: 'hall' })

  assert.deepEqual([position('Brannoc'), position('Aldo')], ['Gatehouse', 'Long Hall'])
  engine.act(LEAVE_BRANNOC)
  assert.equal(position('Brannoc'), 'Gatehouse')
})

test('a body is left behind only for a dead member, beside a living one, and outside a fight', (t) => {
  const engine = halfFallenEngine(t)
  const fighting = oseEngine(t, [], {
    party: [{ ...BRANNOC, conditions: ['dead'] }, { ...BRANNOC, name: 'Aldo' }], changes: { combat: goblinFight('level-1') },
  }, 'fight')

  assert.throws(() => engine.act({ type: 'leave_behind', member: 'c2' }), refusedDead(/^Aldo is not dead$/))
  assert.throws(() => fallenEngine(t).act(LEAVE_BRANNOC), refusedDead(/no living character/))
  assert.throws(() => fighting.act(LEAVE_BRANNOC), refusedDead(/during a fight/))
})

test('the Referee cannot leave a body behind', (t) => {
  const engine = halfFallenEngine(t)

  assert.throws(() => engine.act(LEAVE_BRANNOC, 'referee'), ActorError)
})

test('an item list names the body that carries an item, and no give reaches it', (t) => {
  const engine = halfFallenEngine(t)
  engine.act(LEAVE_BRANNOC)
  const drop = (item: string) => () => engine.act({ type: 'edit', who: 'c2', change: 'remove_item', value: item, reason: 'It breaks.' }, 'referee')

  assert.throws(drop('i9'), refusedDead(/^no item has the id 'i9'; name an item by id: i1 \(sword, Brannoc's body\)$/))
  assert.throws(drop('i1'), refusedDead(/^Aldo does not carry sword; Brannoc's body does$/))
  assert.throws(() => engine.act({ type: 'give', item: 'i1', to: 'c2' }), refusedDead(/^no party member carries sword; Brannoc's body does$/))
})

test('an item of a dead member who left no body is listed as carried by nobody', (t) => {
  const engine = halfFallenEngine(t)
  engine.act(LEAVE_BRANNOC)
  const body = engine.state().maps['level-1']!.tokens.find((tk) => tk.kind === 'body')!
  engine.act({ type: 'token', change: 'remove', id: body.id, reason: 'Ghouls drag it off.' }, 'referee')

  assert.throws(() => engine.act({ type: 'give', item: 'i9', to: 'c2' }), refusedDead(/i1 \(sword, nobody\)$/))
})

/** The take actions that the action bar offers, as `[label, command]` pairs. */
const takeActions = (engine: Engine) =>
  engine.availableActions().filter((a) => a.command.type === 'take_gear').map((a) => [a.label, a.command])

const TAKE_BRANNOCS = { type: 'take_gear', body: 'body-1', to: 'c2' }

test('a new character takes all the items and coins of the body in the area, and the Referee reads one line', (t) => {
  const engine = oseEngine(t, [], { party: [BRANNOC] })
  const sheet = (edit: Record<string, unknown>) => engine.act({ type: 'set_field', who: 'c1', field: 'items', ...edit })
  sheet({ op: 'add', value: { name: 'Sword' } })
  sheet({ row: 'i1', cell: 'kind', value: 'weapon' })
  sheet({ row: 'i1', cell: 'equipped', value: true })
  sheet({ op: 'add', value: { name: 'Torch', quantity: 2 } })
  sheet({ op: 'add', value: { name: 'Rope' } })
  for (const value of ['+14 gp', '+3 sp']) engine.act({ type: 'edit', who: 'c1', change: 'coins', value, reason: 'His pay.' }, 'referee')
  engine.act({ type: 'edit', who: 'c1', change: 'hp', value: '-5', reason: 'The ceiling falls.' }, 'referee')
  const replaced = openOse(engine.paths.root, new ScriptedDice(WREN_ROLLS))
  replaced.act(ROLL_SCORES)
  replaced.act(CREATE_WREN)
  const before = replaced.state().party.members[0]!.coins!
  replaced.moveCursor()
  assert.deepEqual(takeActions(replaced), [["Wren takes Brannoc's gear", TAKE_BRANNOCS]])

  const events = replaced.act(TAKE_BRANNOCS)

  const line = "Wren takes Brannoc's gear: Sword, Torch x2, Rope, 3 sp, 14 gp."
  assert.deepEqual(events, [{
    type: 'gear_taken', body: 'body-1', to: 'c2', coins: { sp: 3, gp: 14 }, text: line,
    items: [{ item: 'i1', name: 'Sword', quantity: 1 }, { item: 'i2', name: 'Torch', quantity: 2 }, { item: 'i3', name: 'Rope', quantity: 1 }],
  }])
  assert.deepEqual(replaced.unseenDigest().referee!.split('\n').slice(1), [`- ${line}`])
  const state = replaced.state()
  assert.deepEqual(state.items!.filter((i) => i.carrier === 'c2').map((i) => i.name), ['Sword', 'Torch', 'Rope'])
  assert.equal(state.items![0]!.data.equipped, false)
  const coins = state.party.members[0]!.coins!
  assert.deepEqual([coins.gp! - before.gp!, coins.sp! - before.sp!], [14, 3])
  const body = state.maps['level-1']!.tokens.find((tk) => tk.kind === 'body')!
  assert.deepEqual((body.member as Member).coins, {})
  assert.deepEqual(takeActions(replaced), [])
  assert.throws(() => replaced.act(TAKE_BRANNOCS), refusedDead(/^Brannoc's body carries nothing$/))
})

const noteOf = (engine: Engine, name: string) => readFileSync(characterNote(engine.paths, name), 'utf8')

test('the note of a dead character says that it is dead, where its body is, and what the body still carries', (t) => {
  const engine = halfFallenEngine(t)
  assert.match(noteOf(engine, 'Brannoc'), /^status: dead$/m)

  engine.act(LEAVE_BRANNOC)
  engine.act({ type: 'move', to: 'hall' })

  const left = noteOf(engine, 'Brannoc')
  for (const line of ['status: dead', '> - Position: Gatehouse', '> - Coins: 0 cp, 0 sp, 0 ep, 5 gp, 0 pp', '> - Items: sword']) {
    assert.ok(left.includes(`${line}\n`), left)
  }

  engine.act({ type: 'move', to: 'gate' })
  engine.act(TAKE_BRANNOCS)

  const taken = noteOf(engine, 'Brannoc')
  for (const line of ['status: dead', '> - Coins: none', '> - Items: none']) assert.ok(taken.includes(`${line}\n`), taken)
  assert.match(noteOf(engine, 'Aldo'), /^status: active$[^]*^> - Items: sword$/m)
})

test('the note of a character follows its death and its return, and keeps a status that the owner wrote', (t) => {
  const engine = halfFallenEngine(t)
  const back = { type: 'edit', who: 'c1', change: 'clear_condition', value: 'dead', reason: 'He still breathes.' }
  const aldo = characterNote(engine.paths, 'Aldo')
  assert.match(noteOf(engine, 'Brannoc'), /^status: dead$/m)
  writeFileSync(aldo, noteOf(engine, 'Aldo').replace('status: active', 'status: cursed'))

  engine.act(back, 'referee')

  assert.match(noteOf(engine, 'Brannoc'), /^status: active$/m)
  assert.match(noteOf(engine, 'Aldo'), /^status: cursed$/m)
})

test('each living member gets an action for the body, and a dead one cannot take the gear', (t) => {
  const aldo = { ...BRANNOC, name: 'Aldo' }
  const engine = oseEngine(t, [], { party: [BRANNOC, aldo, { ...BRANNOC, name: 'Wren' }, { ...BRANNOC, name: 'Hob', conditions: ['dead'] }] })
  engine.act({ type: 'edit', who: 'c1', change: 'coins', value: '+5 gp', reason: 'His pay.' }, 'referee')
  engine.act({ type: 'edit', who: 'c1', change: 'hp', value: '-5', reason: 'The ceiling falls.' }, 'referee')
  engine.act(LEAVE_BRANNOC)

  assert.deepEqual(takeActions(engine), [
    ["Aldo takes Brannoc's gear", TAKE_BRANNOCS],
    ["Wren takes Brannoc's gear", { ...TAKE_BRANNOCS, to: 'c3' }],
  ])
  assert.throws(() => engine.act({ ...TAKE_BRANNOCS, to: 'c4' }), refusedDead(/^Hob is dead$/))
})

test('the gear of a body in another area or on another map is out of reach', (t) => {
  const engine = halfFallenEngine(t)
  engine.act(LEAVE_BRANNOC)
  const place = (map: string, area: string) => engine.act({ type: 'place_party', map, area, reason: 'They walk on.' }, 'referee')

  place('level-1', 'hall')
  assert.deepEqual(takeActions(engine), [])
  assert.throws(() => engine.act(TAKE_BRANNOCS), refusedDead(/^no body 'body-1' is in the party's area$/))

  engine.act({
    type: 'make_map', source: 'referee', map: 'level-2', name: 'Level 2', size: [100, 100],
    areas: [{ id: 'gate', name: 'Lower gate' }, { id: 'pit', name: 'Pit' }], connections: [{ id: 'c1', a: 'gate', b: 'pit' }], reason: 'The stairs go down.',
  }, 'referee')
  place('level-2', 'gate')
  assert.deepEqual(takeActions(engine), [])
  assert.throws(() => engine.act(TAKE_BRANNOCS), refusedDead(/^no body 'body-1' is in the party's area$/))
})

test('the Referee cannot take the gear from a body', (t) => {
  const engine = halfFallenEngine(t)
  engine.act(LEAVE_BRANNOC)

  assert.throws(() => engine.act(TAKE_BRANNOCS, 'referee'), ActorError)
})
