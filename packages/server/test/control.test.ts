/**
 * Tests for the wakes of a move, who may send each command, and the wait while a Referee turn runs, through
 * `Engine.act`. Ported from `tests/test_harness_control.py`. The move tests run on a campaign with no ruleset, so no
 * `turn` event follows a move, and a move stands in for the `wait` procedure in the Referee turn test.
 *
 * `the player cannot edit a monster` writes the goblin fight into the state.
 */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test } from 'node:test'
import { ActorError, RefereeTurnError } from '../src/errors.ts'
import { Registry, type CommandHandler } from '../src/registry.ts'
import { WAKE, type Event } from '../src/state.ts'
import { ScriptedDice } from '../src/rng.ts'
import { bareEngine, lairEngine, makeCampaign, NO_WANDERING_PLUGINS, openTestCampaign, reopen, tempFolder } from './fixtures.ts'

const wakes = (events: Event[]) => events.filter((e) => e.type === WAKE)

test('a move into an area the party has not seen wakes the referee with a reason', (t) => {
  const events = bareEngine(t).act({ type: 'move', to: 'hall' }, 'player')

  const wakes = events.filter((e) => e.type === WAKE)
  assert.equal(wakes.length, 1)
  assert.ok(String(wakes[0]!.reason).includes('Long Hall'), JSON.stringify(wakes))
})

test('a move to an explored area raises no wake', (t) => {
  const engine = bareEngine(t)
  engine.act({ type: 'move', to: 'hall' }, 'player')

  const events = engine.act({ type: 'move', to: 'gate' }, 'player')

  assert.deepEqual(events.map((e) => e.type), ['moved'])
})

test('a player command for a procedure only the referee starts is refused and changes nothing', (t) => {
  const engine = lairEngine(t)
  const before = engine.state()

  assert.throws(() => engine.act({ type: 'procedure', name: 'roar' }, 'player'), ActorError)

  assert.deepEqual(engine.state(), before)
})

test('the referee can run a procedure only it starts', (t) => {
  const engine = lairEngine(t)

  const events = engine.act({ type: 'propose', procedure: 'roar', reason: 'the lair wakes' }, 'referee')

  assert.deepEqual(events.map((e) => e.type), ['roar'])
})

test('the referee cannot start a procedure only the player starts', (t) => {
  const engine = lairEngine(t)

  assert.throws(() => engine.act({ type: 'procedure', name: 'hide' }, 'referee'), ActorError)
  assert.throws(() => engine.act({ type: 'propose', procedure: 'hide', reason: 'x' }, 'referee'), ActorError)
})

test('a procedure starts for both actors by default', (t) => {
  const engine = lairEngine(t)

  assert.equal(engine.act({ type: 'procedure', name: 'wait' }, 'player')[0]!.type, 'wait')
  assert.equal(engine.act({ type: 'procedure', name: 'wait' }, 'referee')[0]!.type, 'wait')
  const starters = Object.fromEntries(engine.procedures().map((p) => [p.name as string, p.starters as string[]]))
  assert.deepEqual([starters.roar, starters.hide, starters.wait], [['referee'], ['player'], ['player', 'referee']])
})

test('a plugin command only the referee starts is refused for the player', (t) => {
  const engine = lairEngine(t)

  assert.throws(() => engine.act({ type: 'collapse' }, 'player'), ActorError)
  assert.equal(engine.act({ type: 'collapse' }, 'referee')[0]!.type, 'collapse')
})

const REFEREE_ONLY = [
  { type: 'propose', procedure: 'wait', reason: 'x' },
  { type: 'judgment', category: 'rules', question: 'q', suggestion: 'yes', reason: 'r' },
]

for (const command of REFEREE_ONLY) {
  test(`the player cannot propose or raise a judgment call [${command.type}]`, (t) => {
    assert.throws(() => bareEngine(t).act(command, 'player'), { name: 'ActorError', message: `only the referee can send '${command.type}'` })
  })
}

const PLAYER_ONLY = [
  { type: 'answer_proposal', id: 'p1', answer: 'confirm' },
  { type: 'answer_judgment', id: 'j1', answer: 'yes' },
]

for (const command of PLAYER_ONLY) {
  test(`the referee cannot answer for the player [${command.type}]`, (t) => {
    assert.throws(() => bareEngine(t).act(command, 'referee'), ActorError)
  })
}

test('the player cannot edit a monster', (t) => {
  const fight = { map: 'level-1', round: 0, rows: [{ id: 'm1', name: 'goblin', token: null, out: false, hp: { value: 4, max: 4 } }] }
  const engine = bareEngine(t, { changes: { combat: fight } })

  assert.throws(() => engine.act({ type: 'edit', who: 'm1', change: 'hp', value: '-1', reason: 'x' }, 'player'), ActorError)
  engine.act({ type: 'edit', who: 'Brannoc', change: 'condition', value: 'tired', reason: 'x' }, 'player')
})

test('the shipped monster procedures and commands are for the referee only', (t) => {
  const campaign = makeCampaign(join(tempFolder(t), 'c'), { plugins: ['ose', 'flextale'], start: 'gate', party: [{ name: 'B' }] })
  const engine = reopen(campaign, new ScriptedDice([]), NO_WANDERING_PLUGINS)

  const starters = new Map(engine.procedures().map((p) => [p.name, p.starters]))
  assert.deepEqual(starters.get('simple_ai'), ['referee'])
  assert.deepEqual(starters.get('initiative'), ['referee'])
  assert.throws(() => engine.act({ type: 'procedure', name: 'simple_ai', inputs: { monster: 'm1' } }, 'player'), ActorError)
  assert.throws(() => engine.act({ type: 'monster_action', monster: 'm1', kind: 'flee', reason: 'x' }, 'player'), ActorError)
})

