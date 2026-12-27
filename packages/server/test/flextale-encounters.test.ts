/**
 * Tests for FlexTale encounters in new areas, DC targets, treasure and backtracking, through the engine. Ported from
 * `tests/test_harness_flextale_encounters.py`.
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { writeJson } from '../src/campaign.ts'
import type { Engine } from '../src/engine.ts'
import { FlextaleDataError, SettingError } from '../src/errors.ts'
import { activeMap, partyArea } from '../src/mapstate.ts'
import { playerEvents, refereeLine, toldEvents } from '../src/playerview.ts'
import type { Actor, Event, State } from '../src/state.ts'
import { FlextalePlugin, REFEREE_GUIDE } from '../../../plugins/flextale/server/index.ts'
import { pyDict } from '../src/python.ts'
import { PLAYER, type Plugin } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import { areaRoll, DEFAULT_TABLES, encounterState, enter, HOSTILE, makeEngine } from './flextale-fakes.ts'
import { BUILTIN_PLUGINS, reopen, testPlugin, wakes, type NewMember } from './fixtures.ts'

function encounter(engine: Engine) {
  return areaRoll(engine)!
}

function renamed(from: string, to: string, when: (name: string) => boolean) {
  return Object.fromEntries(Object.entries(DEFAULT_TABLES).map(([n, r]) => [when(n) ? n.replace(from, to) : n, r]))
}

test('the first entry to a hall rolls the hallway table and stores no encounter', (t) => {
  const { engine } = makeEngine(t, [3])
  const events = enter(engine)
  assert.deepEqual(events.map((e) => e.type), ['area_revealed', 'mechanics', 'flextale.encounter', 'wake', 'moved', 'time_passed'])
  const current = encounter(engine)
  assert.equal(current.area, 'area-2')
  assert.equal(current.table, 'quickstart/hallway-encounter-a')
  assert.deepEqual(current.outcomes.map((o) => o.kind), ['none'])
})

test('a chamber uses the chamber table and a dead end its own', (t) => {
  let { engine } = makeEngine(t, [1])
  enter(engine, 'chamber')
  assert.equal(encounter(engine).table, 'quickstart/chamber-encounter-a')
  ;({ engine } = makeEngine(t, [1]))
  enter(engine, 'dead-end')
  assert.equal(encounter(engine).table, 'quickstart/dead-end-encounter-a')
})

for (const [roll, kind] of [[13, 'secret'], [9, 'trap']] as const) {
  test(`secret and trap roll their detail table [${roll}-${kind}]`, (t) => {
    const rolls = [roll, 1, ...(kind === 'trap' ? [3] : [])] // a trap also rolls the DC table
    const { engine } = makeEngine(t, rolls)
    enter(engine)
    const outcome = encounter(engine).outcomes[0]!
    assert.equal(outcome.kind, kind)
    assert.ok(outcome.detail!.table.startsWith(`quickstart/${kind === 'trap' ? 'trap' : 'secret-door'}-a`))
  })
}

test('the encounter is in state before the referee sees the events', (t) => {
  const { engine } = makeEngine(t, [9, 1, 3])
  const events = enter(engine)
  const card = events.find((e) => e.type === 'flextale.encounter')!
  assert.deepEqual(card.outcomes, encounter(engine).outcomes)
})

test('the text after a bullet is not part of the name of a monster', (t) => {
  const tables = { ...DEFAULT_TABLES, 'combat-encounter-a': [[1, 20, 'Goblin •   A hint: for the player']] } as typeof DEFAULT_TABLES
  const { engine } = makeEngine(t, [16, 1, ...HOSTILE, 4, 5, 2], { tables })

  const events = enter(engine)

  assert.equal(events.find((e) => e.type === 'encounter')!.monsters, 'Goblin')
})

test('a missing encounter table raises the typed error and changes nothing', (t) => {
  const { engine } = makeEngine(t, [1], { drop: ['hallway-encounter-a'] })
  const before = engine.state()
  assert.throws(() => enter(engine), (e: Error) => e instanceof FlextaleDataError && /hallway-encounter-a/.test(e.message))
  assert.deepEqual(engine.state(), before)
})

test('the difficulty context picks the table letter', (t) => {
  const tables = renamed('-a', '-c', (n) => n.includes('hallway'))
  const { engine } = makeEngine(t, [1], { tables })
  engine.changeSetting('flextale', 'difficulty_context', 'C')
  enter(engine)
  assert.equal(encounter(engine).table, 'quickstart/hallway-encounter-c')
})

test('the difficulty context fact of the active map wins over the setting', (t) => {
  const tables = renamed('-a', '-c', (n) => n.includes('hallway'))
  const { engine } = makeEngine(t, [1], { tables, facts: { 'flextale.difficulty_context': 'C' } })
  engine.changeSetting('flextale', 'difficulty_context', 'B')

  enter(engine)

  assert.equal(encounter(engine).table, 'quickstart/hallway-encounter-c')
})

test('a bad difficulty context is refused', (t) => {
  const { engine } = makeEngine(t, [])
  assert.throws(() => engine.changeSetting('flextale', 'difficulty_context', 'E'), SettingError)
  assert.equal(engine.settings().options!.find((r) => r.key === 'difficulty_context')!.value, 'A')
})

function trapEngine(t: Parameters<typeof makeEngine>[0], rolls: number[], options = {}): Engine {
  const { engine } = makeEngine(t, [9, 1, ...rolls], options) // a trap, first trap row
  enter(engine)
  return engine
}

/** Start the trap check for `c1` as `actor`. */
function trapCheck(engine: Engine, actor: Actor = 'referee'): Event[] {
  return engine.act({ type: 'procedure', name: 'flextale.trap_check', inputs: { member: 'c1' } }, actor)
}

/** Pick `against` for the pending check of the ruleset. */
function pick(engine: Engine, against: string): Event[] {
  const card = engine.state().judgments!.pending[0] as { id: string }
  return engine.act({ type: 'answer_judgment', id: card.id, answer: against })
}

test('a trap rolls the dc table for the difficulty context', (t) => {
  const engine = trapEngine(t, [3])
  const outcome = encounter(engine).outcomes[0]!
  assert.equal(outcome.dc!.table, 'quickstart/difficulty-class-a-osr')
  assert.deepEqual([outcome.dc!.modifier, outcome.edge, outcome.status], [2, 0, 'open'])
})

test('susceptible and resistant dc results reroll with an edge', (t) => {
  const engine = trapEngine(t, [1, 17])
  const outcome = encounter(engine).outcomes[0]!
  assert.deepEqual([outcome.dc!.modifier, outcome.edge], [-2, -1])
})

const SNARE = { ...DEFAULT_TABLES, 'trap-a-osr': [[1, 1, 'Snare: reroll, disadvantage'], [2, 20, 'Pit: Save']] as [number, number, string][] }

test('a trap that rerolls with an edge carries it', (t) => {
  const { engine } = makeEngine(t, [9, 1, 2, 12], { tables: SNARE }) // DC 12 = normal
  enter(engine)
  const outcome = encounter(engine).outcomes[0]!
  assert.deepEqual([outcome.detail!.result, outcome.edge, outcome.dc!.modifier], ['Pit: Save', -1, 0])
})

