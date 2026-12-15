/**
 * Tests for `Engine` through `act`, `state` and `availableActions`. Ported from `tests/test_harness_engine.py`. The
 * last tests come from the spike of #136.
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { CampaignPaths, loadJson, STATE_VERSION, writeJson } from '../src/campaign.ts'
import * as combatFrame from '../src/combat.ts'
import { openCampaign } from '../src/engine.ts'
import { CampaignVersionError, IllegalActionError, PluginError, UnknownCommandError } from '../src/errors.ts'
import { readHistory } from '../src/history.ts'
import { fog, partyArea } from '../src/mapstate.ts'
import { PLAYER } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { State } from '../src/state.ts'
import { bareEngine, BUILTIN_PLUGINS, lairEngine, lairPlugin, makeCampaign, oseEngine, reopen, tempFolder, testPlugin } from './fixtures.ts'

test('open campaign keeps the dice it is given', (t) => {
  const root = makeCampaign(join(tempFolder(t), 'campaign'))
  const dice = new ScriptedDice([4])
  const engine = openCampaign(root, dice, {})
  assert.equal(engine.dice, dice)
  assert.equal(engine.dice.roll(1, 6), 4)
})

test('move to a connected area changes the party position', (t) => {
  const engine = oseEngine(t)

  const events = engine.act({ type: 'move', to: 'hall' })

  const moved = events.find((e) => e.type === 'moved')!
  assert.deepEqual([moved.from, moved.to], ['gate', 'hall'])
  assert.equal(partyArea(engine.state()), 'hall')
})

test('a move without a connection is refused and changes nothing', (t) => {
  const engine = oseEngine(t)
  const before = engine.state()

  assert.throws(() => engine.act({ type: 'move', to: 'crypt' }), IllegalActionError)

  assert.deepEqual(engine.state(), before)
})

test('entering an unexplored area explores it', (t) => {
  const engine = oseEngine(t)
  assert.equal(fog(engine.state(), 'hall'), 'hidden')

  const events = engine.act({ type: 'move', to: 'hall' })

  assert.deepEqual(events[0], { type: 'area_revealed', area: 'hall', text: 'New area: Long Hall.' })
  assert.equal(fog(engine.state(), 'hall'), 'explored')
})

test('entering a known area explores it', (t) => {
  const root = makeCampaign(join(tempFolder(t), 'campaign'))
  const paths = new CampaignPaths(root)
  const state = loadJson<State>(paths.state)
  state.maps['level-1']!.areas.hall!.fog = 'known'
  writeJson(paths.state, state)
  const engine = reopen(root)

  const events = engine.act({ type: 'move', to: 'hall' })

  assert.equal(events[0]!.type, 'area_revealed')
  assert.equal(fog(engine.state(), 'hall'), 'explored')
})

test('a new campaign saves its state with the version', (t) => {
  const state = loadJson<State>(new CampaignPaths(makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['ose'] })).state)

  assert.equal(state.version, STATE_VERSION)
  assert.equal(state.active_map, 'level-1')
  assert.ok(!Object.hasOwn(state.party, 'area'))
})

for (const version of [null, STATE_VERSION + 1]) {
  test(`a campaign in another save format is refused [${version}]`, (t) => {
    const root = makeCampaign(join(tempFolder(t), 'campaign'))
    const paths = new CampaignPaths(root)
    const state = loadJson<Record<string, unknown>>(paths.state)
    if (version === null) delete state.version
    else state.version = version
    writeJson(paths.state, state)

    assert.throws(
      () => reopen(root),
      (e) => e instanceof CampaignVersionError && e.message.includes('Start a new campaign.') === (version === null),
    )
  })
}

test('available actions offer one move per exit of the current area', (t) => {
  const engine = oseEngine(t)
  engine.act({ type: 'move', to: 'hall' })

  const actions = Object.fromEntries(engine.availableActions().filter((a) => a.command.type === 'move').map((a) => [a.id, a]))

  assert.deepEqual(new Set(Object.keys(actions)), new Set(['move:gate', 'move:crypt']))
  assert.equal(actions['move:gate']!.label, 'Go to Gatehouse')
  assert.equal(actions['move:crypt']!.label, 'Take the north stair')
  assert.deepEqual(actions['move:crypt']!.command, { type: 'move', to: 'crypt' })
})

test('running an available action command moves the party', (t) => {
  const engine = oseEngine(t)
  const [action, ...others] = engine.availableActions().filter((a) => a.command.type === 'move')
  assert.equal(others.length, 0)

  engine.act(action!.command)

  assert.equal(partyArea(engine.state()), 'hall')
})

test('state survives reopening the campaign', (t) => {
  const root = makeCampaign(join(tempFolder(t), 'campaign'))
  reopen(root).act({ type: 'move', to: 'hall' })

  assert.equal(partyArea(reopen(root).state()), 'hall')
})

test('an unknown command type raises', (t) => {
  assert.throws(() => bareEngine(t).act({ type: 'dance' }), UnknownCommandError)
})

test('a campaign naming an unknown plugin fails to open', (t) => {
  const root = makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['x'] })

  assert.throws(() => reopen(root), { name: 'PluginError', message: "unknown plugin 'x' (known: fake, flextale, mythic, ose)" })
})

test('two plugins cannot claim the same command', (t) => {
  const root = makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['one', 'two'] })
  const claim = (name: string) => () => testPlugin(name, 'module', (registry) => registry.addCommand('roll', () => []))

  assert.throws(() => reopen(root, new ScriptedDice([]), { one: claim('one'), two: claim('two') }), PluginError)
  const twice = makeCampaign(join(tempFolder(t), 'twice'), { plugins: ['ose', 'ose-again'] })
  assert.throws(() => reopen(twice, new ScriptedDice([]), { 'ose-again': BUILTIN_PLUGINS.ose! }), PluginError)
})

test('a move appends its event text to the session raw log', (t) => {
  const engine = oseEngine(t)

  engine.act({ type: 'move', to: 'hall' })
  engine.act({ type: 'move', to: 'gate' })

  const log = readFileSync(engine.paths.rawLog(1), 'utf8')
  assert.deepEqual(log.split('\n').filter((line) => line.startsWith('- ')), [
    '- New area: Long Hall.',
    '- The Referee must answer: the party enters Long Hall, an area it has not explored',
    '- The party moves from Gatehouse to Long Hall.',
    '- Turn 1.',
    '- The party moves from Long Hall to Gatehouse.',
    '- Turn 2.',
  ])
})

test('state note shows the party position after a move', (t) => {
  const engine = oseEngine(t)

  engine.act({ type: 'move', to: 'hall' })

  const note = readFileSync(engine.paths.stateNote, 'utf8')
  assert.ok(note.includes('Written by the engine'))
  assert.ok(note.includes('Position: Long Hall'))
  assert.ok(note.includes('Brannoc'))
})

test('a refused command writes nothing to the vault', (t) => {
  const engine = oseEngine(t)

  assert.throws(() => engine.act({ type: 'move', to: 'crypt' }), IllegalActionError)

  assert.ok(!existsSync(engine.paths.rawLog(1)))
})

/** A plugin whose `roll` command reports one d6 from the engine's dice. */
const dicePlugin = () => testPlugin('dice_test', 'module', (registry) => {
  registry.addEvent('dice_test.rolled', 'broadcast', 'The test plugin rolled a d6.')
  registry.addCommand('dice_test.roll', (_state, _command, ctx) => {
    const value = ctx.dice.roll(1, 6)
    return [{ type: 'dice_test.rolled', value, text: `Rolled ${value}.` }]
  }, [PLAYER])
})