for (const reply of ['confirm', 'change', 'reject']) {
  test(`an answer to a referee proposal wakes the referee [${reply}]`, (t) => {
    const engine = lairEngine(t)
    const [proposed] = engine.act({ type: 'propose', procedure: 'sneak', reason: 'quietly' }, 'referee')

    const events = engine.act({ type: 'answer_proposal', id: (proposed!.proposal as { id: string }).id, answer: reply, inputs: {} }, 'player')

    assert.equal(wakes(events).length, 1)
  })
}

test('an answer to a judgment call the referee raised wakes the referee', (t) => {
  const engine = lairEngine(t)
  const [raised] = engine.act({ type: 'judgment', category: 'lair', question: 'Asleep?', suggestion: 'yes', reason: 'r' }, 'referee')

  const events = engine.act({ type: 'answer_judgment', id: (raised!.judgment as { id: string }).id, answer: 'no' }, 'player')

  assert.equal(wakes(events).length, 1)
})

test('a judgment call raised inside a referee procedure wakes the referee when answered', (t) => {
  const engine = lairEngine(t)
  const [raised] = engine.act({ type: 'propose', procedure: 'peek', reason: 'r' }, 'referee')

  const events = engine.act({ type: 'answer_judgment', id: (raised!.judgment as { id: string }).id, answer: 'no' }, 'player')

  assert.deepEqual(events.map((e) => e.type), ['judgment_answered', 'peeked', 'wake'])
})

test('an answer to a judgment call from a procedure the player started raises no wake', (t) => {
  const engine = lairEngine(t)
  const [raised] = engine.act({ type: 'procedure', name: 'peek' }, 'player')

  const events = engine.act({ type: 'answer_judgment', id: (raised!.judgment as { id: string }).id, answer: 'no' }, 'player')

  assert.deepEqual(wakes(events), [])
})

test('a confirmed proposal that raises a judgment call wakes the referee only when that call is answered', (t) => {
  const engine = lairEngine(t)
  engine.changeSetting('confirm', 'peek', 'confirm')
  const [proposed] = engine.act({ type: 'propose', procedure: 'peek', reason: 'r' }, 'referee')

  const confirmed = engine.act({ type: 'answer_proposal', id: (proposed!.proposal as { id: string }).id, answer: 'confirm' })
  const card = confirmed.find((e) => e.type === 'judgment_call')!.judgment as { id: string }
  const answered = engine.act({ type: 'answer_judgment', id: card.id, answer: 'yes' })

  assert.deepEqual(wakes(confirmed), [])
  assert.equal(wakes(answered).length, 1)
})

for (const name of ['__proto__', 'constructor', 'toString', null, 7, 0, '']) {
  test(`a procedure name that no plugin registers is refused [${JSON.stringify(name)}]`, (t) => {
    const engine = lairEngine(t)
    const before = engine.state()

    for (const command of [{ type: 'procedure', name }, { type: 'propose', procedure: name, reason: 'r' }]) {
      assert.throws(() => engine.act(command, 'referee'), { name: 'UnknownCommandError' })
    }
    assert.deepEqual(engine.state(), before)
  })
}

for (const name of ['valueOf', 'constructor', 'toString']) {
  test(`a procedure with a target and the name of an Object member runs with its target [${name}]`, (t) => {
    const registry = new Registry()
    const aim: CommandHandler = (_state, command) => [{ type: 'aimed', text: `Aimed at ${String((command.target as { value: number }).value)}.` }]
    registry.addProcedure(name, aim, undefined, { target: true })
    registry.addTargetSource(name, () => null)
    const engine = openTestCampaign(makeCampaign(join(tempFolder(t), 'aim')), registry)

    const events = engine.act({ type: 'procedure', name, inputs: { target: 5 } }, 'referee')

    assert.equal(events.find((e) => e.type === 'aimed')?.text, 'Aimed at 5.')
  })
}

for (const name of [['wait'], { a: 1 }]) {
  test(`a list or dict as a procedure name or a command type is a TypeError, as in Python [${JSON.stringify(name)}]`, (t) => {
    const engine = lairEngine(t)
    const type = Array.isArray(name) ? 'list' : 'dict'

    for (const command of [{ type: 'procedure', name }, { type: 'propose', procedure: name, reason: 'r' }, { type: name }]) {
      assert.throws(() => engine.act(command, 'referee'), { name: 'TypeError', message: `unhashable type: '${type}'` })
    }
  })
}

test('the engine refuses a player command while a referee turn runs', (t) => {
  const engine = bareEngine(t)
  engine.refereeTurnRunning = true

  assert.throws(() => engine.act({ type: 'move', to: 'hall' }, 'player'), RefereeTurnError)
  assert.equal(engine.act({ type: 'move', to: 'hall' }, 'referee').at(-1)?.type, 'moved')

  engine.refereeTurnRunning = false
  assert.equal(engine.act({ type: 'move', to: 'gate' }, 'player').at(-1)?.type, 'moved')
})

test('the engine refuses an unknown actor', (t) => {
  assert.throws(() => bareEngine(t).act({ type: 'move', to: 'hall' }, 'goblin'), {
    name: 'ActorError',
    message: "actor must be one of player, referee, got 'goblin'",
  })
})