test('the trap check asks the ruleset for a check and shows the trap to the player', (t) => {
  const engine = trapEngine(t, [3]) // DC +2 on the roll

  const events = trapCheck(engine)

  assert.deepEqual(events.map((e) => e.type), ['check_requested', 'judgment_call'])
  const { type: _type, text: _text, ...request } = events[0]!
  assert.deepEqual(request, { member: 'c1', step: 'easy', reason: 'Brannoc faces the trap: Dart.', source: 'flextale.trap_check', table_text: 'Dart: Save vs breath' })
  assert.ok(stateNote(engine).includes('trap (open): Dart\n'))
})

test('the player gets the name of the trap in a check, and the Referee the whole row', (t) => {
  const engine = trapEngine(t, [12, 10]) // DC normal, then the check die

  const asked = trapCheck(engine)

  assert.ok(refereeLine(asked[0]!).includes('[table row: Dart: Save vs breath]'))
  const { question } = engine.state().judgments!.pending[0] as { question: string }
  assert.ok(question.startsWith('Brannoc faces the trap: Dart. Which'), question)
  pick(engine, 'STR')
  for (const text of [rawLog(engine), stateNote(engine)]) assert.ok(text.includes('Dart') && !text.includes('Dart: Save'), text)
})

test('the check of an obstacle does not show a hidden trap that was rolled before it', (t) => {
  const { engine } = makeEngine(t, [18, 9, 1, 3, 11, 1, 3]) // roll twice: a trap, then an obstacle
  enter(engine)

  assert.match(trapCheck(engine)[0]!.reason as string, /faces the obstacle: Rubble/)

  assert.ok(!stateNote(engine).includes('trap'))
})

test('the FlexTale guide keeps a hidden trap for a search or an act that sets it off', () => {
  assert.match(REFEREE_GUIDE, /`hidden: true` is a secret: describe the area as if it held nothing of the kind/)
  assert.match(REFEREE_GUIDE, /propose the check only when the party searches the area or does something that would set the trap off/)
  assert.doesNotMatch(REFEREE_GUIDE, /A trap or obstacle with status `open` waits for a check/)
})

for (const [dcRolls, step] of [[[3], 'easy'], [[12], 'normal'], [[17], 'very_hard'], [[1, 17], 'extreme'], [[20, 12], 'easy']] as const) {
  test(`the trap check turns the DC and its edge into a check step [${dcRolls.join(', ')}: ${step}]`, (t) => {
    const engine = trapEngine(t, [...dcRolls])

    assert.equal(trapCheck(engine)[0]!.step, step)
  })
}

for (const [dcRolls, check] of [[[3], 'an easy check'], [[12], 'a normal check'], [[1, 17], 'an extreme check']] as const) {
  test(`the trap check names ${check}`, (t) => {
    const engine = trapEngine(t, [...dcRolls])

    assert.equal(trapCheck(engine)[0]!.text, `Brannoc makes ${check} against the trap.`)
  })
}

test('a check that succeeds resolves the obstacle', (t) => {
  const { engine } = makeEngine(t, [11, 1, 3, 12]) // obstacle, DC +2 (easy, -4 in OSE), then the check die
  enter(engine)
  trapCheck(engine, 'player')

  const events = pick(engine, 'STR') // 12 - 4 = 8 against STR 14

  assert.equal(events.find((e) => e.type === 'check_resolved')!.outcome, 'success')
  assert.equal(encounter(engine).outcomes[0]!.status, 'resolved')
  assert.ok(!events.some((e) => e.type === 'wake'))
})

test('a check that the player answers in another area resolves the obstacle that asked for it', (t) => {
  const { engine } = makeEngine(t, [11, 1, 3, 11, 1, 3, 12]) // an obstacle with DC +2 in the hall and in the chamber, then the check die
  enter(engine)
  trapCheck(engine)
  engine.act({ type: 'move', to: 'start' })
  enter(engine, 'chamber')

  pick(engine, 'STR')

  assert.deepEqual([areaRoll(engine, 'area-2')!.outcomes[0]!.status, encounter(engine).outcomes[0]!.status], ['resolved', 'open'])
})

test('a check that fails springs the trap and wakes the Referee', (t) => {
  const engine = trapEngine(t, [12, 10]) // DC normal, then the check die
  trapCheck(engine)

  const events = pick(engine, 'save vs breath') // 10 against breath 15

  assert.equal(encounter(engine).outcomes[0]!.status, 'failed')
  assert.ok(events.some((e) => e.type === 'wake' && e.reason === 'Brannoc fails the check against the trap'))
})

test('a trap check that the Referee proposed wakes it only once the die rolls, also on a success', (t) => {
  const engine = trapEngine(t, [12, 18]) // DC normal, then the check die
  engine.act({ type: 'propose', procedure: 'flextale.trap_check', inputs: { member: 'c1' }, reason: 'The dart flies.' }, 'referee')
  const proposal = engine.state().proposals!.pending[0] as { id: string }

  const confirmed = engine.act({ type: 'answer_proposal', id: proposal.id, answer: 'confirm' })
  const picked = pick(engine, 'save vs breath') // 18 against breath 15

  assert.ok(!confirmed.some((e) => e.type === 'wake'))
  assert.equal(encounter(engine).outcomes[0]!.status, 'resolved')
  assert.equal(picked.filter((e) => e.type === 'wake').length, 1)
})

test('with a ruleset that rolls no check the Referee resolves the trap check and the trap closes', (t) => {
  const { engine } = makeEngine(t, [9, 1, 12], { ruleset: testPlugin('plain', 'ruleset') }) // a trap, the dart, DC normal
  enter(engine)

  const asked = trapCheck(engine)
  engine.act({ type: 'resolve_check', request: 'r1', outcome: 'success', reason: 'Brannoc ducks the dart.' }, 'referee')

  assert.deepEqual(asked.map((e) => e.type), ['check_requested', 'wake'])
  assert.equal(encounter(engine).outcomes[0]!.status, 'resolved')
})

test('a check of another source leaves the trap open', (t) => {
  const engine = trapEngine(t, [12, 19])
  engine.act({ type: 'procedure', name: 'ose.check', inputs: { member: 'c1', step: 'normal' } }, 'referee')

  pick(engine, 'STR')

  assert.equal(encounter(engine).outcomes[0]!.status, 'open')
})

test('the trap check is refused when no trap or obstacle waits for a check, and to the player also for an unfound trap', (t) => {
  const { engine } = makeEngine(t, [3])
  enter(engine)
  const nothing = { name: 'IllegalActionError', message: 'no trap or obstacle waits for a check' }

  assert.throws(() => trapCheck(engine), nothing)
  assert.throws(() => trapCheck(trapEngine(t, [12]), 'player'), nothing)
})

const MONSTER_TRAP = { ...DEFAULT_TABLES, 'trap-a-osr': [[1, 20, 'Monster: Change the threat to combat']] as [number, number, string][] }

test('a combat result leaves a pending combat and an encounter event', (t) => {
  const { engine } = makeEngine(t, [16, 1, ...HOSTILE, 4, 3, 5, 2]) // combat, monsters roll 1, the encounter, then goblin hit points and initiative
  const events = enter(engine)
  const outcome = encounter(engine).outcomes[0]!
  assert.deepEqual([outcome.kind, outcome.status, outcome.detail!.result], ['combat', 'pending', 'Two fake goblins'])
  const encounterEvent = events.find((e) => e.type === 'encounter')!
  assert.deepEqual([encounterEvent.cause, encounterEvent.area, encounterEvent.outcome, encounterEvent.monsters], ['area', 'area-2', 0, 'Two fake goblins'])
})

