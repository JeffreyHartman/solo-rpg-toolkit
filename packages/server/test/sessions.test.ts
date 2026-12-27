/**
 * Tests for sessions: `Engine.newSession`, the session opening, the session card, and the Referee's session requests.
 * Ported from `tests/test_harness_sessions.py`.
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { writeJson } from '../src/campaign.ts'
import { SessionError, SettingError } from '../src/errors.ts'
import { readHistory } from '../src/history.ts'
import { endSessionRequest, recapRequest } from '../src/referee/base.ts'
import { Call, ScriptedReferee } from '../src/referee/scripted.ts'
import { bareEngine, refused, runTurn, oseEngine, openOse } from './fixtures.ts'

test('a new session after play ends the raw log and starts the next session', (t) => {
  const e = oseEngine(t)
  const paths = e.paths
  e.act({ type: 'move', to: 'hall' })

  const events = e.newSession()

  assert.deepEqual(events.map((ev) => ev.type), ['session_ended'])
  assert.equal(e.state().session, 2)
  assert.equal(openOse(paths.root).state().session, 2)
  assert.ok(readFileSync(paths.rawLog(1), 'utf8').includes('Session 1 ends.'))
  assert.ok(!existsSync(paths.rawLog(2)))
  assert.ok(readFileSync(paths.stateNote, 'utf8').includes('Session: 2'))
})

test('a new session with nothing played keeps the session number', (t) => {
  const e = oseEngine(t)

  assert.deepEqual(e.newSession(), [])
  assert.equal(e.state().session, 1)
})

test('the first turn of a conversation opens the session from the vault', async (t) => {
  const e = oseEngine(t)
  const referee = new ScriptedReferee(e, e.paths)

  await runTurn(referee, 'first')
  await runTurn(referee, 'second')

  const [first, second] = referee.turnsSeen
  assert.ok(first!.prompt.includes('<session>') && first!.prompt.includes('Home.md'))
  assert.ok(first!.prompt.includes('"area": "gate"') && first!.prompt.endsWith('first'))
  assert.ok(!second!.prompt.includes('<session>'))
})

test('a new conversation reads the last clean session note', async (t) => {
  const e = oseEngine(t)
  const paths = e.paths
  e.act({ type: 'move', to: 'hall' })
  writeFileSync(join(paths.vault, 'Sessions', 'Session 001 - The Gate.md'), '# The Gate\n')
  e.newSession()
  const referee = new ScriptedReferee(e, paths)
  await runTurn(referee, 'before')

  await referee.newSession()
  await runTurn(referee, 'after')

  const after = referee.turnsSeen.at(-1)!
  assert.equal(after.conversation, referee.turnsSeen[0]!.conversation + 1)
  assert.ok(after.prompt.includes('Session 2'))
  assert.ok(after.prompt.includes('Sessions/Session 001 - The Gate.md'))
  assert.ok(after.prompt.includes('"area": "hall"'))
})

test('the scripted turn context lists the prompt parts and tool results', async (t) => {
  const e = oseEngine(t)
  const referee = new ScriptedReferee(e, e.paths, [[Call('mcp__engine__move', { to: 'hall' })]])

  await runTurn(referee, 'I walk east.')

  const parts = referee.turnContext()
  assert.deepEqual(parts.map((p) => p.label), ['Session opening', 'State snapshot', 'Player input', 'Moving to an area'])
  assert.ok(parts[3]!.text.includes('"area": "hall"'))
})

test('a new campaign runs the referee on sonnet at low effort with a budget', (t) => {
  const referee = bareEngine(t).settings().referee

  assert.deepEqual([referee.model, referee.effort], ['sonnet', 'low'])
  assert.ok(referee.budget > 0)
})

test('referee settings change and persist', (t) => {
  const engine = bareEngine(t)
  engine.changeSetting('referee', 'model', 'opus')
  engine.changeSetting('referee', 'effort', 'high')
  engine.changeSetting('referee', 'budget', 80000)

  assert.deepEqual(openOse(engine.paths.root).settings().referee, { model: 'opus', effort: 'high', budget: 80000 })
})

const BAD_REFEREE_SETTINGS: [string, unknown, string][] = [
  ['model', 'gpt', "model must be one of sonnet, opus, haiku, got 'gpt'"],
  ['effort', 'extreme', "effort must be one of low, medium, high, xhigh, max, got 'extreme'"],
  ['budget', 0, 'budget must be a positive whole number of tokens, got 0'],
  ['budget', 'lots', "budget must be a positive whole number of tokens, got 'lots'"],
  ['budget', true, 'budget must be a positive whole number of tokens, got True'],
  ['voice', 'x', "no Referee setting 'voice'"],
]

for (const [key, value, message] of BAD_REFEREE_SETTINGS) {
  test(`a bad referee setting is refused and saves nothing [${key}-${String(value)}]`, (t) => {
    const engine = bareEngine(t)
    const before = engine.settings().referee

    assert.throws(() => engine.changeSetting('referee', key, value), new SettingError(message))

    assert.deepEqual(engine.settings().referee, before)
  })
}

test('the session card shows the map the area hp and conditions and opens no raw log', (t) => {
  const e = oseEngine(t, [], {
    party: [{ name: 'Brannoc', hp: { value: 5, max: 8 }, conditions: ['poisoned'] }, { name: 'Iska' }],
  })

  const card = e.sessionCard()

  assert.equal(card.type, 'session_started')
  assert.deepEqual([card.session, card.map, card.area], [1, 'Hand-made keep', 'Gatehouse'])
  assert.deepEqual(card.members, [
    { name: 'Brannoc', hp: { value: 5, max: 8 }, conditions: ['poisoned'] },
    { name: 'Iska', hp: null, conditions: [] },
  ])
  assert.equal(card.text, 'Session 1 starts. Hand-made keep, Gatehouse. Brannoc: HP 5/8, poisoned. Iska.')
  assert.deepEqual(readHistory(e.paths).map((entry) => (entry as { events: unknown }).events), [[card]])
  assert.ok(!existsSync(e.paths.rawLog(1)))
})

test('the session card before the party is placed shows only the party', (t) => {
  const e = oseEngine(t)
  writeJson(e.paths.state, { ...e.state(), maps: {}, active_map: null })

  const card = openOse(e.paths.root).sessionCard()

  assert.deepEqual([card.map, card.area], [null, null])
  assert.equal(card.text, 'Session 1 starts. Brannoc.')
})

test('a second start with no play between adds no second card', (t) => {
  const e = oseEngine(t)

  e.sessionCard()
  e.sessionCard()

  assert.equal(readHistory(e.paths).length, 1)
})

test('close without write up starts the next session and records the owed write up', (t) => {
  const e = oseEngine(t)
  e.act({ type: 'move', to: 'hall' })

  const events = e.closeWithoutWriteup()

  assert.deepEqual(events.map((ev) => ev.type), ['session_ended'])
  assert.equal(e.state().session, 2)
  assert.deepEqual(e.owedWriteups(), [1])
  assert.deepEqual(openOse(e.paths.root).owedWriteups(), [1])
})

test('close without write up refuses a session with no play', (t) => {
  const e = oseEngine(t)

  assert.throws(() => e.closeWithoutWriteup(), refused(SessionError, 'no play'))

  assert.equal(e.state().session, 1)
  assert.deepEqual(e.owedWriteups(), [])
})

test('owed write ups list oldest first and a settled one leaves the list', (t) => {
  const e = oseEngine(t)
  e.act({ type: 'move', to: 'hall' })
  e.closeWithoutWriteup()
  e.act({ type: 'move', to: 'gate' })
  e.closeWithoutWriteup()

  assert.deepEqual(e.owedWriteups(), [1, 2])
  e.settleWriteup(1)
  assert.deepEqual(openOse(e.paths.root).owedWriteups(), [2])
})

test('the write up request of an owed session warns against overwriting later sessions', (t) => {
  const e = oseEngine(t)
  e.act({ type: 'move', to: 'hall' })
  const request = (session: number) => endSessionRequest(e.paths, 1, { ...e.state(), session })

  for (const session of [1, 2]) {
    assert.ok(!request(session).includes('later session'))
    assert.ok(request(session).includes('The party stands in Long Hall'))
  }
  assert.ok(request(3).includes('later session'))
  assert.ok(!request(3).includes('Long Hall'))
})

test('the recap names the raw log of each owed session', (t) => {
  const e = oseEngine(t)

  const request = recapRequest(e.paths, { ...e.state(), session: 4 }, [1])

  assert.ok(request.includes('Sessions/Raw/Session 001.md'))
  assert.ok(request.includes('Sessions/Raw/Session 003.md'))
})
