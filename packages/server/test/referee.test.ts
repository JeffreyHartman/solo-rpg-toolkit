/**
 * Tests for the Referee adapter seam, driven through `ScriptedReferee`. The path guard and the engine tools run here
 * as the Agent SDK adapter runs them, so these tests cover the vault boundary without the SDK. Ported from
 * `tests/test_harness_referee.py`, `test_harness_referee_propose.py`, `test_harness_referee_judgment.py` and
 * `test_harness_referee_ooc_note.py`.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { CampaignPaths, loadJson, writeJson } from '../src/campaign.ts'
import type { Engine } from '../src/engine.ts'
import { partyArea } from '../src/mapstate.ts'
import { UnicodeDecodeError } from '../src/python.ts'
import { NulPathError } from '../src/referee/guard.ts'
import type { State } from '../src/state.ts'
import type { RefereeEvent, ToolResultEvent } from '../src/referee/events.ts'
import { Call, Say, ScriptedReferee, turnsFromJson, type Step } from '../src/referee/scripted.ts'
import { systemPrompt } from '../src/referee/sdk.ts'
import { ENGINE_TOOLS, RefereeTools } from '../src/referee/tools.ts'
import { HAND_MADE_MAP, makeCampaign, tempFolder, openTestCampaign, oseEngine, oseRegistry, one } from './fixtures.ts'

async function runTurn(referee: ScriptedReferee, text = 'I look around.'): Promise<RefereeEvent[]> {
  const events: RefereeEvent[] = []
  for await (const event of referee.turn(text)) events.push(event)
  return events
}

function scripted(engine: Engine, ...turns: Step[][]): ScriptedReferee {
  return new ScriptedReferee(engine, engine.paths, turns)
}

const STATE_HOLDS = 'Unchanged: the <state> block of this turn still holds.'

/** What the state tool answers beside the snapshot. */
const STATE_EXTRAS = ['actions', 'procedures', 'creation', 'judgment_categories', 'map_facts', 'make_procedures', 'stockers']

const toolResults = (events: RefereeEvent[]) => events.filter((e): e is ToolResultEvent => e.type === 'tool_result')

/** The one tool result of a turn with one scripted call. */
async function onlyResult(engine: Engine, step: Step): Promise<ToolResultEvent> {
  const results = toolResults(await runTurn(scripted(engine, [step])))
  assert.equal(results.length, 1)
  return results[0]!
}

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

test('a turn streams text and ends with done', async (t) => {
  const events = await runTurn(scripted(oseEngine(t), [Say('The wind '), Say('howls.')]))

  assert.deepEqual(events.map((e) => [e.type, 'text' in e ? e.text : null]), [['text', 'The wind '], ['text', 'howls.'], ['done', null]])
})

test('each turn receives the player text and a fresh state snapshot', async (t) => {
  const engine = oseEngine(t)
  const referee = scripted(engine, [Say('ok')], [Say('ok')])

  await runTurn(referee, 'first')
  engine.act({ type: 'move', to: 'hall' })
  await runTurn(referee, 'second')

  assert.deepEqual(referee.turnsSeen.map((s) => s.playerInput), ['first', 'second'])
  assert.deepEqual(referee.turnsSeen.map((s) => partyArea(s.snapshot)), ['gate', 'hall'])
})

test('the move tool moves the party through the engine', async (t) => {
  const engine = oseEngine(t)

  const events = await runTurn(scripted(engine, [Call('mcp__engine__move', { to: 'hall' }), Say('You enter.')]))

  const [start, result] = events as [RefereeEvent & { label: string }, ToolResultEvent]
  assert.equal(start.type, 'tool_start')
  assert.equal(start.label, 'Moving to an area')
  assert.ok(result.type === 'tool_result' && result.ok === true)
  assert.deepEqual(result.events.map((e) => e.type), ['area_revealed', 'wake', 'moved', 'time_passed'])
  assert.equal(partyArea(engine.state()), 'hall')
})

test('an illegal move is a failed tool result and the party stays', async (t) => {
  const engine = oseEngine(t)

  const result = await onlyResult(engine, Call('mcp__engine__move', { to: 'crypt' }))

  assert.equal(result.ok, false)
  assert.ok(result.error!.includes('crypt'))
  assert.equal(partyArea(engine.state()), 'gate')
})