/** A ruleset that ends an encounter with `brawl.end`, whose fields go into the event. */
const BRAWL = testPlugin('brawl', 'ruleset', (registry) => {
  registry.addResponder('encounter', () => [])
  registry.addCommand('brawl.end', (_state, command) => [{
    token: 'monster-1', cause: 'area', result: 'won', ...command, type: 'encounter_ended', text: 'The brawl ends.',
  }], [PLAYER])
})

test('only the end of the encounter that a combat outcome brought resolves it, with any ruleset', (t) => {
  const { engine } = makeEngine(t, [16, 1], { ruleset: BRAWL }) // combat, monsters roll 1
  enter(engine)
  const brought = { map: engine.state().active_map, area: 'area-2', outcome: 0 }
  const statusAfter = (change: object) => {
    engine.act({ type: 'brawl.end', ...brought, ...change })
    return encounter(engine).outcomes[0]!.status
  }

  for (const other of [{ map: 'below' }, { area: 'chamber' }, { outcome: 1 }, { outcome: undefined }]) assert.equal(statusAfter(other), 'pending')
  assert.equal(statusAfter({}), 'resolved')
})

test('the monsters of a combat outcome get the short name of the row', (t) => {
  const tables = { ...DEFAULT_TABLES, 'combat-encounter-a': [[1, 20, 'Fake wisp: it drifts, and it fades at dawn']] as [number, number, string][] }
  const { engine } = makeEngine(t, [16, 1, 2, 2, 5, 5, 3, 4], { tables })

  const events = enter(engine)

  assert.equal(events.find((e) => e.type === 'encounter')!.monsters, 'Fake wisp')
  assert.ok(engine.availableActions().some((action) => action.label === 'Attack the fake wisp'))
})

/** The lines beside the cards that the player gets on the first entry into Area 2, which are the same in the browser and in the raw log. */
function linesOnEntry(t: TestContext, dice: number[], options = {}): (string | undefined)[] {
  const { engine } = makeEngine(t, dice, options)
  const told = toldEvents(playerEvents(enter(engine)))
  assert.deepEqual(rawLog(engine).split('\n').slice(2, -1), told.map((e) => `- ${e.text}`))
  return told.filter((e) => e.type !== 'mechanics').map((e) => e.text)
}

const NEUTRAL = [2, 2, 5, 5, 3, 4] // distance 40 feet, no one surprised, a neutral reaction
const onEntry = (...found: string[]) => ['New area: Area 2.', ...found, 'The party moves from Start to Area 2.', 'Day 1, turn 2.']
const ENTRIES: [name: string, dice: number[], found: string[]][] = [
  ['monsters', [16, 1, ...NEUTRAL], ['2 goblins appear in Area 2.']],
  ['monsters and an obstacle', [18, 16, 1, 11, 1, 3, ...NEUTRAL], ['Encounter in Area 2 (new area): obstacle.', '2 goblins appear in Area 2.']],
  ['monsters and treasure', [19, 1, ...NEUTRAL], ['Encounter in Area 2 (new area): treasure.', '2 goblins appear in Area 2.']],
  ['monsters and an unfound trap', [18, 9, 1, 3, 16, 1, ...NEUTRAL], ['2 goblins appear in Area 2.']],
  ['nothing', [3], ['Encounter in Area 2 (new area): nothing obvious.']],
  ['an unfound trap', [9, 1, 3], ['Encounter in Area 2 (new area): nothing obvious.']],
  ['an unfound secret', [13, 1], ['Encounter in Area 2 (new area): nothing obvious.']],
]
for (const [name, dice, found] of ENTRIES) {
  test(`the lines for an area with ${name}`, (t) => {
    assert.deepEqual(linesOnEntry(t, dice), onEntry(...found))
  })
}

test('with a ruleset that does not answer the encounter, the line names the monsters of the table', (t) => {
  const lines = linesOnEntry(t, [16, 1], { ruleset: testPlugin('plain', 'ruleset') })

  assert.deepEqual(lines, ['New area: Area 2.', 'Monsters in Area 2: Two fake goblins.', 'The party moves from Start to Area 2.'])
})

test('a trap that is a monster becomes combat', (t) => {
  const { engine } = makeEngine(t, [9, 1, 12, ...HOSTILE, 4, 4, 4, 4, 5, 2], { tables: MONSTER_TRAP })
  enter(engine)
  const outcome = encounter(engine).outcomes[0]!
  assert.deepEqual([outcome.kind, outcome.via!.result.split(':')[0]], ['combat', 'Monster'])
})

test('combat and treasure keeps the treasure pending', (t) => {
  const { engine } = makeEngine(t, [19, 11, ...HOSTILE, 3, 3, 3, 3, 5, 2]) // monsters roll 11: an ogre
  enter(engine)
  assert.deepEqual(encounter(engine).outcomes.map((o) => [o.kind, o.status]), [['combat', 'pending'], ['treasure', 'pending']])
})

test('roll twice resolves two more results and skips further roll twice', (t) => {
  const { engine } = makeEngine(t, [18, 18, 3, 13, 1]) // twice; (twice again ignored); none; secret
  enter(engine)
  assert.deepEqual(encounter(engine).outcomes.map((o) => o.kind), ['none', 'secret'])
})

test('roll twice rolls the detail dice of the first result before the table for the second', (t) => {
  // twice; trap, its detail (Dart) and its DC (Normal); obstacle, its detail (Rubble) and its DC (Normal)
  const { engine } = makeEngine(t, [18, 9, 1, 11, 11, 1, 11])
  enter(engine)
  assert.deepEqual(encounter(engine).outcomes.map((o) => o.kind), ['trap', 'obstacle'])
})

function treasure(engine: Engine): Event[] {
  return engine.act({ type: 'procedure', name: 'flextale.treasure' })
}

function gold(engine: Engine): number {
  return engine.state().party.coins!.gp!
}

/** The name and quantity of each item that the party carries. Each test finds no two items of one name. */
function gear(engine: Engine): Record<string, number> {
  return Object.fromEntries(engine.state().items!.filter((i) => i.carrier === 'party').map((i) => [i.name, i.quantity]))
}

test('flextale keeps no inventory of its own', (t) => {
  const { engine } = makeEngine(t, [3, 1, 3])
  treasure(engine)
  assert.ok(!('inventory' in engine.state()))
  assert.equal(gold(engine), 3)
})

test('coin treasure rolls the amount of its row', (t) => {
  const { engine } = makeEngine(t, [3, 1, 3]) // low coin, sub-table, 1d4 = 3
  const events = treasure(engine)
  assert.equal(gold(engine), 3)
  const found = events.find((e) => e.type === 'gear_found')!
  assert.deepEqual([{ ...(found.coins as object) }, found.items], [{ gp: 3 }, []])
})

test('gem treasure counts gems by name', (t) => {
  const { engine } = makeEngine(t, [5, 1, 2]) // low gems, sub-table, 1d4x = 2
  treasure(engine)
  assert.deepEqual(gear(engine), { Agate: 2 })
})

test('item treasure rolls its table and counts the item', (t) => {
  let { engine } = makeEngine(t, [7, 1])
  treasure(engine)
  assert.deepEqual(gear(engine), { 'Potion of Fake Healing': 1 })
  ;({ engine } = makeEngine(t, [9])) // a scroll has no sub-table here
  treasure(engine)
  assert.deepEqual(gear(engine), { Scroll: 1 })
})