test('command handlers roll with the injected dice', (t) => {
  const root = makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['ose', 'dice_test'] })
  const engine = reopen(root, new ScriptedDice([4]), { 'dice_test': dicePlugin })

  assert.equal(engine.act({ type: 'dice_test.roll' })[0]!.value, 4)
})

test('the engine collects the referee guides of its plugins', (t) => {
  const [ose, ...others] = oseEngine(t).refereeGuides()
  assert.deepEqual(others, [])
  assert.ok(ose!.includes('OSE'))

  const guide = (name: string) => () => testPlugin(name, 'module', (registry) => registry.addRefereeGuide(`${name} guide`))
  const root = makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['one', 'two'] })

  assert.deepEqual(reopen(root, new ScriptedDice([]), { one: guide('one'), two: guide('two') }).refereeGuides(), ['one guide', 'two guide'])
})

test('a command writes the state, a raw log line for each event, and one chat history entry', (t) => {
  const engine = bareEngine(t)

  const events = engine.act({ type: 'move', to: 'hall' })

  assert.deepEqual(JSON.parse(readFileSync(engine.paths.state, 'utf8')), engine.state())
  assert.equal(readFileSync(engine.paths.rawLog(1), 'utf8'), `# Session 001 raw log\n\n${events.map((e) => `- ${e.text}\n`).join('')}`)
  assert.deepEqual(readHistory(engine.paths), [{ session: 1, type: 'events', events }])
})