for (const [args, label] of [[{ to: 'hall' }, 'Moving to an area'], [{ link: 'down' }, 'Taking the down']] as const) {
  test(`a move with no active map is a failed tool result and the turn goes on [${label}]`, async (t) => {
    const root = makeCampaign(join(tempFolder(t), 'campaign'))
    const paths = new CampaignPaths(root)
    const state = loadJson<State>(paths.state)
    state.active_map = null
    writeJson(paths.state, state)
    const engine = openTestCampaign(root, oseRegistry())

    const events = await runTurn(scripted(engine, [Call('mcp__engine__move', args), Say('Nothing happens.')]))

    assert.deepEqual(events.slice(0, 2).map((e) => [e.type, 'label' in e ? e.label : null]), [['tool_start', label], ['tool_result', null]])
    assert.equal((events[1] as ToolResultEvent).ok, false)
    assert.equal(events.at(-1)!.type, 'done')
  })
}

test('the move tool takes the connection it names', async (t) => {
  const mapData = {
    ...HAND_MADE_MAP,
    connections: [
      { id: 'gate-hall-door', a: 'gate', b: 'hall', label: 'oak door', door: { state: 'locked' as const } },
      { id: 'gate-hall-arch', a: 'gate', b: 'hall', label: 'arch' },
    ],
  }
  const engine = oseEngine(t, [], { mapData }, 'two')

  const result = await onlyResult(engine, Call('mcp__engine__move', { to: 'hall', connection: 'gate-hall-arch' }))

  assert.equal(result.ok, true, result.error)
  assert.equal(partyArea(engine.state()), 'hall')
})

test('a state call as the first tool call of a turn says that the state block holds and gives all the rest', async (t) => {
  const events = await runTurn(scripted(oseEngine(t), [Call('mcp__engine__state', {})]))

  assert.equal((events[0] as { label: string }).label, 'Checking the state')
  const { state, ...rest } = (events[1] as ToolResultEvent).output as Record<string, unknown>
  assert.equal(state, STATE_HOLDS)
  assert.deepEqual(Object.keys(rest), STATE_EXTRAS)
})

test('a state call after a command that changed the state returns the new snapshot', async (t) => {
  const engine = oseEngine(t)
  const state = Call('mcp__engine__state', {})

  const results = toolResults(await runTurn(scripted(engine, [state, Call('mcp__engine__move', { to: 'hall' }), state])))

  const [before, , after] = results.map((result) => result.output as Record<string, unknown>)
  assert.equal(before!.state, STATE_HOLDS)
  assert.equal(partyArea(after!.state as State), 'hall')
  assert.deepEqual(Object.keys(after!), ['state', ...STATE_EXTRAS])
})

test('reading a vault note is allowed and labelled with its vault path', async (t) => {
  const engine = oseEngine(t)
  const note = join(engine.paths.vault, 'NPCs', 'Old Mag.md')
  write(note, 'Mag sells rope.')

  const [start, result] = await runTurn(scripted(engine, [Call('Read', { file_path: note })]))

  assert.equal((start as { label: string }).label, 'Reading NPCs/Old Mag.md')
  assert.equal((result as ToolResultEvent).ok, true)
  assert.ok(((result as ToolResultEvent).output as string).includes('Mag sells rope.'))
})

test('writing a record in the vault is allowed', async (t) => {
  const engine = oseEngine(t)

  const result = await onlyResult(engine, Call('Write', { file_path: 'NPCs/Old Mag.md', content: 'rope' }))

  assert.equal(result.ok, true)
  assert.equal(readFileSync(join(engine.paths.vault, 'NPCs', 'Old Mag.md'), 'utf8'), 'rope')
})

test('the referee folder outside the vault is allowed', async (t) => {
  const engine = oseEngine(t)
  const secret = join(engine.paths.referee, 'Secrets.md')

  const result = await onlyResult(engine, Call('Write', { file_path: secret, content: 'trap' }))

  assert.equal(result.ok, true)
  assert.equal(readFileSync(secret, 'utf8'), 'trap')
})

const CONVERSATION_CALLS: [string, Record<string, unknown>][] = [
  ['Read', { file_path: 'conversations/sessions.json' }],
  ['Write', { file_path: 'conversations/sessions.json', content: '{}' }],
  ['Edit', { file_path: 'conversations/sessions.json', old_string: '{', new_string: '[' }],
  ['Grep', { glob: '*.jsonl', path: 'conversations' }],
  ['Glob', { pattern: 'conversations/*.jsonl' }],
  ['Grep', { pattern: 'trap', path: '.' }],
  ['Glob', { pattern: '**/*', path: '.' }],
]

