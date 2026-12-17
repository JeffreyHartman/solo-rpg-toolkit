/**
 * Tests for judgment calls through `Engine.act`: a procedure step raises one, the player answers, and the setting gives
 * the category to the Referee. Ported from `tests/test_harness_judgment.py`, with the `progress` plugin of that file.
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { IllegalActionError, SettingError } from '../src/errors.ts'
import { judgmentRequest } from '../src/judgment.ts'
import type { CommandHandler } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import { makeCampaign, NO_WANDERING_PLUGINS, reopen, tempFolder, testPlugin, testRules } from './fixtures.ts'

/** One procedure, `scout`: roll, ask whether the roll marks progress, then mark it or not. `ProgressPlugin` of the Python test. */
const scout: CommandHandler = (state, command, ctx) => {
  if (!('judgment' in command)) {
    const roll = ctx.dice.roll(1, 6)
    return [
      { type: 'mechanics', procedure: 'progress.scout', outcome: 'scouted', rolls: [roll], text: `Scout rolls ${roll}.` },
      judgmentRequest('progress.marks', 'Does the scouting mark progress?', {
        suggestion: 'yes',
        reason: 'The party learned the layout.',
        options: ['yes', 'no'],
        data: { roll },
      }),
    ]
  }
  if ((command.judgment as { answer: string }).answer === 'yes') state.progress = (state.progress as number) + 1
  return [{ type: 'progress.scouted', progress: state.progress, text: `Progress is ${state.progress as number}.` }]
}

const progressPlugin = () =>
  testPlugin('progress', 'module', (registry) => {
    registry.addJudgmentCategory('progress.marks', 'Does an action mark progress?')
    registry.addEvent('progress.scouted', 'broadcast', 'The scout finished, with the progress after it.')
    registry.addStateDefault('progress', () => 0)
    registry.addRules(testRules('progress'))
    registry.addProcedure('progress.scout', scout, undefined, {
      label: 'Scout', judgmentCategories: ['progress.marks'], outcomes: [{ id: 'scouted', label: 'Scouted', tone: 'good' }], rule: 'progress.rule',
    })
  })

/**
 * A function that opens the campaign of `t` with the plugins `ose` and `progress` and the scripted dice `rolls`, as the
 * server does with a Referee, or with none when `refereeRuns` is false.
 */
function campaign(t: TestContext) {
  const root = makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['ose', 'progress'] })
  return (rolls: number[] = [], refereeRuns = true): Engine =>
    reopen(root, new ScriptedDice(rolls), { ose: NO_WANDERING_PLUGINS.ose!, progress: progressPlugin }, null, refereeRuns)
}

const runScout = (engine: Engine) => engine.act({ type: 'procedure', name: 'progress.scout' })

type Card = { id: string; [key: string]: unknown }

test('a judgment call blocks its procedure until the player answers', (t) => {
  const engine = campaign(t)([4])

  const events = runScout(engine)

  assert.deepEqual(events.map((e) => e.type), ['mechanics', 'judgment_call'])
  const card = events[1]!.judgment as Card
  assert.deepEqual([card.category, card.question, card.suggestion], ['progress.marks', 'Does the scouting mark progress?', 'yes'])
  assert.deepEqual(card.options, ['yes', 'no'])
  assert.deepEqual(engine.state().judgments!.pending, [card])
  assert.equal(engine.state().progress, 0)

  const answered = engine.act({ type: 'answer_judgment', id: card.id, answer: 'yes' })

  assert.deepEqual(answered.map((e) => e.type), ['judgment_answered', 'progress.scouted'])
  assert.equal(answered[0]!.answer, 'yes')
  assert.equal(engine.state().progress, 1)
  assert.deepEqual(engine.state().judgments!.pending, [])
})

test('the owner setting defaults to ask changes any time and persists', (t) => {
  const open = campaign(t)
  const engine = open()
  const row = (e: Engine) => e.settings().judgment.find((r) => r.category === 'progress.marks')!
  assert.equal(row(engine).owner, 'ask')

  engine.changeSetting('judgment', 'progress.marks', 'referee')

  assert.equal(row(open()).owner, 'referee')
  engine.changeSetting('judgment', 'progress.marks', 'ask')
  assert.equal(row(open()).owner, 'ask')
})

test('a bad owner or category is refused and saves nothing', (t) => {
  const engine = campaign(t)()
  assert.throws(() => engine.changeSetting('judgment', 'progress.marks', 'nobody'), SettingError)
  assert.throws(() => engine.changeSetting('judgment', 'no-such', 'referee'), SettingError)
  assert.equal(engine.judgmentOwner('progress.marks'), 'ask')
})

test('when the referee decides the log records the decision and its reason', (t) => {
  const engine = campaign(t)([4])
  engine.changeSetting('judgment', 'progress.marks', 'referee')

  const events = runScout(engine)

  assert.deepEqual(events.map((e) => e.type), ['mechanics', 'judgment_decided', 'progress.scouted'])
  assert.deepEqual([events[1]!.answer, events[1]!.reason], ['yes', 'The party learned the layout.'])
  assert.equal(engine.state().progress, 1)
  assert.deepEqual(engine.state().judgments!.pending, [])
  const raw = join(engine.paths.vault, 'Sessions', 'Raw')
  const [log] = readdirSync(raw).filter((name) => name.endsWith('.md'))
  assert.ok(readFileSync(join(raw, log!), 'utf8').includes('The party learned the layout.'))
})