/** A treasure that rolls once on an item table whose only row is `row`, with `rolls` after the roll of that row. */
function findItem(t: TestContext, row: string, rolls: number[] = []): { engine: Engine; card: Event } {
  const tables = { ...DEFAULT_TABLES, 'treasure-a': [[1, 20, 'Weapons']], 'weapon-a': [[1, 20, row]] } as typeof DEFAULT_TABLES
  const { engine } = makeEngine(t, [1, 9, ...rolls], { tables })
  return { engine, card: treasure(engine).filter((e) => e.type === 'mechanics')[1]! }
}

test('an item row with a list of ranges gives the item that a second roll falls on, and the card shows both rolls', (t) => {
  const row = 'Fake Blades: 1-3=Dagger (sharp); 4-5=Mudhook (1d6, heavy); 6=Tin Fork Normal\t\t +1 \t +1d3 \t +1d4'
  for (const [roll, name] of [[3, 'Dagger'], [4, 'Mudhook'], [6, 'Tin Fork']] as const) {
    const { engine, card } = findItem(t, row, [roll])

    assert.deepEqual(gear(engine), { [name]: 1 })
    assert.deepEqual([card.text, card.table_text, card.detail], [`Item: ${name}`, row, `d20 9 on weapon-a, then d6 ${roll} on its row`])
  }
})

test('a found item on the equipment list arrives with the kind and data of the list', (t) => {
  const { engine } = findItem(t, 'Fake Blades: 1=Dagger; 2=Mudhook', [1])

  const [found] = engine.state().items!
  assert.deepEqual([found!.name, found!.carrier, found!.kind, found!.data], ['Dagger', 'party', 'weapon', { damage: '1d4', equipped: false }])
})

test('a listed item with a dice count is found in that number', (t) => {
  const { engine } = findItem(t, 'Fake Supplies: 1=2d4x mud pies (2 sp each); 2=Tin Fork', [1, 3, 4])

  assert.deepEqual(gear(engine), { 'mud pies': 7 })
})

test('in a list with a gap or an overlap, a roll falls on the first item whose highest number reaches it', (t) => {
  for (const [row, roll, name] of [
    ['Fake Blades: 1=Dagger; 3=Mudhook; 4=Tin Fork', 2, 'Mudhook'],
    ['Fake Blades: 1=Dagger; 2-3=Mudhook; 3-6=Tin Fork', 3, 'Mudhook'],
    ['Fake Blades: 1=Dagger; 2-3=Mudhook; 3-6=Tin Fork', 4, 'Tin Fork'],
  ] as const) {
    assert.deepEqual(gear(findItem(t, row, [roll]).engine), { [name]: 1 })
  }
})

test('an item row with no list, or with a list that does not parse or does not rise, gives its own name with one roll', (t) => {
  for (const row of [
    'Fake Blades', 'Fake Blades: roll 1d2 for the hilt (1=red, 2=blue)',
    'Fake Blades: 1-2=Dagger; Mudhook', 'Fake Blades: 1-3=Dagger; 2-3=Mudhook', 'Fake Blades: 4-6=Dagger; 1-3=Mudhook',
  ]) {
    const { engine, card } = findItem(t, row)

    assert.deepEqual(gear(engine), { 'Fake Blades': 1 })
    assert.deepEqual([card.text, card.detail], ['Item: Fake Blades', 'd20 9 on weapon-a'])
  }
})

const ROLL_AGAIN_ROWS: [number, number, string][] = [
  [1, 10, 'Fake Blades: 1=Dagger; 2=Mudhook'], [11, 11, 'Additional Treasure: both'], [12, 20, 'Gilded: Roll again. Result shines.'],
]

test('an item row that says to roll again gives the item of the next roll, and the card names both', (t) => {
  const tables = { ...DEFAULT_TABLES, 'treasure-a': [[1, 20, 'Weapons']], 'weapon-a': ROLL_AGAIN_ROWS } as typeof DEFAULT_TABLES
  const { engine } = makeEngine(t, [1, 12, 20, 3, 1], { tables })

  const cards = treasure(engine).filter((e) => e.type === 'mechanics').slice(1)

  assert.deepEqual(cards.map((c) => [c.text, c.outcome]), [['Item: Gilded', 'again'], ['Item: Gilded', 'again'], ['Item: Dagger (Gilded)', 'item']])
  assert.deepEqual(gear(engine), { Dagger: 1 })
})

test('a row that says to roll again counts for each draw of an additional treasure', (t) => {
  const tables = { ...DEFAULT_TABLES, 'treasure-a': [[1, 20, 'Weapons']], 'weapon-a': ROLL_AGAIN_ROWS } as typeof DEFAULT_TABLES
  const { engine } = makeEngine(t, [1, 12, 11, 3, 1, 3, 2], { tables })

  const items = treasure(engine).filter((e) => e.outcome === 'item').map((e) => e.text)

  assert.deepEqual(items.slice(1), ['Item: Dagger (Gilded)', 'Item: Mudhook (Gilded)'])
})

test('no treasure and contact poison reroll', (t) => {
  let { engine } = makeEngine(t, [2])
  treasure(engine)
  assert.deepEqual([gold(engine), gear(engine)], [0, {}])
  ;({ engine } = makeEngine(t, [1, 9])) // poison: reroll into a scroll
  const events = treasure(engine)
  assert.deepEqual(gear(engine), { Scroll: 1 })
  assert.ok((events.find((e) => e.type === 'gear_found')!.text as string).toLowerCase().includes('contact poison'))
})

test('additional treasure applies both rolls', (t) => {
  const { engine } = makeEngine(t, [11, 9, 7, 1]) // scroll and potion
  treasure(engine)
  assert.deepEqual(gear(engine), { Scroll: 1, 'Potion of Fake Healing': 1 })
})

test('favorable treasure asks the player to pick a draw', (t) => {
  const { engine } = makeEngine(t, [13, 9, 7, 1]) // draws: scroll (9) and potion (7)
  const events = treasure(engine)
  assert.deepEqual(gear(engine), {})
  const card = engine.state().judgments!.pending[0] as { id: string; category: string; options: string[]; suggestion: string }
  assert.equal(card.category, 'flextale.treasure')
  assert.deepEqual(card.options, ['First draw: Scroll', 'Second draw: Potion of Fake Healing'])
  assert.equal(card.suggestion, 'First draw: Scroll') // the higher first roll
  assert.ok(!events.some((e) => e.type === 'gear_found'))
  engine.act({ type: 'answer_judgment', id: card.id, answer: 'Second draw: Potion of Fake Healing' })
  assert.deepEqual(gear(engine), { 'Potion of Fake Healing': 1 })
  assert.deepEqual(engine.state().judgments!.pending, [])
})

// Coin, gem and item tables with the special rows of the main treasure table.
const COINS_WITH_REROLLS: [number, number, string][] = [
  [1, 1, 'Contact Poison'], [2, 2, 'No treasure'], [3, 18, '1d4 gp / 2d4 gp / 3d4 gp / 4d4 gp'],
  [19, 19, 'Additional Treasure'], [20, 20, 'Favorable Treasure'],
]
const GEMS_WITH_REROLLS: [number, number, string][] = [[1, 10, 'Agate: 1d4x; 2 gp'], [11, 19, 'Onyx: 1d4x; 2 gp'], [20, 20, 'Favorable Treasure']]
const POTIONS_WITH_REROLLS: [number, number, string][] = [[1, 19, 'Fake Healing: heals'], [20, 20, 'Additional Treasure']]
const REROLL_TABLES = {
  ...DEFAULT_TABLES, 'treasure-low-coin-a-osr': COINS_WITH_REROLLS, 'treasure-low-gem-a-osr': GEMS_WITH_REROLLS, 'potion-a': POTIONS_WITH_REROLLS,
}