for (const [tool, toolInput] of CONVERSATION_CALLS) {
  test(`the saved conversations in the referee folder are denied [${tool}-${JSON.stringify(toolInput)}]`, async (t) => {
    const engine = oseEngine(t)
    const { paths } = engine
    write(join(paths.conversations, 'sessions.json'), '{}')
    const inside = Object.fromEntries(
      Object.entries(toolInput).map(([k, v]) => [k, ['file_path', 'path', 'pattern'].includes(k) ? join(paths.referee, v as string) : v]),
    )

    const result = await onlyResult(engine, Call(tool, inside))

    assert.equal(result.denied, true)
    assert.ok(result.error!.includes('conversation'))
    assert.equal(readFileSync(join(paths.conversations, 'sessions.json'), 'utf8'), '{}')
  })
}

const DOT_DOT_CALLS: [string, Record<string, unknown>][] = [
  ['Read', { file_path: '../campaign.json' }],
  ['Read', { file_path: 'NPCs/../../campaign.json' }],
  ['Write', { file_path: '../escape.md', content: 'x' }],
  ['Grep', { pattern: 'secret', path: '..' }],
  ['Glob', { pattern: '../**/*.json' }],
  ['Grep', { pattern: 'x', glob: '../*.json' }],
]

for (const [tool, toolInput] of DOT_DOT_CALLS) {
  test(`dot dot paths are denied [${tool}-${JSON.stringify(toolInput)}]`, async (t) => {
    const engine = oseEngine(t)

    const result = await onlyResult(engine, Call(tool, toolInput))

    assert.ok(result.ok === false && result.denied === true)
    assert.ok(!existsSync(join(engine.paths.root, 'escape.md')))
  })
}

const OUTSIDE_CALLS: [string, Record<string, unknown>][] = [
  ['Read', { file_path: '/etc/hostname' }],
  ['Read', { file_path: '~/.claude/CLAUDE.md' }],
  ['Write', { file_path: '/tmp/referee_escape.md', content: 'x' }],
  ['Glob', { pattern: '/home/*/.claude/*.md' }],
  ['Glob', { pattern: '*.md', path: '/etc' }],
  ['Grep', { pattern: 'x', path: '/' }],
]

for (const [tool, toolInput] of OUTSIDE_CALLS) {
  test(`absolute paths outside the vault are denied [${tool}-${JSON.stringify(toolInput)}]`, async (t) => {
    assert.equal((await onlyResult(oseEngine(t), Call(tool, toolInput))).denied, true)
  })
}

const BRACE_CALLS: [string, Record<string, unknown>][] = [
  ['Glob', { pattern: '{/etc/*,x}' }],
  ['Glob', { pattern: '{x,/etc/*}' }],
  ['Glob', { pattern: '{NPCs,{a,../..}}/*.md' }],
  ['Glob', { pattern: '{,/}etc/*' }],
  ['Glob', { pattern: '{/etc/*,x' }],
  ['Grep', { pattern: 'x', glob: '{/home/*/.ssh/*,*.md}' }],
]

for (const [tool, toolInput] of BRACE_CALLS) {
  test(`every brace alternative of a glob must stay in the vault [${JSON.stringify(toolInput)}]`, async (t) => {
    assert.equal((await onlyResult(oseEngine(t), Call(tool, toolInput))).denied, true)
  })
}

test('a brace glob whose alternatives stay in the vault is allowed', async (t) => {
  assert.equal((await onlyResult(oseEngine(t), Call('Glob', { pattern: '{NPCs,Locations}/*.md' }))).ok, true)
})

test('the campaign folder around the vault is denied', async (t) => {
  const engine = oseEngine(t)

  assert.equal((await onlyResult(engine, Call('Read', { file_path: engine.paths.state }))).denied, true)
})

test('a symlink out of the vault is denied', async (t) => {
  const engine = oseEngine(t)
  const outside = join(tempFolder(t), 'outside.md')
  writeFileSync(outside, 'canary')
  mkdirSync(engine.paths.vault, { recursive: true })
  symlinkSync(outside, join(engine.paths.vault, 'lore.md'))
  const referee = scripted(engine, [Call('Read', { file_path: 'lore.md' }), Call('Write', { file_path: 'lore.md', content: 'x' })])

  const [read, written] = toolResults(await runTurn(referee))

  assert.ok(read!.denied && !JSON.stringify(read).includes('canary'))
  assert.equal(written!.denied, true)
  assert.equal(readFileSync(outside, 'utf8'), 'canary')
})

