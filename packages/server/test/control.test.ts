/**
 * Tests for the wakes of a move, who may send each command, and the wait while a Referee turn runs, through
 * `Engine.act`. Ported from `tests/test_harness_control.py`.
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
import { goblinFight, lairEngine, makeCampaign, oseEngine, NO_WANDERING_PLUGINS, openTestCampaign, reopen, tempFolder, one } from './fixtures.ts'

const wakes = (events: Event[]) => events.filter((e) => e.type === WAKE)

test('a move into an area the party has not seen wakes the referee with a reason', (t) => {
  const events = oseEngine(t).act({ type: 'move', to: 'hall' }, 'player')

  const wakes = events.filter((e) => e.type === WAKE)
  assert.equal(wakes.length, 1)
  assert.ok(String(wakes[0]!.reason).includes('Long Hall'), JSON.stringify(wakes))
})

test('a move to an explored area raises no wake', (t) => {
  const engine = oseEngine(t)
  engine.act({ type: 'move', to: 'hall' }, 'player')

  const events = engine.act({ type: 'move', to: 'gate' }, 'player')

  assert.deepEqual(events.map((e) => e.type), ['moved', 'time_passed'])
})

test('a player command for a procedure only the referee starts is refused and changes nothing', (t) => {
  const engine = lairEngine(t)
  const before = engine.state()

  assert.throws(() => engine.act({ type: 'procedure', name: 'lair.roar' }, 'player'), ActorError)

  assert.deepEqual(engine.state(), before)
})

test('the referee can run a procedure only it starts', (t) => {
  const engine = lairEngine(t)

  const events = engine.act({ type: 'propose', procedure: 'lair.roar', reason: 'the lair wakes' }, 'referee')

  assert.deepEqual(events.map((e) => e.type), ['lair.roar'])
})

test('the referee cannot start a procedure only the player starts', (t) => {
  const engine = lairEngine(t)

  assert.throws(() => engine.act({ type: 'procedure', name: 'lair.hide' }, 'referee'), ActorError)
  assert.throws(() => engine.act({ type: 'propose', procedure: 'lair.hide', reason: 'x' }, 'referee'), ActorError)
})

test('a procedure starts for both actors by default', (t) => {
  const engine = lairEngine(t)

  assert.equal(engine.act({ type: 'procedure', name: 'lair.wait' }, 'player')[0]!.type, 'lair.wait')
  assert.equal(engine.act({ type: 'procedure', name: 'lair.wait' }, 'referee')[0]!.type, 'lair.wait')
  const starters = Object.fromEntries(engine.procedures().map((p) => [p.name as string, p.starters as string[]]))
  assert.deepEqual([starters['lair.roar'], starters['lair.hide'], starters['lair.wait']], [['referee'], ['player'], ['player', 'referee']])
})

test('a plugin command only the referee starts is refused for the player', (t) => {
  const engine = lairEngine(t)

  assert.throws(() => engine.act({ type: 'lair.collapse' }, 'player'), ActorError)
  assert.equal(engine.act({ type: 'lair.collapse' }, 'referee')[0]!.type, 'lair.collapse')
})

const REFEREE_ONLY = [
  { type: 'propose', procedure: 'lair.wait', reason: 'x' },
  { type: 'judgment', category: 'ose.rules', question: 'q', suggestion: 'yes', reason: 'r' },
]

for (const command of REFEREE_ONLY) {
  test(`the player cannot propose or raise a judgment call [${command.type}]`, (t) => {
    assert.throws(() => lairEngine(t).act(command, 'player'), { name: 'ActorError', message: `only the referee can send '${command.type}'` })
  })
}

const PLAYER_ONLY = [
  { type: 'answer_proposal', id: 'p1', answer: 'confirm' },
  { type: 'answer_judgment', id: 'j1', answer: 'yes' },
]

for (const command of PLAYER_ONLY) {
  test(`the referee cannot answer for the player [${command.type}]`, (t) => {
    assert.throws(() => lairEngine(t).act(command, 'referee'), ActorError)
  })
}

test('the player cannot edit a monster', (t) => {
  const engine = oseEngine(t, [], { changes: { combat: goblinFight('level-1') } })

  assert.throws(() => engine.act({ type: 'edit', who: 'm1', change: 'hp', value: '-1', reason: 'x' }, 'player'), ActorError)
  engine.act({ type: 'edit', who: 'c1', change: 'condition', value: 'tired', reason: 'x' }, 'player')
})

test('the shipped monster procedures and commands are for the referee only', (t) => {
  const campaign = makeCampaign(join(tempFolder(t), 'c'), { plugins: ['ose', 'flextale'], start: 'gate', party: [{ name: 'B' }] })
  const engine = reopen(campaign, new ScriptedDice([]), NO_WANDERING_PLUGINS)

  const starters = new Map(engine.procedures().map((p) => [p.name, p.starters]))
  assert.deepEqual(starters.get('flextale.simple_ai'), ['referee'])
  assert.deepEqual(starters.get('ose.initiative'), ['referee'])
  assert.throws(() => engine.act({ type: 'procedure', name: 'flextale.simple_ai', inputs: { monster: 'm1' } }, 'player'), ActorError)
  assert.throws(() => engine.act({ type: 'ose.monster_action', monster: 'm1', kind: 'flee', reason: 'x' }, 'player'), ActorError)
})

for (const reply of ['confirm', 'change', 'reject']) {
  test(`an answer to a referee proposal wakes the referee [${reply}]`, (t) => {
    const engine = lairEngine(t)
    const proposed = one(engine.act({ type: 'propose', procedure: 'lair.sneak', reason: 'quietly' }, 'referee'))

    const events = engine.act({ type: 'answer_proposal', id: (proposed.proposal as { id: string }).id, answer: reply, inputs: {} }, 'player')

    assert.equal(wakes(events).length, 1)
  })
}

test('an answer to a judgment call the referee raised wakes the referee', (t) => {
  const engine = lairEngine(t)
  const raised = one(engine.act({ type: 'judgment', category: 'lair.questions', question: 'Asleep?', suggestion: 'yes', reason: 'r' }, 'referee'))

  const events = engine.act({ type: 'answer_judgment', id: (raised.judgment as { id: string }).id, answer: 'no' }, 'player')

  assert.equal(wakes(events).length, 1)
})

test('a judgment call raised inside a referee procedure wakes the referee when answered', (t) => {
  const engine = lairEngine(t)
  const raised = one(engine.act({ type: 'propose', procedure: 'lair.peek', reason: 'r' }, 'referee'))

  const events = engine.act({ type: 'answer_judgment', id: (raised.judgment as { id: string }).id, answer: 'no' }, 'player')

  assert.deepEqual(events.map((e) => e.type), ['judgment_answered', 'lair.peeked', 'wake'])
})

test('an answer to a judgment call from a procedure the player started raises no wake', (t) => {
  const engine = lairEngine(t)
  const raised = one(engine.act({ type: 'procedure', name: 'lair.peek' }, 'player'))

  const events = engine.act({ type: 'answer_judgment', id: (raised.judgment as { id: string }).id, answer: 'no' }, 'player')

  assert.deepEqual(wakes(events), [])
})

test('a confirmed proposal that raises a judgment call wakes the referee only when that call is answered', (t) => {
  const engine = lairEngine(t)
  engine.changeSetting('confirm', 'lair.peek', 'confirm')
  const proposed = one(engine.act({ type: 'propose', procedure: 'lair.peek', reason: 'r' }, 'referee'))

  const confirmed = engine.act({ type: 'answer_proposal', id: (proposed.proposal as { id: string }).id, answer: 'confirm' })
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
    const aim: CommandHandler = (_state, command) => [{ type: 'test.aimed', text: `Aimed at ${String((command.target as { value: number }).value)}.` }]
    registry.addEvent('test.aimed', 'broadcast', 'The test procedure aimed.')
    registry.addProcedure(name, aim, undefined, { target: true, targetSource: () => null })
    const engine = openTestCampaign(makeCampaign(join(tempFolder(t), 'aim')), registry)

    const events = engine.act({ type: 'procedure', name, inputs: { target: 5 } }, 'referee')

    assert.equal(events.find((e) => e.type === 'test.aimed')?.text, 'Aimed at 5.')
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
  const engine = lairEngine(t)
  engine.refereeTurnRunning = true

  assert.throws(() => engine.act({ type: 'procedure', name: 'lair.wait' }, 'player'), RefereeTurnError)
  assert.equal(engine.act({ type: 'procedure', name: 'lair.wait' }, 'referee')[0]?.type, 'lair.wait')

  engine.refereeTurnRunning = false
  assert.equal(engine.act({ type: 'procedure', name: 'lair.wait' }, 'player')[0]?.type, 'lair.wait')
})

test('the engine refuses an unknown actor', (t) => {
  assert.throws(() => lairEngine(t).act({ type: 'procedure', name: 'lair.wait' }, 'goblin'), {
    name: 'ActorError',
    message: "actor must be one of player, referee, got 'goblin'",
  })
})