test('a favorable row of a coin or gem table lets the player pick between two rolls of that table', (t) => {
  for (const [rolls, options, found] of [
    [[3, 20, 3, 1, 4, 2], ['First draw: 1 gp', 'Second draw: 2 gp'], { gp: 2, gear: {} }],
    [[5, 20, 1, 3, 11, 2], ['First draw: 3 x Agate', 'Second draw: 2 x Onyx'], { gp: 0, gear: { Onyx: 2 } }],
  ] as const) {
    const { engine } = makeEngine(t, [...rolls], { tables: REROLL_TABLES })
    treasure(engine)
    const choice = engine.state().judgments!.pending[0] as { id: string; options: string[] }
    assert.deepEqual(choice.options, options)

    engine.act({ type: 'answer_judgment', id: choice.id, answer: options[1] })

    assert.deepEqual({ gp: gold(engine), gear: gear(engine) }, found)
  }
})

test('the other special rows of a sub-table act as they do on the treasure table', (t) => {
  for (const [rolls, gp, items, text] of [
    [[3, 19, 3, 1, 3, 2], 3, {}, /3 gp/],
    [[3, 2], 0, {}, /nothing/],
    [[3, 1, 3, 4], 4, {}, /contact poison/],
    [[7, 20, 1, 1], 0, { 'Potion of Fake Healing': 2 }, /2 x Potion of Fake Healing/],
  ] as const) {
    const { engine } = makeEngine(t, [...rolls], { tables: REROLL_TABLES })

    const events = treasure(engine)

    assert.deepEqual([gold(engine), gear(engine)], [gp, items])
    assert.match(events.find((e) => e.type === 'gear_found')!.text as string, text)
  }
})

test('the referee owning treasure picks its suggestion', (t) => {
  const { engine } = makeEngine(t, [13, 9, 7, 1])
  engine.changeSetting('judgment', 'flextale.treasure', 'referee')
  treasure(engine)
  assert.deepEqual(gear(engine), { Scroll: 1 })
})

// A roll of 1 on the die shows which of the four amounts it read.
const COINS_BY_BAND: [number, number, string][] = [[1, 20, '1d4 gp / 1d4 x 10 gp / 1d4 x 100 gp / 1d4 x 1k gp']]

/** Collect a low coin treasure with a 1 on the die of its amount, for a party of `members`. */
function coinTreasure(t: TestContext, members: Omit<NewMember, 'name'>[], context = 'A', ruleset?: Plugin) {
  const tables = renamed('-a', `-${context.toLowerCase()}`, (n) => n.startsWith('treasure'))
  tables[`treasure-low-coin-${context.toLowerCase()}-osr`] = COINS_BY_BAND
  const { engine } = makeEngine(t, [3, 1, 1], { tables, party: members.map((m, i) => ({ name: `Member ${i + 1}`, ...m })), ...(ruleset ? { ruleset } : {}) })
  engine.changeSetting('flextale', 'difficulty_context', context)
  const card = treasure(engine).filter((e) => e.type === 'mechanics')[1]!
  return { gp: gold(engine), detail: card.detail }
}

test('a level 1 party finds the first coin amount in each difficulty context, from the table of the context', (t) => {
  for (const context of ['A', 'B', 'C', 'D']) {
    assert.deepEqual(coinTreasure(t, [{ level: 1 }], context), { gp: 1, detail: `d20 1 on treasure-low-coin-${context.toLowerCase()}-osr, levels 1-3` })
  }
})

test('the level of an OSE party picks the coin amount from the quarters of 14 levels, and the card names its levels', (t) => {
  for (const [level, gp, levels] of [
    [3, 1, '1-3'], [4, 10, '4-7'], [7, 10, '4-7'], [8, 100, '8-10'], [10, 100, '8-10'], [11, 1000, '11-14'], [14, 1000, '11-14'],
  ] as const) {
    assert.deepEqual(coinTreasure(t, [{ level }]), { gp, detail: `d20 1 on treasure-low-coin-a-osr, levels ${levels}` })
  }
})

test('with a ruleset that states no highest level, the coin amounts have the level bands of the book', (t) => {
  const bare = testPlugin('bare', 'ruleset', (registry, plugin) => registry.setCoins(plugin, pyDict([['gp', 'Gold']])))
  for (const [level, gp, levels] of [
    [4, 1, '1-4'], [5, 10, '5-10'], [10, 10, '5-10'], [11, 100, '11-15'], [15, 100, '11-15'], [16, 1000, '16+'],
  ] as const) {
    assert.deepEqual(coinTreasure(t, [{ level }], 'A', bare), { gp, detail: `d20 1 on treasure-low-coin-a-osr, levels ${levels}` })
  }
})

test('the highest level of a living member counts, and a member with no level counts as level 1', (t) => {
  assert.equal(coinTreasure(t, [{ level: 2 }, { level: 5 }]).gp, 10)
  assert.equal(coinTreasure(t, [{ level: 2 }, { level: 5, conditions: ['dead'] }]).gp, 1)
  assert.equal(coinTreasure(t, [{}]).gp, 1)
  assert.equal(coinTreasure(t, [{}, { level: 5 }]).gp, 10)
})

test('a missing treasure table raises the typed error and keeps the party gear', (t) => {
  const { engine } = makeEngine(t, [3], { drop: ['treasure-low-coin-a-osr'] })
  assert.throws(() => treasure(engine), (e: Error) => e instanceof FlextaleDataError && /treasure-low-coin-a-osr/.test(e.message))
  assert.equal(gold(engine), 0)
})

function shuttle(engine: Engine, times: number): Event[] {
  const events: Event[] = []
  for (let i = 0; i < times; i++) events.push(...engine.act({ type: 'move', to: i % 2 === 0 ? 'start' : 'area-2' }))
  return events
}

test('pending treasure is taken once and not offered while combat is pending', (t) => {
  const { engine } = makeEngine(t, [19, 11, ...HOSTILE, 3, 3, 3, 3, 5, 2, 3, 1, 4])
  enter(engine)
  assert.ok(!engine.availableActions().some((a) => (a.command as { name?: string }).name === 'flextale.treasure'))
  treasure(engine)
  assert.equal(gold(engine), 4)
  assert.equal(encounter(engine).outcomes[1]!.status, 'resolved')
})

const offersTreasure = (engine: Engine) => engine.availableActions().some((action) => action.label === 'Collect the treasure')
// Combat and treasure in the hall, one fake ogre, and the rolls of an encounter with a neutral group.
const NEUTRAL_OGRE = [19, 11, 2, 2, 5, 5, 3, 4]

function monsterToken(engine: Engine): string {
  return activeMap(engine.state()).tokens.find((token) => token.kind === 'monster')!.id
}

const removeMonsters = (engine: Engine, id = monsterToken(engine)) =>
  engine.act({ type: 'token', change: 'remove', id, reason: 'They wander off.' }, 'referee')

test('the treasure of a room unlocks when monsters that stand by are gone', (t) => {
  const { engine } = makeEngine(t, NEUTRAL_OGRE)
  enter(engine)
  assert.equal(offersTreasure(engine), false)

  removeMonsters(engine)

  assert.equal(offersTreasure(engine), true)
})