test('a symlinked folder out of the vault is denied', async (t) => {
  const engine = oseEngine(t)
  const elsewhere = join(tempFolder(t), 'elsewhere')
  mkdirSync(elsewhere)
  mkdirSync(engine.paths.vault, { recursive: true })
  symlinkSync(elsewhere, join(engine.paths.vault, 'Handouts'))

  const result = await onlyResult(engine, Call('Write', { file_path: 'Handouts/new.md', content: 'x' }))

  assert.equal(result.denied, true)
  assert.ok(!existsSync(join(elsewhere, 'new.md')))
})

/** A campaign after a move into the hall, whose `State.md` says so. */
function movedEngine(t: TestContext): Engine {
  const engine = oseEngine(t)
  engine.act({ type: 'move', to: 'hall' })
  return engine
}

test('engine written files cannot be written or edited', async (t) => {
  const engine = movedEngine(t)
  const { paths } = engine
  const before = readFileSync(paths.stateNote, 'utf8')
  const referee = scripted(engine, [
    Call('Write', { file_path: 'State.md', content: 'hp: 999' }),
    Call('Edit', { file_path: paths.stateNote, old_string: 'Long Hall', new_string: 'Throne' }),
    Call('Write', { file_path: 'Sessions/Raw/Session 001.md', content: 'rewritten' }),
    Call('Write', { file_path: 'NPCs/../State.md', content: 'hp: 999' }),
  ])

  const results = toolResults(await runTurn(referee))

  assert.deepEqual(results.map((r) => r.denied), [true, true, true, true])
  assert.equal(readFileSync(paths.stateNote, 'utf8'), before)
  assert.ok(!readFileSync(paths.rawLog(1), 'utf8').includes('rewritten'))
})

const INSIDE_CALLS: [string, (p: CampaignPaths) => Record<string, unknown>][] = [
  ['Read', (p) => ({ file_path: join(p.vault, 'Home.md') })],
  ['Write', (p) => ({ file_path: join(p.vault, 'NPCs', 'Old Mag.md'), content: 'rope' })],
  ['Edit', (p) => ({ file_path: join(p.vault, 'Home.md'), old_string: '#', new_string: '#' })],
  ['Read', (p) => ({ file_path: join(p.referee, 'Secrets.md') })],
  ['Edit', (p) => ({ file_path: join(p.referee, 'Secrets.md'), old_string: 'trap', new_string: 'pit' })],
  ['Glob', (p) => ({ pattern: `${p.vault}/NPCs/*.md` })],
  ['Glob', (p) => ({ pattern: '*.md', path: p.referee })],
  ['Grep', (p) => ({ pattern: 'trap', path: p.referee, glob: '*.md' })],
  ['Grep', (p) => ({ pattern: 'x', path: join(p.vault, 'NPCs') })],
]

INSIDE_CALLS.forEach(([tool, makeInput], i) => {
  test(`absolute paths inside the vault or the referee folder are allowed [${tool}-${i}]`, async (t) => {
    const engine = oseEngine(t)
    const referee = scripted(engine, [Call(tool, makeInput(engine.paths))])
    write(join(engine.paths.vault, 'Home.md'), '# Home\n')
    write(join(engine.paths.referee, 'Secrets.md'), 'trap')

    const result = one(toolResults(await runTurn(referee)))

    assert.equal(result.ok, true, result.error)
  })
})

test('engine written files are denied by absolute path', async (t) => {
  const engine = movedEngine(t)
  const { paths } = engine
  const [stateNote, rawLog] = [readFileSync(paths.stateNote, 'utf8'), readFileSync(paths.rawLog(1), 'utf8')]
  const referee = scripted(engine, [
    Call('Write', { file_path: paths.stateNote, content: 'hp: 999' }),
    Call('Write', { file_path: paths.rawLog(1), content: 'rewritten' }),
    Call('Edit', { file_path: paths.rawLog(1), old_string: '-', new_string: '+' }),
    Call('Write', { file_path: join(paths.vault, 'Sessions', 'Raw', 'Session 002.md'), content: 'x' }),
    Call('Write', { file_path: paths.refereeLog(1), content: 'x' }),
  ])

  const results = toolResults(await runTurn(referee))

  assert.deepEqual(results.map((r) => r.denied), [true, true, true, true, true])
  assert.equal(readFileSync(paths.stateNote, 'utf8'), stateNote)
  assert.equal(readFileSync(paths.rawLog(1), 'utf8'), rawLog)
  assert.ok(!existsSync(paths.rawLog(2)))
})