test('with no Referee, a call in a category the Referee owns waits for the player with its suggestion', (t) => {
  const open = campaign(t)
  open().changeSetting('judgment', 'progress.marks', 'referee')
  const engine = open([4], false)

  const events = runScout(engine)

  assert.deepEqual(events.map((e) => e.type), ['mechanics', 'judgment_call'])
  assert.equal((engine.state().judgments!.pending[0] as Card).suggestion, 'yes')
})

test('a plugin call with no suggestion is refused while a Referee runs', (t) => {
  const asks: CommandHandler = () => [judgmentRequest('progress.marks', 'Does it mark progress?', { suggestion: null, reason: '' })]
  const root = makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['ose', 'progress', 'blank'] })
  const blank = () => testPlugin('blank', 'module', (registry) => registry.addProcedure('blank.ask', asks, undefined, { label: 'Ask' }))
  const plugins = { ose: NO_WANDERING_PLUGINS.ose!, progress: progressPlugin, blank }
  const ask = { type: 'procedure', name: 'blank.ask' }

  assert.throws(() => reopen(root, new ScriptedDice([]), plugins).act(ask), { message: 'a judgment call needs a suggestion' })
  assert.equal(reopen(root, new ScriptedDice([]), plugins, null, false).act(ask)[0]!.type, 'judgment_call')
})

test('an answer outside the options or to an unknown card is refused', (t) => {
  const engine = campaign(t)([4])
  const card = runScout(engine)[1]!.judgment as Card

  assert.throws(() => engine.act({ type: 'answer_judgment', id: card.id, answer: 'maybe' }), IllegalActionError)
  assert.throws(() => engine.act({ type: 'answer_judgment', id: 'j99', answer: 'yes' }), IllegalActionError)
  assert.equal(engine.state().judgments!.pending.length, 1)
})

test('the player can answer no and the procedure continues from that answer', (t) => {
  const engine = campaign(t)([4])
  const card = runScout(engine)[1]!.judgment as Card

  engine.act({ type: 'answer_judgment', id: card.id, answer: 'no' })

  assert.equal(engine.state().progress, 0)
})

test('the referee can raise a judgment call outside any procedure', (t) => {
  const engine = campaign(t)()
  const command = {
    type: 'judgment',
    category: 'progress.marks',
    question: 'Does talking to the guard mark progress?',
    suggestion: 'no',
    reason: 'Nothing was learned.',
  }

  const card = engine.act(command, 'referee')[0]!.judgment as Card
  assert.deepEqual(engine.state().judgments!.pending, [card])
  assert.equal(card.resume, null)
  assert.equal(engine.act({ type: 'answer_judgment', id: card.id, answer: 'yes' })[0]!.answer, 'yes')

  engine.changeSetting('judgment', 'progress.marks', 'referee')
  assert.deepEqual(engine.act(command, 'referee').map((e) => e.type), ['judgment_decided'])
})

test('an unknown category is refused', (t) => {
  const engine = campaign(t)()
  assert.throws(
    () => engine.act({ type: 'judgment', category: 'x', question: 'q', suggestion: 's', reason: 'r' }, 'referee'),
    { name: 'IllegalActionError', message: "no judgment call category 'x' (known: ose.rules, ose.check_against, progress.marks)" },
  )
})

test('a procedure lists the judgment categories it can raise', (t) => {
  const rows: Record<string, Record<string, unknown>> = Object.fromEntries(campaign(t)().procedures().map((p) => [p.name as string, p]))

  assert.deepEqual(rows['progress.scout']!.judgment_categories, ['progress.marks'])
  assert.deepEqual(rows['ose.search']!.judgment_categories, [])
})

test('a pending card keeps raised_by as the python state does', (t) => {
  const engine = campaign(t)([4])

  const card = runScout(engine)[1]!.judgment as Card

  assert.deepEqual(Object.keys(card), ['id', 'category', 'question', 'suggestion', 'reason', 'options', 'resume', 'raised_by'])
  assert.equal(card.raised_by, 'player')
  assert.deepEqual(card.resume, {
    procedure: 'progress.scout', inputs: {}, target: null, data: { roll: 4 },
  })
})

test('an answer is stripped as Python strip() strips it before it is checked against the options', (t) => {
  const engine = campaign(t)([4])
  const card = runScout(engine)[1]!.judgment as Card

  assert.throws(() => engine.act({ type: 'answer_judgment', id: card.id, answer: '﻿yes' }), { message: "the answer must be one of yes, no, got '\\ufeffyes'" })
  assert.equal(engine.act({ type: 'answer_judgment', id: card.id, answer: '\x1fyes\x85' })[0]!.answer, 'yes')
})