test('the treasure of a room stays locked when the party flees from its monsters and comes back', (t) => {
  const { engine } = makeEngine(t, [...NEUTRAL_OGRE, 1, 1, 1, 1, 5, 2, 1, 2]) // hit points 4, the party first, the target of the ogre, a miss
  enter(engine)
  engine.act(engine.availableActions().find((action) => action.label === 'Attack the ogre')!.command)
  engine.act({ type: 'ose.run', way: { connection: 'start-area-2' } })

  enter(engine)

  assert.equal(offersTreasure(engine), false)
  assert.equal(encounter(engine).outcomes[0]!.status, 'pending')
})

test('the treasure of a room that the party left waits for its monsters, through the rolls of other areas', (t) => {
  const { engine } = makeEngine(t, [...NEUTRAL_OGRE, 1, 1]) // no encounter on the rest and none in the chamber
  enter(engine)
  engine.act({ type: 'move', to: 'start' })
  engine.act({ type: 'procedure', name: 'ose.rest' })
  engine.act({ type: 'move', to: 'chamber' })
  engine.act({ type: 'move', to: 'start' })

  enter(engine)

  assert.equal(offersTreasure(engine), false)
  removeMonsters(engine)
  assert.equal(offersTreasure(engine), true)
})

test('the treasure of a room is offered only in that room', (t) => {
  const { engine } = makeEngine(t, NEUTRAL_OGRE)
  enter(engine)
  engine.act({ type: 'move', to: 'start' })

  removeMonsters(engine)

  assert.equal(offersTreasure(engine), false)
  assert.ok(!stateNote(engine).includes('combat ('))
  enter(engine)
  assert.equal(offersTreasure(engine), true)
})

test('a new roll in a room adds to the outcomes that still wait there', (t) => {
  const { engine } = makeEngine(t, [...NEUTRAL_OGRE, 15, 1, 2, 2, 5, 5, 3, 4]) // the rest brings two neutral goblins
  enter(engine)
  const ogre = monsterToken(engine)
  engine.act({ type: 'token', change: 'move', id: ogre, area: 'start', reason: 'The ogre looks around.' }, 'referee')
  engine.act({ type: 'procedure', name: 'ose.rest' })
  const goblins = activeMap(engine.state()).tokens.find((token) => token.ref === 'goblin')!.id
  const statuses = () => encounter(engine).outcomes.map((o) => [o.kind, o.status])

  removeMonsters(engine, goblins)

  assert.deepEqual(statuses(), [['combat', 'pending'], ['treasure', 'pending'], ['combat', 'resolved']])
  assert.equal(offersTreasure(engine), false)
  removeMonsters(engine, ogre)
  assert.equal(offersTreasure(engine), true)
})

test('the state keeps the roll of an area that the party left only while something in it is left', (t) => {
  const { engine } = makeEngine(t, [11, 1, 3, 1, 13, 1]) // an obstacle in the hall, nothing in the chamber, a secret in the dead end
  const areas = () => encounterState(engine).rolls!.map((roll) => roll.area)
  enter(engine)
  engine.act({ type: 'move', to: 'start' })
  enter(engine, 'chamber')
  assert.deepEqual(areas(), ['area-2', 'chamber'])
  engine.act({ type: 'move', to: 'start' })
  enter(engine, 'dead-end')
  assert.deepEqual(areas(), ['area-2', 'dead-end'])
})

test('a new roll in a room keeps an unfound secret, and what is over goes', (t) => {
  const { engine } = makeEngine(t, [18, 1, 13, 1, 1, 1]) // roll twice: nothing and a secret, then two rests with nothing
  enter(engine)

  engine.act({ type: 'procedure', name: 'ose.rest' })
  engine.act({ type: 'procedure', name: 'ose.rest' })

  assert.deepEqual(encounter(engine).outcomes.map((o) => o.kind), ['secret', 'none'])
})

test('a campaign that kept only its latest roll opens with that roll and keeps it beside the next one', (t) => {
  const { engine, root } = makeEngine(t, NEUTRAL_OGRE)
  enter(engine)
  const state = engine.state()
  const { rolls, ...rest } = encounterState(engine)
  const { map: _map, ...current } = rolls![0]!
  state.flextale = { encounter: { ...rest, current } }
  writeJson(engine.paths.state, state)
  const flextale = () => new FlextalePlugin(join(root, 'data'))
  const reopened = reopen(engine.paths.root, new ScriptedDice([1]), { ...BUILTIN_PLUGINS, flextale }) // no encounter in the chamber

  removeMonsters(reopened)
  assert.equal(offersTreasure(reopened), true)
  reopened.act({ type: 'move', to: 'start' })
  reopened.act({ type: 'move', to: 'chamber' })
  reopened.act({ type: 'move', to: 'start' })
  assert.equal(offersTreasure(reopened), false)
  enter(reopened)

  assert.equal(offersTreasure(reopened), true)
})

test('the treasure of a room unlocks when the player beats monsters that stand by', (t) => {
  const { engine } = makeEngine(t, [...NEUTRAL_OGRE, 1, 1, 1, 1, 5, 2, 20, 6]) // hit points 4, the party first, a hit for 6
  enter(engine)
  engine.act(engine.availableActions().find((action) => action.label === 'Attack the ogre')!.command)
  assert.equal(offersTreasure(engine), false)

  engine.act({ type: 'procedure', name: 'ose.attack', inputs: { member: 'c1', monster: 'm1' } })

  assert.equal(offersTreasure(engine), true)
})

test('an area that holds a monster token gets no backtrack encounter and no rest encounter', (t) => {
  const { engine } = makeEngine(t, NEUTRAL_OGRE) // the dice run out if a backtrack or a rest rolls
  enter(engine)
  shuttle(engine, 4)
  engine.act({ type: 'procedure', name: 'ose.rest' })

  assert.deepEqual([encounterState(engine).backtracks, encounter(engine).source], [4, 'new area'])
})

test('backtracking rolls a random encounter on every fourth known area', (t) => {
  const { engine } = makeEngine(t, [1, 15, 1, ...HOSTILE, 4, 3, 5, 2]) // no encounter; fourth move: combat, goblins
  enter(engine)
  const quiet = shuttle(engine, 3) // exhausts ScriptedDice if any of these rolled
  assert.ok(!quiet.some((e) => e.type === 'flextale.encounter'))
  const events = engine.act({ type: 'move', to: 'area-2' })
  const card = events.find((e) => e.type === 'flextale.encounter')!
  assert.deepEqual([card.source, card.area], ['backtracking', 'area-2'])
  assert.equal(encounter(engine).outcomes[0]!.kind, 'combat')
  assert.ok(events.some((e) => e.type === 'encounter' && e.cause === 'backtrack'))
})

test('the backtrack count continues after a roll', (t) => {
  const { engine } = makeEngine(t, [1, 3, 3])
  enter(engine)
  shuttle(engine, 4)
  shuttle(engine, 3)
  const events = engine.act({ type: 'move', to: 'area-2' })
  assert.deepEqual(events.filter((e) => e.type === 'flextale.encounter').map((e) => e.source), ['backtracking'])
  assert.equal(encounterState(engine).backtracks, 8)
})

test('an area id on another map is not a backtrack into the area of the same id', (t) => {
  const below = { name: 'Below', areas: { 'area-2': { name: 'Landing' } }, plugins: { flextale: { kinds: { 'area-2': 'hall' } } } }
  const stairs = { id: 'down', area: 'area-2', label: 'stairs down', target: { map: 'below', area: 'area-2' } }
  const { engine } = makeEngine(t, [1, 1], { links: [stairs], extraMaps: { below } as never }) // no encounter twice
  enter(engine)

  engine.act({ type: 'move', link: 'down' })

  assert.equal(encounterState(engine).backtracks, 0)
})