test('engine written files can still be read', async (t) => {
  const result = await onlyResult(movedEngine(t), Call('Read', { file_path: 'State.md' }))

  assert.equal(result.ok, true)
  assert.ok((result.output as string).includes('Long Hall'))
})

for (const tool of ['Bash', 'WebFetch', 'Agent', 'Skill', 'NotebookEdit', 'mcp__other__thing']) {
  test(`tools outside the referee set are denied [${tool}]`, async (t) => {
    const result = await onlyResult(oseEngine(t), Call(tool, { command: 'cat /etc/hostname' }))

    assert.equal(result.denied, true)
    assert.equal(result.error, `The Referee has no ${tool} tool.`)
  })
}

test('a scripted read and edit read a file with \\r\\n or \\r line ends as Python read_text() does', async (t) => {
  const engine = oseEngine(t)
  const note = join(engine.paths.vault, 'NPCs', 'C.md')
  write(note, 'a\r\nb\rc\nd X X')

  const [read, edit] = toolResults(
    await runTurn(scripted(engine, [Call('Read', { file_path: 'NPCs/C.md' }), Call('Edit', { file_path: 'NPCs/C.md', old_string: 'a\nb', new_string: 'ab' })])),
  )

  assert.equal(read!.output, 'a\nb\nc\nd X X')
  assert.equal(edit!.ok, true)
  assert.equal(readFileSync(note, 'utf8'), 'ab\nc\nd X X')
})

test('a file tool with no path is denied', async (t) => {
  assert.equal((await onlyResult(oseEngine(t), Call('Write', { content: 'x' }))).denied, true)
})

test('a turn with no script left only ends', async (t) => {
  assert.deepEqual((await runTurn(scripted(oseEngine(t)))).map((e) => e.type), ['done'])
})

test('a scripted pause holds the turn open and streams nothing', async (t) => {
  const [turn] = turnsFromJson([[{ say: 'Wait.' }, { pause: 0.05 }, { say: 'Go.' }]])

  const events = await runTurn(scripted(oseEngine(t), turn!))

  assert.deepEqual(events.map((e) => ('text' in e ? e.text : null)), ['Wait.', 'Go.', null])
})

test('a referee move produces the same events as the player step', async (t) => {
  const playerEngine = oseEngine(t, [], {}, 'player')
  const refereeEngine = oseEngine(t, [], {}, 'referee')

  const playerEvents = playerEngine.act({ type: 'move', to: 'hall' }, 'player')
  const result = await onlyResult(refereeEngine, Call('mcp__engine__move', { to: 'hall' }))

  assert.deepEqual(result.events, playerEvents)
  assert.equal(partyArea(refereeEngine.state()), 'hall')
  assert.equal(partyArea(playerEngine.state()), 'hall')
})

test('a search of the referee folder is labeled without its pattern', async (t) => {
  const engine = oseEngine(t)

  const events = await runTurn(scripted(engine, [Call('Grep', { pattern: 'trapdoor', path: engine.paths.referee }), Say('Hm.')]))

  assert.equal((events.find((e) => e.type === 'tool_start') as { label: string }).label, "Searching the Referee's secret notes")
})

test('a glob and a grep in the vault succeed with no effect', async (t) => {
  const engine = oseEngine(t)

  const results = toolResults(await runTurn(scripted(engine, [Call('Glob', { pattern: '*.md' }), Call('Grep', { pattern: 'x' })])))

  assert.deepEqual(results.map((r) => [r.ok, r.output]), [[true, 'ok'], [true, 'ok']])
})

test('an engine tool name that no tool has is a failed tool result', async (t) => {
  for (const name of ['constructor', '__proto__', 'nothing']) {
    const result = await onlyResult(oseEngine(t, [], {}, name), Call(`mcp__engine__${name}`, {}))

    assert.deepEqual([result.ok, result.denied, result.error], [false, false, `no engine tool 'mcp__engine__${name}'`])
  }
})