test('a command with no type names None, as Python prints it', (t) => {
  assert.throws(() => bareEngine(t).act({}), { name: 'UnknownCommandError', message: "no plugin handles command 'None'" })
})

test('the session card goes into the chat history once per session and leaves the session closed', (t) => {
  const engine = bareEngine(t, { party: [{ name: 'Brannoc', hp: { value: 5, max: 6 }, conditions: ['poisoned'] }] })

  const card = engine.sessionCard()
  engine.sessionCard()

  assert.equal(card.text, 'Session 1 starts. Hand-made keep, Gatehouse. Brannoc: HP 5/6, poisoned.')
  assert.equal(readHistory(engine.paths).length, 1)
  assert.ok(!existsSync(engine.paths.rawLog(1)))
})

test('a move reveals the areas it sees in the order of the saved state, also for integer-like ids', (t) => {
  const engine = bareEngine(t)
  const state = loadJson<State>(engine.paths.state)
  state.maps['level-1']!.areas['10'] = { name: 'Ten', fog: 'hidden', shape: [{ rect: [60, 70, 20, 20] }] }
  state.maps['level-1']!.areas['9'] = { name: 'Nine', fog: 'hidden', shape: [{ rect: [100, 70, 20, 20] }] }
  writeJson(engine.paths.state, state)

  const events = reopen(engine.paths.root).act({ type: 'move', to: 'hall' })

  assert.deepEqual(events.filter((e) => e.type === 'area_known').map((e) => e.area), ['10', '9'])
  assert.deepEqual(Object.keys(loadJson<State>(engine.paths.state).maps['level-1']!.areas), ['gate', 'hall', 'crypt', '10', '9'])
})

test('a chat message is stripped of the characters that Python strip() removes, in the history and the raw log', (t) => {
  const engine = bareEngine(t)

  engine.logChat('Player', '\x1c fs text \x85')
  engine.logChat('Player', '﻿ bom text ﻿')

  assert.deepEqual(readHistory(engine.paths).map((e) => ('text' in e ? e.text : null)), ['fs text', '﻿ bom text ﻿'])
  assert.ok(readFileSync(engine.paths.rawLog(1), 'utf8').endsWith('- Player: fs text\n- Player: ﻿ bom text ﻿\n'))
})

test('the settings rows keep a stored confirm level or judgment owner that is not a string', (t) => {
  const root = lairEngine(t).paths.root
  writeJson(new CampaignPaths(root).campaignSettings, { confirm: { 'lair.roar': 5, 'lair.hide': null }, judgment: { 'lair.questions': 3 } })
  const engine = reopen(root, new ScriptedDice([]), { lair: lairPlugin })

  const levels = Object.fromEntries(engine.settings().confirm.map((row) => [row.procedure, row.level as unknown]))
  assert.equal(levels['lair.roar'], 5)
  assert.equal(levels['lair.hide'], null)
  assert.equal(engine.settings().judgment[0]!.owner, 3)
  assert.equal(engine.procedures().find((p) => p.name === 'lair.roar')!.confirm, 5)
})

test('a campaign whose version is true opens, as Python reads true as 1', (t) => {
  const root = makeCampaign(join(tempFolder(t), 'campaign'))
  const paths = new CampaignPaths(root)
  const state = loadJson<Record<string, unknown>>(paths.state)
  state.version = true
  writeJson(paths.state, state)

  assert.equal(reopen(root).state().active_map, 'level-1')
})

test('rounds of a fight that start each other are refused', (t) => {
  const engine = bareEngine(t, {}, (registry) => {
    registry.addCommand('bare.fight', (state) => [combatFrame.beginRound(combatFrame.start(state))], [PLAYER])
    registry.addTrigger('round_started', (state) => [combatFrame.beginRound(combatFrame.combatOf(state)!)])
  })

  assert.throws(() => engine.act({ type: 'bare.fight' }), { name: 'PluginError', message: 'triggers keep firing each other' })
})