test('a missing table on the backtrack roll rolls the move back', (t) => {
  const { engine, root } = makeEngine(t, [1])
  enter(engine)
  shuttle(engine, 3)
  rmSync(join(root, 'data', 'tables', 'quickstart', 'hallway-encounter-a.json'))
  assert.throws(() => engine.act({ type: 'move', to: 'area-2' }), FlextaleDataError)
  assert.equal(partyArea(engine.state()), 'start')
})

function rawLog(engine: Engine): string {
  return readFileSync(engine.paths.rawLog(1), 'utf8')
}

function stateNote(engine: Engine): string {
  return readFileSync(engine.paths.stateNote, 'utf8')
}

test('state note lists the party gear and the current encounter', (t) => {
  const { engine } = makeEngine(t, [11, 1, 3, 3, 1, 3]) // obstacle with DC +2; then low coin 3
  enter(engine)
  treasure(engine)
  const note = stateNote(engine)
  assert.ok(note.includes('Coins: 0 cp, 0 sp, 0 ep, 3 gp, 0 pp'))
  assert.ok(note.includes('obstacle (open): Rubble\n'))
})

test('the settings list the difficulty context as an option', (t) => {
  const { engine } = makeEngine(t, [])
  engine.changeSetting('flextale', 'difficulty_context', 'D')
  const row = engine.settings().options!.find((r) => r.key === 'difficulty_context')!
  assert.deepEqual([row.section, row.choices, row.value, row.default], ['flextale', ['A', 'B', 'C', 'D'], 'D', 'A'])
})

test('the table family offers each imported family with osr as the default', (t) => {
  const tables = { ...DEFAULT_TABLES, ...renamed('-osr', '-5e', (n) => n.endsWith('-osr')), ...renamed('-osr', '-pf-2e', (n) => n.endsWith('-osr')) }
  const { engine } = makeEngine(t, [], { tables })

  const row = engine.settings().options!.find((r) => r.key === 'table_family')!

  assert.deepEqual([row.section, row.label, row.choices, row.value, row.default], ['flextale', 'Table family', ['5e', 'osr', 'pf-2e'], 'osr', 'osr'])
})

test('the table family picks the trap and dc tables', (t) => {
  const tables = { ...DEFAULT_TABLES, ...renamed('-osr', '-5e', (n) => n.endsWith('-osr')) }
  const { engine } = makeEngine(t, [9, 1, 11], { tables }) // a trap, its detail, a Normal DC
  engine.changeSetting('flextale', 'table_family', '5e')

  enter(engine)

  const trap = encounter(engine).outcomes[0]!
  assert.deepEqual([trap.detail!.table, trap.dc!.table], ['quickstart/trap-a-5e', 'quickstart/difficulty-class-a-5e'])
})

test('a dc table of another family takes the modifier of the osr row on the same roll', (t) => {
  const dc5e: [number, number, string][] = [[1, 1, 'Susceptible'], [2, 10, 'DC 11 / 13'], [11, 15, 'DC 14 / 16'], [16, 19, 'DC 17 / 19'], [20, 20, 'Resistant']]
  const tables = { ...DEFAULT_TABLES, 'trap-a-5e': DEFAULT_TABLES['trap-a-osr']!, 'difficulty-class-a-5e': dc5e }
  const { engine } = makeEngine(t, [9, 1, 17], { tables }) // a trap, its detail, the DC 17 row
  engine.changeSetting('flextale', 'table_family', '5e')

  enter(engine)

  const dc = encounter(engine).outcomes[0]!.dc!
  assert.deepEqual([dc.table, dc.result, dc.modifier], ['quickstart/difficulty-class-a-5e', 'DC 17 / 19', -2])
  assert.equal(trapCheck(engine)[0]!.step, 'very_hard')
})

test('the table family picks the coin table', (t) => {
  const tables = { ...renamed('-osr', '-5e', (n) => n.startsWith('treasure-low-coin')) }
  const { engine } = makeEngine(t, [3, 1, 4], { tables }) // low coin, then 1d4 = 4
  engine.changeSetting('flextale', 'table_family', '5e')

  treasure(engine)

  assert.equal(gold(engine), 4)
})

test('a family that was never imported is refused', (t) => {
  const { engine } = makeEngine(t, [])
  assert.throws(() => engine.changeSetting('flextale', 'table_family', '5e'), SettingError)
})

test('an unfound trap and a secret stay out of state note and player view', (t) => {
  let { engine } = makeEngine(t, [9, 1, 3]) // trap with a DC
  const events = enter(engine)
  assert.equal(encounter(engine).outcomes[0]!.kind, 'trap')
  assert.deepEqual((engine.playerState() as unknown as State).flextale, {})
  const hidden = events.filter((e) => e.hidden)
  assert.ok(hidden.length && hidden.every((e) => e.type === 'mechanics'))
  const text = events.find((e) => e.type === 'flextale.encounter')!.text as string
  assert.ok(!text.toLowerCase().includes('trap'))

  const note = stateNote(engine).toLowerCase()
  assert.ok(!note.includes('trap') && !note.includes('dart') && !note.includes('pit'))

  ;({ engine } = makeEngine(t, [13, 1]))
  enter(engine)
  assert.ok(!stateNote(engine).includes('hidden latch'))
})