test('a read of a missing file fails the turn with the python file error', async (t) => {
  const engine = oseEngine(t)

  await assert.rejects(runTurn(scripted(engine, [Call('Read', { file_path: 'NPCs/Nobody.md' })])), {
    name: 'OSError',
    message: `[Errno 2] No such file or directory: '${join(engine.paths.vault, 'NPCs', 'Nobody.md')}'`,
  })
})

test('a read of a file that is not UTF-8 fails the turn with UnicodeDecodeError, not a file error', async (t) => {
  const engine = oseEngine(t)
  writeFileSync(join(engine.paths.vault, 'NPCs', 'Latin.md'), Buffer.from('caf\xe9', 'latin1'))

  await assert.rejects(runTurn(scripted(engine, [Call('Read', { file_path: 'NPCs/Latin.md' })])), UnicodeDecodeError)
})

test('a read of a path with a NUL byte fails the turn in the guard, not with a file error', async (t) => {
  const engine = oseEngine(t)

  await assert.rejects(runTurn(scripted(engine, [Call('Read', { file_path: 'NPCs/a\0b.md' })])), NulPathError)
})

// The propose tool (test_harness_referee_propose.py)

const FORCE_DOOR = { procedure: 'ose.ability_check', inputs: { member: 'c1', ability: 'STR', target: 12 }, reason: 'Brannoc forces the stuck door.' }

test('proposing a confirm procedure leaves a proposal for the player', async (t) => {
  const engine = oseEngine(t)

  const [start, result] = await runTurn(scripted(engine, [Call('mcp__engine__propose', FORCE_DOOR)]), 'I force the door.') as [
    { label: string }, ToolResultEvent,
  ]

  assert.equal(start.label, 'Proposing Ability check')
  assert.equal(result.ok, true)
  assert.deepEqual(result.events.map((e) => e.type), ['proposal'])
  const output = result.output as { status: string; proposal: { id: string } }
  assert.equal(output.status, 'waiting for the player')
  assert.equal(output.proposal.id, (engine.state().proposals!.pending[0] as { id: string }).id)
})

test('proposing an auto procedure runs it and returns its card', async (t) => {
  const engine = oseEngine(t, [1])
  const search = { procedure: 'ose.search', inputs: {}, reason: 'Brannoc checks the walls.' }

  const result = await onlyResult(engine, Call('mcp__engine__propose', search))

  const output = result.output as { status: string; events: unknown }
  assert.equal(output.status, 'ran')
  assert.equal(result.events[0]!.type, 'mechanics')
  assert.deepEqual(output.events, result.events)
})

test('a proposal with a bad input is a failed tool result', async (t) => {
  const engine = oseEngine(t)
  const bad = { ...FORCE_DOOR, inputs: { member: 'c1', ability: 'LUCK', target: 12 } }

  const result = await onlyResult(engine, Call('mcp__engine__propose', bad))

  assert.equal(result.ok, false)
  assert.ok(result.error!.includes('ability'))
  assert.deepEqual(engine.state().proposals!.pending, [])
})

test('the state tool lists the procedures the referee can propose', async (t) => {
  const result = await onlyResult(oseEngine(t), Call('mcp__engine__state', {}))

  const procedures = (result.output as { procedures: Record<string, unknown>[] }).procedures
  const check = procedures.find((p) => p.name === 'ose.ability_check') as { confirm: string; target: boolean; inputs: { ability: { choices: string[] } } }
  assert.equal(check.confirm, 'confirm')
  assert.equal(check.target, true)
  assert.deepEqual(check.inputs.ability.choices, ['STR', 'INT', 'WIS', 'DEX', 'CON', 'CHA'])
})

test('the propose tool tells the referee to use only the listed inputs', () => {
  const tool = ENGINE_TOOLS.find((each) => each.name === 'propose')!

  assert.ok(tool.description.includes('Use only the inputs that `procedures` in the state tool lists'))
  assert.ok(tool.description.includes('pass {} for a procedure with no inputs'))
})

// The judgment_call tool (test_harness_referee_judgment.py). The server test is in server-referee.test.ts.

const ARGS = {
  category: 'ose.rules',
  question: 'Does the rope hold the whole party?',
  suggestion: 'yes',
  reason: 'The rope is new and the party is small.',
}

test('the referee tool leaves a card for the player when the player owns the category', async (t) => {
  const engine = oseEngine(t)

  const [start, result] = await runTurn(scripted(engine, [Call('mcp__engine__judgment_call', ARGS)]), 'We climb.') as [
    { label: string }, ToolResultEvent,
  ]

  assert.equal(start.label, 'Raising a judgment call')
  assert.equal((result.output as { status: string }).status, 'waiting for the player')
  assert.deepEqual(result.events.map((e) => e.type), ['judgment_call'])
  assert.equal((engine.state().judgments!.pending[0] as { suggestion: string }).suggestion, 'yes')
})

test('the referee tool reports its logged decision when the referee owns the category', async (t) => {
  const engine = oseEngine(t)
  engine.changeSetting('judgment', 'ose.rules', 'referee')

  const result = await onlyResult(engine, Call('mcp__engine__judgment_call', ARGS))

  assert.deepEqual(result.output, { status: 'decided', answer: 'yes', reason: ARGS.reason })
  assert.deepEqual(engine.state().judgments!.pending, [])
})

test('the referee tool refuses a judgment call with a missing or null suggestion and keeps no card', (t) => {
  const engine = oseEngine(t)
  const tools = new RefereeTools(engine, engine.paths)
  const { suggestion: _suggestion, ...missing } = ARGS

  for (const args of [missing, { ...ARGS, suggestion: null }]) {
    assert.throws(() => tools.runEngine('judgment_call', args), { message: 'a judgment call needs a suggestion' })
  }
  assert.deepEqual(engine.state().judgments!.pending, [])
})

test('an unknown category is a failed tool result and the state tool lists the known ones', async (t) => {
  const engine = oseEngine(t)

  const [bad, state] = toolResults(await runTurn(scripted(engine, [
    Call('mcp__engine__judgment_call', { ...ARGS, category: 'x' }),
    Call('mcp__engine__state', {}),
  ])))

  assert.equal(bad!.ok, false)
  const categories = (state!.output as { judgment_categories: { category: string; owner: string }[] }).judgment_categories
  assert.deepEqual([categories[0]!.category, categories[0]!.owner], ['ose.rules', 'ask'])
})

// The out_of_character_note tool (test_harness_referee_ooc_note.py)

const NOTE = 'None of my tools can add a new light source.'

test('a note is its own event type apart from the narration', async (t) => {
  const engine = oseEngine(t)

  const events = await runTurn(scripted(engine, [Call('mcp__engine__out_of_character_note', { text: NOTE }), Say('The corridor stays dark.')]))

  assert.deepEqual(events.map((e) => e.type), ['tool_start', 'tool_result', 'text', 'done'])
  assert.equal((events[0] as { label: string }).label, 'Noting a harness gap')
  assert.deepEqual((events[1] as ToolResultEvent).events, [{ type: 'ooc_note', text: NOTE }])
  assert.equal((events[2] as { text: string }).text, 'The corridor stays dark.')
})

test('a note goes to the raw log marked out of character', async (t) => {
  const engine = oseEngine(t)

  await runTurn(scripted(engine, [Call('mcp__engine__out_of_character_note', { text: NOTE })]))

  assert.ok(readFileSync(engine.paths.rawLog(engine.state().session), 'utf8').includes(`- Referee (out of character): ${NOTE}`))
})

test('a note is stripped as Python strip() strips it', async (t) => {
  const result = await onlyResult(oseEngine(t), Call('mcp__engine__out_of_character_note', { text: '\x1f x \x85' }))

  assert.deepEqual(result.events, [{ type: 'ooc_note', text: 'x' }])
})

test('an empty note is refused', async (t) => {
  for (const text of ['  ', 0, [], null]) {
    const result = await onlyResult(oseEngine(t, [], {}, `empty-${JSON.stringify(text)}`), Call('mcp__engine__out_of_character_note', { text }))

    assert.equal(result.ok, false, JSON.stringify(text))
  }
})

test('the prompt asks for the gm voice and names the note tool', (t) => {
  const prompt = systemPrompt([], new CampaignPaths(makeCampaign(join(tempFolder(t), 'campaign'))))

  assert.ok(prompt.includes('game master'))
  assert.ok(prompt.includes('mcp__engine__out_of_character_note'))
})

test('the prompt tells the Referee to take an out-of-character interpretation as fact', (t) => {
  const prompt = systemPrompt([], new CampaignPaths(makeCampaign(join(tempFolder(t), 'campaign'))))

  assert.match(prompt, /out-of-character message[^\n]*interpretation[^\n]*as a fact of the fiction/)
})