test('the vault holds only what the player saw, and the Referee log holds the hidden rolls', (t) => {
  const { engine } = makeEngine(t, [13, 1, 9, 1, 3]) // a secret in the hall, then a trap with a DC in the chamber
  enter(engine)
  enter(engine, 'start')
  enter(engine, 'chamber')
  const { paths } = engine

  assert.equal(readFileSync(paths.rawLog(1), 'utf8'), `# Session 001 raw log

- New area: Area 2.
- Encounter in Area 2 (new area): nothing obvious.
- The party moves from Start to Area 2.
- Day 1, turn 2.
- The party moves from Area 2 to Start.
- Day 1, turn 3.
- New area: Chamber.
- Encounter in Chamber (new area): nothing obvious.
- The party moves from Start to Chamber.
- Day 1, turn 4.
`)
  assert.equal(readFileSync(paths.refereeLog(1), 'utf8'), `# Session 001 Referee log

- Encounter: Secret [table row: Secret] (hidden from the player)
- Secret: A hidden latch [table row: A hidden latch] (hidden from the player)
- Encounter: Trap [table row: Trap] (hidden from the player)
- Trap: Dart [table row: Dart: Save vs breath] (hidden from the player)
- DC: +2 on roll [table row: +2 on roll] (hidden from the player)
`)
  const notes = readdirSync(paths.vault, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.md'))
  assert.deepEqual(notes.filter((name) => /hidden latch|Dart|Save vs breath/.test(readFileSync(join(paths.vault, name), 'utf8'))), [])
})

test('a card shows the name of its row, and the Referee also reads the whole row', (t) => {
  const { engine } = makeEngine(t, [11, 1, 3]) // an obstacle with a DC
  const events = enter(engine)

  const card = events.find((e) => e.procedure === 'flextale.encounter_detail')!
  assert.deepEqual([card.text, card.table_text], ['Obstacle: Rubble', 'Rubble: Strength check'])
  const { referee, player } = engine.unseenDigest()
  assert.ok(referee!.includes('Obstacle: Rubble [table row: Rubble: Strength check]'), referee!)
  assert.ok(player!.includes('Obstacle: Rubble'), player!)
  const log = readFileSync(engine.paths.rawLog(1), 'utf8')
  assert.ok(log.includes('- Obstacle: Rubble\n'), log)
  assert.ok(!player!.includes('Strength check') && !log.includes('Strength check'))
})

test('the name of a row with no colon ends at its ellipsis', (t) => {
  const tables = { ...DEFAULT_TABLES, 'potion-a': [[1, 20, 'Fake Brew, and... Roll twice more and keep both']] as [number, number, string][] }
  const { engine } = makeEngine(t, [11, 7, 1, 7, 11], { tables }) // additional treasure: two potions
  const texts = treasure(engine).map((e) => e.text)
  assert.ok(texts.some((text) => text?.endsWith(': Fake Brew, and...')), texts.join('\n'))
})

test('the digest of the Referee keeps two rows that share a name', (t) => {
  const tables = { ...DEFAULT_TABLES, 'potion-a': [[1, 10, 'Fake Brew: heals'], [11, 20, 'Fake Brew: burns']] as [number, number, string][] }
  const { engine } = makeEngine(t, [11, 7, 1, 7, 11], { tables }) // additional treasure: two potions
  treasure(engine)

  const { referee } = engine.unseenDigest()
  assert.ok(referee!.includes('Fake Brew: heals') && referee!.includes('Fake Brew: burns'), referee!)
})

const INTO_AREA: [string, (engine: Engine) => Event[]][] = [
  ['a rest', (engine) => engine.act({ type: 'procedure', name: 'ose.rest' })],
  ['a backtrack', (engine) => shuttle(engine, 4)],
]
const HIDDEN_ROLLS: [string, number[]][] = [['a secret', [13, 1]], ['a trap', [9, 1, 3]]]
for (const [how, roll] of INTO_AREA) {
  for (const [what, dice] of HIDDEN_ROLLS) {
    test(`${how} that finds only ${what} looks to the player like one that finds nothing`, (t) => {
      const seen = (rolls: number[]) => {
        const { engine } = makeEngine(t, [3, ...rolls]) // no encounter on the entry
        enter(engine)
        const events = roll(engine)
        return { events: playerEvents(events), wakes: wakes(events), log: rawLog(engine), note: stateNote(engine), state: engine.playerState() }
      }

      const nothing = seen([3])

      assert.deepEqual(seen(dice), nothing)
      assert.deepEqual(nothing.wakes, [])
      assert.ok(nothing.log.includes('nothing obvious.') && !/No Encounter/i.test(nothing.log))
    })
  }
}

test('a roll twice shows no card when both of its results are hidden, and its card when one shows', (t) => {
  const shownCards = (dice: number[]) => {
    const { engine } = makeEngine(t, dice)
    return playerEvents(enter(engine)).filter((e) => e.type === 'mechanics').map((e) => e.text)
  }

  assert.deepEqual(shownCards([18, 9, 1, 3, 13, 1]), []) // a trap and a secret
  assert.deepEqual(shownCards([18, 1, 1]), []) // nothing twice
  assert.deepEqual(shownCards([18, 11, 1, 3, 13, 1]), ['Encounter: Roll Twice', 'Encounter: Obstacle', 'Obstacle: Rubble', 'DC: +2 on roll'])
})

test('the wake of an encounter roll names only what the player may see', (t) => {
  const { engine } = makeEngine(t, [18, 11, 1, 3, 13, 1]) // roll twice: an obstacle and a secret

  const events = enter(engine)

  assert.equal(wakes(events)[0]!.reason, 'the encounter roll in Area 2 (new area) finds: obstacle')
})

test('a trap shows once its check is requested', (t) => {
  const { engine } = makeEngine(t, [9, 1, 3]) // trap with DC +2
  enter(engine)
  trapCheck(engine)
  assert.ok(stateNote(engine).includes('trap ('))
})

test('resting rolls the current areas encounter table after the turn', (t) => {
  const { engine } = makeEngine(t, [1, 11, 1, 3]) // no encounter in the hall; rest rolls an obstacle with DC +2
  enter(engine)
  const events = engine.act({ type: 'procedure', name: 'ose.rest' })
  assert.deepEqual(events.filter((e) => e.type === 'time_passed' || e.type === 'flextale.encounter').map((e) => e.type), ['time_passed', 'flextale.encounter'])
  const current = encounter(engine)
  assert.deepEqual([current.area, current.source], ['area-2', 'rest'])
  assert.equal(current.table, 'quickstart/hallway-encounter-a')
  assert.deepEqual(current.outcomes.map((o) => o.kind), ['obstacle'])
})

function cards(events: Event[]): [unknown, unknown, unknown][] {
  return events.filter((e) => e.type === 'mechanics').map((e) => [e.procedure, e.outcome, e.tone])
}

test('each table roll card names the outcome the plugin read from the table', (t) => {
  const { engine } = makeEngine(t, [9, 1, 2, 1, 17], { tables: SNARE })

  const events = enter(engine)

  assert.deepEqual(cards(events), [
    ['flextale.encounter', 'trap', 'bad'],
    ['flextale.encounter_detail', 'reroll', 'mixed'],
    ['flextale.encounter_detail', 'trap', 'bad'],
    ['flextale.difficulty_class', 'susceptible', 'bad'],
    ['flextale.difficulty_class', 'modified', 'mixed'],
  ])
})

test('a trap that is a monster shows a monsters card', (t) => {
  const { engine } = makeEngine(t, [9, 1, 12, ...HOSTILE, 4, 4, 4, 4, 5, 2], { tables: MONSTER_TRAP })

  const events = enter(engine)

  assert.ok(cards(events).some(([p, o, tone]) => p === 'flextale.encounter_detail' && o === 'combat' && tone === 'bad'))
})

test('a backtrack roll that finds nothing raises no wake', (t) => {
  const { engine } = makeEngine(t, [1, 3])
  enter(engine)

  const events = shuttle(engine, 4)

  assert.deepEqual(events.filter((e) => e.type === 'flextale.encounter').map((e) => e.source), ['backtracking'])
  assert.deepEqual(wakes(events), [])
})

test('a backtrack roll that finds something wakes the referee', (t) => {
  const { engine } = makeEngine(t, [1, 15, 1, ...HOSTILE, 4, 3, 5, 2])
  enter(engine)
  shuttle(engine, 3)

  const [woken, ...rest] = wakes(engine.act({ type: 'move', to: 'area-2' }))

  assert.deepEqual(rest, [])
  assert.ok((woken!.reason as string).includes('combat'))
})

test('a rest roll that finds an obstacle wakes the referee', (t) => {
  const { engine } = makeEngine(t, [1, 11, 1, 3])
  enter(engine)

  const [woken, ...rest] = wakes(engine.act({ type: 'procedure', name: 'ose.rest' }))

  assert.deepEqual(rest, [])
  assert.ok((woken!.reason as string).includes('obstacle'))
})


test('monsters that come after a hidden roll look to the player like monsters that come after nothing', (t) => {
  const seen = (rolls: number[]) => {
    const { engine } = makeEngine(t, [...rolls, 16, 1, 2, 2, 5, 5, 3, 4]) // then the rest brings two goblins, neutral
    enter(engine)
    const rested = playerEvents(engine.act({ type: 'procedure', name: 'ose.rest' }))
    const met = engine.playerState()
    const gone = playerEvents(engine.act({ type: 'token', change: 'remove', id: 'monster-1', reason: 'They leave.' }, 'referee'))
    return { rested, met, gone, log: rawLog(engine) }
  }

  const nothing = seen([3])

  for (const [, dice] of HIDDEN_ROLLS) assert.deepEqual(seen(dice), nothing)
})
