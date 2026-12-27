/**
 * Tests for OSE combat and the engine's combat frame: a combat encounter starts a fight that runs through engine
 * procedures.
 *
 * Every table here is a small fake written in a temp folder, and the dice are scripted.
 */
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { createCampaign } from '../src/campaign.ts'
import type { CombatRow } from '@solo-rpg/shared/protocol'
import type { Combat } from '../src/combat.ts'
import type { Engine } from '../src/engine.ts'
import { DerivedFieldError, FlextaleDataError, IllegalActionError } from '../src/errors.ts'
import type { GameMap } from '../src/state.ts'
import { encounterOf } from '../../../plugins/ose/server/data.ts'
import { FlextalePlugin } from '../../../plugins/flextale/server/index.ts'
import { OsePlugin } from '../../../plugins/ose/server/index.ts'
import { pyDict, type PyValue } from '../src/python.ts'
import { PLAYER, REFEREE, type CommandHandler, type Plugin } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { Event, Token } from '../src/state.ts'
import { areaRoll, DEFAULT_TABLES, enter, HOSTILE, MAP, writeTables } from './flextale-fakes.ts'
import {
  carry, copyOseTables, makeCampaign, NO_RULES, reopen, tempFolder, one, wakes, writeTable, type NewMember, refused,
  refereeCalls, types,
} from './fixtures.ts'

type Ranges = [number, number, string][]

const BESTIARY = {
  goblin: { hd: 1, ac: 6, thac0: 19, damage: '1d6' },
  ogre: { hd: 4, ac: 5, thac0: 16, damage: '1d10' },
  'ogre mage': { hd: 5, ac: 4, thac0: 15, damage: '1d12' },
}
const AI_ACTION: Ranges = [[1, 10, 'Attack the nearest'], [11, 15, 'Maneuver for position'], [16, 19, 'Defend'], [20, 20, 'Flee']]
const AI_TARGET: Ranges = [[1, 10, 'Closest foe'], [11, 20, 'Weakest foe']]
const TABLES: Record<string, Ranges> = { ...DEFAULT_TABLES, 'simple-ai-action': AI_ACTION, 'simple-ai-target': AI_TARGET }
const BRANNOC: NewMember = {
  name: 'Brannoc', class: 'Fighter', level: 1, hp: { value: 6, max: 6 }, ac_modifier: 4,
  abilities: { STR: 14, DEX: 12 },
}

// The first entry to a hall: encounter d20 (combat), combat table d20 (goblins), then the rolls of the encounter.
const TO_COMBAT = [16, 1, ...HOSTILE]
// The rolls of an encounter with a neutral group.
const NEUTRAL = [2, 2, 5, 5, 3, 4]
// Goblin hit points (1d8 each), then initiative d6: party, monsters.
const GOBLIN_HP = [4, 3]
const PARTY_FIRST = [5, 2]
const MONSTERS_FIRST = [2, 5]

/** Set every row of the fight out directly, as a ruleset may, with no engine helper. */
const rout: CommandHandler = (state) => {
  for (const row of (state.combat as Combat).rows) row.out = true
  return [{ type: 'ambush.routed', text: 'The foes scatter.' }]
}

/** A test module whose `ambush.ambush` command sends an encounter of `monsters`, which OSE answers. */
const AMBUSH: Plugin = {
  name: 'ambush',
  kind: 'module',
  register(registry) {
    registry.addEvent('ambush.routed', 'broadcast', 'Every foe of the fight is set out.')
    registry.addCommand('ambush.ambush', (_state, command) => [{
      type: 'encounter', cause: 'area', monsters: command.monsters, text: 'An ambush.',
    }], [PLAYER])
    registry.addCommand('ambush.rout', rout, [PLAYER])
  },
}

interface MakeOptions {
  plugins?: string[]
  drop?: string[]
  party?: NewMember[]
  rules?: string[]
  tables?: Record<string, Ranges>
  /** The stocker of the map. Default: `flextale`. */
  stocker?: string
  /** The OSE wandering config, with the test table `ose/w` written. Default: no wandering checks. */
  wandering?: Record<string, PyValue> | null
}

const WANDERING_GOBLIN = { name: 'ose/w', dice: 'd6', source: 'test', entries: Array<string>(6).fill('goblin') }

function make(
  t: TestContext, rolls: number[],
  { plugins = ['ose', 'flextale', 'ambush'], drop = [], party, rules = [], tables = TABLES, stocker = 'flextale', wandering = null }: MakeOptions = {},
): Engine {
  const root = tempFolder(t)
  const data = join(root, 'data')
  writeTables(data, tables, drop)
  copyOseTables(data)
  writeTable(data, WANDERING_GOBLIN.name, WANDERING_GOBLIN)
  writeFileSync(join(data, 'bestiary.json'), JSON.stringify(BESTIARY))
  makeCampaign(join(root, 'campaign'), {
    plugins, mapData: { ...MAP, stocker } as unknown as GameMap, start: 'start', party: party ?? [BRANNOC],
    settings: pyDict([['ose', pyDict(rules.map((rule) => [rule, 'on'] as const))]]),
  })
  const factories = { ose: () => new OsePlugin(data, NO_RULES, wandering), flextale: () => new FlextalePlugin(data), ambush: () => AMBUSH }
  return reopen(join(root, 'campaign'), new ScriptedDice(rolls), factories)
}

function start(t: TestContext, tail: number[], options: MakeOptions = {}): [Engine, Event[]] {
  const engine = make(t, [...TO_COMBAT, ...GOBLIN_HP, ...tail], options)
  return [engine, enter(engine)]
}

function attack(engine: Engine, target = 'm1', member = 'c1'): Event[] {
  return engine.act({ type: 'procedure', name: 'ose.attack', inputs: { member, monster: target } })
}

const combat = (engine: Engine) => engine.state().combat as Combat
const rows = (engine: Engine): CombatRow[] => combat(engine).rows
const ose = (engine: Engine) => combat(engine).plugins.ose as unknown as Record<string, unknown> & { stats: Record<string, Record<string, unknown>> }
const card = (events: Event[], procedure: string) => events.find((e) => e.procedure === procedure) as Event & {
  target: { value: number; source: string }; cite: { rule: string }; text: string; total: number; rolls: number[]
}
const initiativeCards = (events: Event[]) => events.filter((e) => e.procedure === 'ose.initiative').map((e) => [e.outcome_label, e.rolls])
const members = (engine: Engine) => engine.state().party.members
const outcomes = (engine: Engine) => areaRoll(engine)!.outcomes

function groupTokens(engine: Engine): Token[] {
  const state = engine.state()
  return state.maps[state.active_map!]!.tokens.filter((t) => t.kind === 'monster')
}

test('a combat encounter starts a fight in the engine frame', (t) => {
  const [engine, events] = start(t, PARTY_FIRST)
  const fight = combat(engine)
  const [token] = groupTokens(engine)
  assert.deepEqual([fight.map, fight.round, fight.phase_label], [engine.state().active_map, 1, 'party acts'])
  assert.deepEqual(fight.rows.map((r) => [r.id, r.name, r.token, r.out, r.hp, r.status]), [
    ['m1', 'goblin', token!.id, false, { value: 4, max: 4 }, 'alive'],
    ['m2', 'goblin', token!.id, false, { value: 3, max: 3 }, 'alive'],
  ])
  assert.deepEqual([ose(engine).phase, ose(engine).next, ose(engine).stats.m1!.ac], ['party', 'monsters', 6])
  assert.ok(types(events).includes('combat_started') && types(events).includes('ose.phase_changed'))
  assert.deepEqual(initiativeCards(events), [['Party first', [5, 2]]])
  assert.equal(outcomes(engine)[0]!.status, 'pending')
})

test("a fight offers the attacks, the end of the party's turn and the ways to leave, and no search, listen, rest or move", (t) => {
  const [engine] = start(t, PARTY_FIRST)

  assert.deepEqual(engine.availableActions().map((a) => a.label), [
    'Brannoc attacks goblin m1 (4 HP)', 'Brannoc attacks goblin m2 (3 HP)', "End the party's turn", 'Withdraw to Start', 'Run to Start',
  ])
})

test('a fight keeps the door actions, but not the step through the door', (t) => {
  const [engine] = start(t, PARTY_FIRST)
  engine.act({ type: 'set_map', change: 'door', connection: 'start-area-2', door: { state: 'open' }, reason: 'A door.' }, 'referee')
  const doorActions = () => engine.availableActions().filter((a) => a.door).map((a) => a.label)

  assert.deepEqual(doorActions(), ['Close the east passage'])
  engine.act({ type: 'door', connection: 'start-area-2', action: 'close' })
  assert.deepEqual(doorActions(), [])
})

for (const [name, dice] of [['ose.search', [1]], ['ose.listen', [1]], ['ose.rest', []]] as const) {
  for (const actor of ['player', 'referee']) {
    test(`the ${actor} cannot start ${name} in a fight`, (t) => {
      const [engine] = start(t, [...PARTY_FIRST, ...dice])
      const before = engine.state()

      assert.throws(() => engine.act({ type: 'procedure', name }, actor), refused(IllegalActionError, /during a fight/))
      assert.deepEqual(engine.state(), before)
    })
  }
}

test('an unlisted monster gets a generic stat block', (t) => {
  const tables = { ...TABLES, 'combat-encounter-a': [[1, 20, 'A fake wisp']] as Ranges }
  const root = tempFolder(t)
  const data = join(root, 'data')
  writeTables(data, tables)
  copyOseTables(data)
  createCampaign(join(root, 'c'), ['ose', 'flextale'], { mapData: MAP as unknown as GameMap, start: 'start', party: [BRANNOC] as never })
  const factories = { ose: () => new OsePlugin(data, NO_RULES, null), flextale: () => new FlextalePlugin(data) }
  const engine = reopen(join(root, 'c'), new ScriptedDice([...TO_COMBAT, 4, ...PARTY_FIRST]), factories)
  enter(engine)
  const [monster] = rows(engine)
  const stats = ose(engine).stats.m1!
  assert.deepEqual([monster!.name, stats.ac, stats.attacks, stats.generic], ['fake wisp', 9, [{ count: 1, name: null, damage: '1d6' }], true])
})

test('the end of each combat round passes one round of engine time', (t) => {
  const tail = [...PARTY_FIRST, 15, 4, 1, 1, 10, 5, 2]
  const [engine] = start(t, tail)
  const before = engine.state().time!

  const events = attack(engine)

  const ended = types(events).indexOf('round_ended')
  assert.equal(events[ended + 1]!.type, 'time_passed')
  assert.deepEqual([events[ended + 1]!.seconds, events[ended + 1]!.text], [10, '1 round passes.'])
  assert.equal(engine.state().time, before + 10)
})

test('the round that ends a fight ends before the fight, and one round of engine time passes after it', (t) => {
  const tail = [...PARTY_FIRST, 15, 4, 1, 1, 10, 5, 2, 18, 2] // the second attack kills the last goblin
  const [engine] = start(t, tail)
  attack(engine)
  const before = engine.state().time!

  const events = attack(engine, 'm2')

  const kinds = types(events)
  const passed = events.filter((e) => e.type === 'time_passed')
  assert.equal(events[kinds.indexOf('round_ended')]!.round, 2)
  assert.deepEqual(passed.map((e) => e.seconds), [10])
  assert.ok(kinds.indexOf('round_ended') < kinds.indexOf('combat_ended'))
  assert.ok(kinds.indexOf('wake') < kinds.indexOf('time_passed'))
  assert.equal(engine.state().time, before + 10)
})

test('a wandering hit on the closing round of a fight starts a new fight after the old one ends', (t) => {
  const tail = [
    ...HOSTILE, 4, ...PARTY_FIRST, // the ambush goblin's encounter, hit points, initiative
    15, 4, // attack m1: needs 13, rolls 15, damage 4+1 kills it
    1, 3, // wandering check hit, table
    ...HOSTILE, 3, ...PARTY_FIRST, // the wandering goblin's encounter, hit points, initiative
  ]
  const engine = make(t, tail, { plugins: ['ose', 'ambush'], stocker: 'ose', wandering: { table: 'ose/w', interval: 2 } })
  engine.act({ type: 'set_time', amount: 119, unit: 'round' }) // one round before dungeon turn 2
  engine.act({ type: 'ambush.ambush', monsters: 'goblin' })

  const kinds = types(attack(engine))

  const order = ['combat_ended', 'wake', 'time_passed', 'encounter', 'combat_started'].map((type) => kinds.indexOf(type))
  assert.deepEqual(order, [...order].sort((a, b) => a - b), kinds.join(', '))
  assert.equal(kinds.filter((type) => type === 'combat_ended').length, 1)
  assert.deepEqual(rows(engine).map((row) => [row.id, row.hp]), [['m1', { value: 3, max: 3 }]])
})

test('the party acts first and the monsters win the next initiative and act in the same command', (t) => {
  const tail = [
    ...PARTY_FIRST,
    2, // attack m1: rolls 2 against need 13: miss
    1, 1, 1, 1, 1, 1, // m1 and m2: attack, closest foe, roll 1: miss
    ...MONSTERS_FIRST, // round 2 initiative
    1, 1, 1, 1, 1, 1, // m1 and m2 again: miss
  ]
  const [engine] = start(t, tail)

  const events = attack(engine)

  assert.deepEqual(events.filter((e) => e.type === 'round_started').map((e) => e.round), [2])
  assert.equal(events.filter((e) => e.procedure === 'ose.monster_attack').length, 4)
  assert.deepEqual([combat(engine).round, ose(engine).phase], [2, 'party'])
})

test('a full fight runs to victory through the engine', (t) => {
  const tail = [
    ...PARTY_FIRST,
    15, 4, // attack m1: needs 13, rolls 15, damage 4+1 kills the 4 hp goblin
    1, 1, 10, // m2 acts: attack, closest foe, rolls 10 against need 14: miss
    5, 2, // round 2 initiative: party first
    18, 2, // attack m2: needs 13, rolls 18, damage 2+1 kills the 3 hp goblin
  ]
  const [engine] = start(t, tail)
  const first = attack(engine)
  assert.equal(types(first).filter((type) => type === 'mechanics').length, 6) // attack, damage, ai action, ai target, goblin attack, initiative
  assert.deepEqual([rows(engine)[0]!.status, rows(engine)[0]!.out], ['dead', true])
  assert.equal(combat(engine).round, 2)
  assert.deepEqual(first.filter((e) => e.type === 'round_started').map((e) => e.round), [2])
  assert.deepEqual(first.filter((e) => e.procedure === 'flextale.simple_ai_target').map((e) => e.fold), [true])
  assert.ok(!first.some((e) => e.procedure === 'flextale.simple_ai_action' && e.fold))
  const last = attack(engine, 'm2')
  assert.ok(types(last).includes('combat_ended'))
  const state = engine.state()
  assert.equal(state.combat, null)
  assert.equal(outcomes(engine)[0]!.status, 'resolved')
  assert.deepEqual(state.party.members[0]!.hp, { value: 6, max: 6 })
  assert.ok(last.some((e) => e.type === 'combat_ended' && e.result === 'victory'))
})

test('the strongest foe has the most hit points and the weakest the fewest, and the first member wins a tie', (t) => {
  const party = [6, 2, 9, 2, 9].map((hp, i) => ({ ...BRANNOC, name: `Member ${i + 1}`, hp: { value: hp, max: hp } }))
  const tables = { ...TABLES, 'simple-ai-target': [[1, 10, 'Strongest foe'], [11, 20, 'Weakest foe']] as Ranges }

  const [, events] = start(t, [...MONSTERS_FIRST, 1, 1, 2, 1, 11, 2], { party, tables })

  assert.deepEqual(events.filter((e) => e.type === 'monster_decision').map((e) => e.target), ['c3', 'c2'])
})

test('the attack target number comes from thac0 and armor class', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 15, 4, 1, 1, 10, 5, 2])
  const thrown = card(attack(engine), 'ose.attack')
  assert.equal(thrown.target.value, 13)
  assert.ok(thrown.target.source.includes('AC 6'))
  assert.equal(thrown.outcome, 'hit')
})

test('the damage card of a hit has no target number', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 15, 4, 1, 1, 10, 5, 2])
  assert.ok(!Object.hasOwn(card(attack(engine), 'ose.damage'), 'target'))
})

test('the damage card of a hit joins the attack card before it', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 15, 4, 1, 1, 10, 5, 2])
  const cards = attack(engine).filter((e) => e.type === 'mechanics').slice(0, 2)

  assert.deepEqual(cards.map((c) => [c.procedure, c.joins ?? false]), [['ose.attack', false], ['ose.damage', true]])
})

test('a miss does no damage', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 11, 1, 1, 10, 1, 1, 10, 5, 2])
  const events = attack(engine)
  assert.equal((rows(engine)[0]!.hp as { value: number }).value, 4)
  assert.ok(!events.some((e) => e.type === 'ose.damage' && e.target === 'm1'))
})

test('monsters that win initiative act first and hurt through the engine', (t) => {
  const tail = [
    ...MONSTERS_FIRST,
    1, 1, 15, 4, // m1: attack, closest, rolls 15 against need 14: hits for 4
    1, 1, 3, // m2: attack, closest, misses
  ]
  const [engine, events] = start(t, tail)
  const state = engine.state()
  assert.deepEqual(state.party.members[0]!.hp, { value: 2, max: 6 })
  assert.deepEqual([ose(engine).phase, combat(engine).phase_label], ['party', 'party acts'])
  assert.ok(events.some((e) => e.type === 'ose.damage' && e.target === 'c1' && e.hp === 2))
})

test('an initiative tie shows its card and the engine rolls again', (t) => {
  const [engine, events] = start(t, [
    3, 3, 2, 5, // a tie, then the monsters win
    1, 1, 3, 1, 1, 3, // m1 and m2: attack, closest, miss
  ])

  assert.deepEqual(initiativeCards(events), [['Tie', [3, 3]], ['Monsters first', [2, 5]]])
  assert.deepEqual([ose(engine).phase, ose(engine).next], ['party', null])
  assert.equal(events.filter((e) => e.procedure === 'ose.monster_attack').length, 2)
  assert.deepEqual(events.filter((e) => e.type === 'round_started').map((e) => e.round), [1])
})

test('two initiative ties in a row give three cards', (t) => {
  const [, events] = start(t, [3, 3, 6, 6, 5, 2])
  assert.deepEqual(initiativeCards(events), [['Tie', [3, 3]], ['Tie', [6, 6]], ['Party first', [5, 2]]])
})

test('the party loses when every member is down', (t) => {
  const party = [{ ...BRANNOC, hp: { value: 3, max: 6 } }]
  const engine = make(t, [...TO_COMBAT, ...GOBLIN_HP, ...MONSTERS_FIRST, 1, 1, 20, 6], { party })
  const events = enter(engine)
  const state = engine.state()
  assert.equal(state.party.members[0]!.hp!.value, 0)
  assert.equal(state.combat, null)
  assert.ok(events.some((e) => e.type === 'combat_ended' && e.result === 'defeat'))
})

test('a monster that flees leaves the fight and the last one ends it', (t) => {
  const [engine, events] = start(t, [...MONSTERS_FIRST, 20, 20]) // both goblins roll Flee
  assert.equal(engine.state().combat, null)
  const told = events.map((e) => e.reason ?? e.text)
  for (const line of ['Combat ends: the monsters fled.', 'the fight ends: the monsters fled', 'The encounter is over: the monsters fled.']) {
    assert.ok(told.includes(line), line)
  }
})

test('a fight that some monsters fled and the others died in is a victory over monsters that are dead or fled', (t) => {
  const [engine] = start(t, [...MONSTERS_FIRST, 20, 12, 5, 2])

  const told = engine.act({ type: 'edit', who: 'm2', change: 'hp', value: '-9', reason: 'A falling stone.' }, REFEREE).map((e) => e.text)

  assert.ok(told.includes('Combat ends: victory.'))
  assert.ok(told.includes('The encounter is over: the monsters are dead or fled.'))
})

test('a non attack action changes nothing but is reported', (t) => {
  const [engine, events] = start(t, [...MONSTERS_FIRST, 12, 17, 5, 2])
  assert.deepEqual(events.filter((e) => e.type === 'ose.monster_acted').map((e) => e.action), ['Maneuver for position', 'Defend'])
  assert.equal(members(engine)[0]!.hp!.value, 6)
})

test('a missing ai target table raises the typed error and changes nothing', (t) => {
  const engine = make(t, [...TO_COMBAT, ...GOBLIN_HP, ...MONSTERS_FIRST, 1], { drop: ['simple-ai-target'] })
  // The move itself fails: the fight cannot start without the table.
  const before = engine.state()
  assert.throws(() => enter(engine), refused(FlextaleDataError, /simple-ai-target/))
  assert.deepEqual(engine.state(), before)
})

test('available actions list attacks in the party phase only', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 11, 1, 1, 10, 1, 1, 10, 5, 2])
  const labels = engine.availableActions().filter((a) => (a.command as { name?: string }).name === 'ose.attack').map((a) => a.label)
  assert.deepEqual(labels, ['Brannoc attacks goblin m1 (4 HP)', 'Brannoc attacks goblin m2 (3 HP)'])
})

test('an attack outside the party phase or on a dead monster is refused', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 15, 4, 1, 1, 10, 5, 2])
  attack(engine)
  assert.throws(() => attack(engine, 'm1'), refused(IllegalActionError, /dead/))
  assert.throws(() => attack(engine, 'm9'), refused(IllegalActionError, /no monster/))
})

test('a special action uses the members turn', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 1, 1, 10, 1, 1, 10, 5, 2])
  const result = engine.act({ type: 'procedure', name: 'ose.special_action', inputs: { member: 'c1', description: 'Kicks over the brazier' } })
  assert.ok(result.some((e) => e.type === 'ose.special_action'))
  assert.equal(combat(engine).round, 2)
})

test('a renamed member who has acted cannot act again this round', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 11], { party: [BRANNOC, { ...BRANNOC, name: 'Aldo' }] })
  attack(engine)

  engine.act({ type: 'set_field', who: 'c1', field: 'name', value: 'Bran' })

  assert.deepEqual(ose(engine).acted, ['c1'])
  assert.throws(() => attack(engine, 'm1', 'c1'), refused(IllegalActionError, /Bran has already acted/))
})

test('movement is refused during combat', (t) => {
  const [engine] = start(t, PARTY_FIRST)
  assert.throws(() => engine.act({ type: 'move', to: 'start' }), refused(IllegalActionError, /combat/))
})

test('the referee proposal of an attack waits for the player', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 15, 4, 1, 1, 10, 5, 2])
  const proposed = engine.act(
    { type: 'propose', procedure: 'ose.attack', reason: 'He lunges', inputs: { member: 'c1', monster: 'm1' } }, 'referee',
  )
  assert.deepEqual(types(proposed), ['proposal'])
  assert.equal((rows(engine)[0]!.hp as { value: number }).value, 4)
  engine.act({ type: 'answer_proposal', id: 'p1', answer: 'confirm' })
  assert.equal((rows(engine)[0]!.hp as { value: number }).value, 0)
})

test('a monster ai procedure runs as auto', (t) => {
  const [engine] = start(t, PARTY_FIRST)
  const levels = new Map(engine.procedures().map((p) => [p.name, p.confirm]))
  assert.equal(levels.get('flextale.simple_ai'), 'auto')
  assert.equal(levels.get('ose.initiative'), 'auto')
  assert.equal(levels.get('ose.attack'), 'confirm')
})

test('a defeat logs combat ended after the monsters act and nothing after it', (t) => {
  const party = [{ ...BRANNOC, hp: { value: 3, max: 6 } }]
  const engine = make(t, [...TO_COMBAT, ...GOBLIN_HP, ...MONSTERS_FIRST, 1, 1, 20, 6], { party })
  const events = enter(engine)
  const ended = events.findIndex((e) => e.type === 'combat_ended')
  assert.ok(!events.slice(ended).some((e) => e.type === 'ose.phase_changed'))
})

test('a fight with no standing member is refused and changes nothing', (t) => {
  const engine = make(t, [...TO_COMBAT, ...GOBLIN_HP, ...MONSTERS_FIRST, 1, 1], { party: [] })
  const before = engine.state()
  assert.throws(() => enter(engine), refused(IllegalActionError, /standing/))
  assert.deepEqual(engine.state(), before)
})

test('exploring takes a dungeon turn', (t) => {
  const [engine, events] = start(t, PARTY_FIRST)
  assert.ok(types(events).includes('time_passed'))
  assert.equal(Math.floor(engine.state().time! / 600), 1)
})

test('a monster attack uses the targets armor class and names it', (t) => {
  const engine = make(t, [...TO_COMBAT, ...GOBLIN_HP, ...MONSTERS_FIRST, 1, 1, 20, 1, 1, 1, 3], { party: [{ ...BRANNOC, ac_modifier: 6 }] })
  const thrown = card(enter(engine), 'ose.monster_attack')
  assert.equal(thrown.target.value, 16)
  assert.ok(thrown.target.source.includes("Brannoc's AC 3"))
})

const ASCENDING = ['ascending_ac']
const VARIABLE = ['variable_weapon_damage']
// Goblin AC 6 is ascending AC 13. A level 1 attacker has attack bonus +0 and STR 14 adds 1.

test('ascending ac hits at the ascending target and names the rule', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 12, 4, 1, 1, 10, 5, 2], { rules: ASCENDING })
  const thrown = card(attack(engine), 'ose.attack')
  assert.equal(thrown.target.value, 13)
  assert.equal(thrown.outcome, 'hit')
  assert.equal(thrown.total, 13)
  assert.ok(thrown.target.source.includes('ascending AC 13'))
  assert.ok(thrown.target.source.includes('attack bonus +0'))
  assert.equal(thrown.cite.rule, 'ose.ascending_ac')
})

test('ascending ac misses one below the target', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 11, 1, 1, 10, 1, 1, 10, 5, 2], { rules: ASCENDING })
  const thrown = card(attack(engine), 'ose.attack')
  assert.equal(thrown.outcome, 'miss')
  assert.equal(thrown.total, 12)
})

test('ascending attack bonus comes from thac0', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 10, 4, 1, 1, 10, 5, 2], { party: [{ ...BRANNOC, level: 4 }], rules: ASCENDING })
  const thrown = card(attack(engine), 'ose.attack')
  assert.equal(thrown.total, 13)
  assert.equal(thrown.outcome, 'hit')
  assert.ok(thrown.target.source.includes('attack bonus +2'))
})

test('a monster attack uses the ascending ac of the target', (t) => {
  const engine = make(t, [...TO_COMBAT, ...GOBLIN_HP, ...MONSTERS_FIRST, 1, 1, 16, 1, 1, 1, 3], {
    party: [{ ...BRANNOC, ac_modifier: 6 }], rules: ASCENDING,
  })
  const thrown = card(enter(engine), 'ose.monster_attack')
  assert.equal(thrown.target.value, 16)
  assert.ok(thrown.target.source.includes('ascending AC 16'))
  assert.equal(thrown.cite.rule, 'ose.ascending_ac')
  assert.equal(thrown.outcome, 'hit')
})

/** Give Brannoc an OSE weapon item through the character sheet, as the player does. */
function wield(engine: Engine, name: string, damage: string, equipped: boolean): void {
  const row = carry(engine, 'c1', name)
  const set = (cell: string, value: unknown) => engine.act({ type: 'set_field', who: 'c1', field: 'items', row, cell, value })
  set('kind', 'weapon')
  set('damage', damage)
  set('equipped', equipped)
}

function startArmed(t: TestContext, tail: number[], weapons: [string, string, boolean][], options: MakeOptions = {}): Engine {
  const engine = make(t, [...TO_COMBAT, ...GOBLIN_HP, ...tail], options)
  for (const [name, damage, equipped] of weapons) wield(engine, name, damage, equipped)
  enter(engine)
  return engine
}

test('an attack rolls the damage of the equipped weapon with variable weapon damage', (t) => {
  const weapons: [string, string, boolean][] = [['Dagger', '1d4', false], ['Sword', '1d8', true]]
  const engine = startArmed(t, [...PARTY_FIRST, 15, 8, 1, 1, 10, 5, 2], weapons, { rules: VARIABLE })
  const damage = card(attack(engine), 'ose.damage')
  assert.equal(damage.dice, '1d8')
  assert.deepEqual(damage.rolls, [8])
  assert.ok(!damage.text.includes('default'))
})

test('a listed weapon that the Referee hands over rolls its die once it is equipped', (t) => {
  const engine = make(t, [...TO_COMBAT, ...GOBLIN_HP, ...PARTY_FIRST, 15, 8, 1, 1, 10, 5, 2], { rules: VARIABLE })
  engine.act({ type: 'edit', who: 'c1', change: 'add_item', value: 'Sword', reason: 'A gift.' }, REFEREE)
  const row = engine.state().items![0]!.id
  engine.act({ type: 'set_field', who: 'c1', field: 'items', row, cell: 'equipped', value: true })
  enter(engine)

  assert.equal(card(attack(engine), 'ose.damage').dice, '1d8')
})

test('equipping a second weapon unequips the first, so the attack rolls the die of the second', (t) => {
  const weapons: [string, string, boolean][] = [['Dagger', '1d4', true], ['Sword', '1d8', true]]
  const engine = startArmed(t, [...PARTY_FIRST, 15, 8, 1, 1, 10, 5, 2], weapons, { rules: VARIABLE })

  assert.equal(card(attack(engine), 'ose.damage').dice, '1d8')
  assert.deepEqual(engine.state().items!.map((i) => [i.name, i.data.equipped]), [['Dagger', false], ['Sword', true]])
})

test('a weapon damage that is not dice notation is refused on the character sheet', (t) => {
  const engine = make(t, [], { rules: VARIABLE })

  assert.throws(() => wield(engine, 'Sword', '1-8', true), refused(IllegalActionError, /Damage is dice notation such as 1d8, got '1-8'/))
})

test('an attack with no equipped weapon rolls the default die and the card says so', (t) => {
  const engine = startArmed(t, [...PARTY_FIRST, 15, 4, 1, 1, 10, 5, 2], [['Sword', '1d8', false]], { rules: VARIABLE })
  const damage = card(attack(engine), 'ose.damage')
  assert.equal(damage.dice, '1d6')
  assert.ok(damage.text.includes('default die, no equipped weapon'))
})

test('the equipped weapon of another member does not arm the attacker', (t) => {
  const party = [BRANNOC, { ...BRANNOC, name: 'Wren' }]
  const engine = make(t, [...TO_COMBAT, ...GOBLIN_HP, ...PARTY_FIRST, 15, 4, 1, 1, 10, 5, 2], { party, rules: VARIABLE })
  engine.act({ type: 'set_field', who: 'c2', field: 'items', op: 'add', value: { name: 'Sword' } })
  const row = engine.state().items![0]!.id
  engine.act({ type: 'set_field', who: 'c2', field: 'items', row, cell: 'kind', value: 'weapon' })
  engine.act({ type: 'set_field', who: 'c2', field: 'items', row, cell: 'damage', value: '1d8' })
  engine.act({ type: 'set_field', who: 'c2', field: 'items', row, cell: 'equipped', value: true })
  enter(engine)
  assert.equal(card(attack(engine), 'ose.damage').dice, '1d6')
})

test('without the rule the equipped weapon die is ignored', (t) => {
  const engine = startArmed(t, [...PARTY_FIRST, 15, 4, 1, 1, 10, 5, 2], [['Sword', '1d8', true]])
  assert.equal(card(attack(engine), 'ose.damage').dice, '1d6')
})

test('the cards name the strength modifier in descending ac', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 12, 4, 1, 1, 10, 5, 2])
  const events = attack(engine)
  const thrown = card(events, 'ose.attack')
  const damage = card(events, 'ose.damage')
  assert.equal(thrown.target.value, 13)
  assert.equal(thrown.target.source, 'OSE attack throw: THAC0 19, STR +1 vs AC 6')
  assert.deepEqual(thrown.rolls, [12])
  assert.equal(thrown.total, 13)
  assert.equal(thrown.outcome, 'hit')
  assert.ok(thrown.text.includes('rolled 13 (12, STR +1)'))
  assert.deepEqual(damage.rolls, [4])
  assert.equal(damage.total, 5)
  assert.ok(damage.text.includes('(1d6+1 STR)'))
  assert.equal(damage.detail, '1d6, STR +1, at least 1')
  assert.equal(damage.cite.rule, 'ose.damage')
})

test('the cards name the strength modifier in ascending ac', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 12, 4, 1, 1, 10, 5, 2], { rules: ASCENDING })
  const events = attack(engine)
  const thrown = card(events, 'ose.attack')
  assert.equal(thrown.target.value, 13)
  assert.equal(thrown.target.source, 'OSE attack throw, ascending AC: attack bonus +0, STR +1 vs ascending AC 13')
  assert.ok(thrown.text.includes('(12, STR +1)'))
  assert.ok(card(events, 'ose.damage').text.includes('(1d6+1 STR)'))
})

test('the attack card shows the attack bonus beside the strength modifier', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 12, 4, 1, 1, 10, 5, 2], { party: [{ ...BRANNOC, level: 4 }], rules: ASCENDING })
  const thrown = card(attack(engine), 'ose.attack')
  assert.equal(thrown.total, 15)
  assert.ok(thrown.text.includes('rolled 15 (12, attack bonus +2, STR +1)'))
})

test('a zero strength modifier leaves str off the cards', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 15, 4, 1, 1, 10, 5, 2], { party: [{ ...BRANNOC, abilities: { STR: 10, DEX: 12 } }] })
  const events = attack(engine)
  const thrown = card(events, 'ose.attack')
  const damage = card(events, 'ose.damage')
  assert.ok(!thrown.target.source.includes('STR'))
  assert.ok(!thrown.text.includes('STR'))
  assert.ok(!damage.text.includes('STR'))
  assert.ok(damage.text.includes('(1d6)'))
  assert.equal(damage.detail, '1d6, at least 1')
})

test('a member without abilities leaves str off the cards', (t) => {
  const { abilities: _abilities, ...plain } = BRANNOC
  const [engine] = start(t, [...PARTY_FIRST, 15, 4, 1, 1, 10, 5, 2], { party: [plain] })
  const events = attack(engine)
  const thrown = card(events, 'ose.attack')
  assert.ok(!thrown.target.source.includes('STR'))
  assert.ok(!thrown.text.includes('STR'))
  assert.ok(!card(events, 'ose.damage').text.includes('STR'))
})

test('a monster attack card never names strength', (t) => {
  const engine = make(t, [...TO_COMBAT, ...GOBLIN_HP, ...MONSTERS_FIRST, 1, 1, 20, 1, 1, 1, 3])
  const thrown = card(enter(engine), 'ose.monster_attack')
  assert.ok(!thrown.target.source.includes('STR'))
  assert.ok(!thrown.text.includes('STR'))
})

const DARK_LINE = 'The party fights in darkness: -4 to hit (house rule).'
const darkLines = (events: Event[]) => events.filter((e) => e.text === DARK_LINE)
const removeTorch = (engine: Engine) => engine.act({ type: 'light', op: 'remove', id: 'l1' })
const HITS_BY_ONE = [13, 4, 1, 1, 10, 5, 2] // Brannoc rolls 13 + 1 for STR against need 13 and kills m1, then m2 misses

test('with no light a member attacks at -4, and the card names the house rule', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 13, 1, 1, 10, 1, 1, 10, 5, 2])
  removeTorch(engine)

  const thrown = card(attack(engine), 'ose.attack')

  assert.deepEqual([thrown.outcome, thrown.total, thrown.target.value], ['miss', 10, 13])
  assert.equal(thrown.text, 'Brannoc attacks goblin m1: rolled 10 (13, STR +1, -4, darkness (house rule)), needs 13. Miss.')
  assert.equal(thrown.target.source, 'OSE attack throw: THAC0 19, STR +1, -4, darkness (house rule) vs AC 6')
  assert.equal(thrown.cite.rule, 'ose.attack_rolls')
})

test('by the light of a torch the same roll hits, and the card names no darkness', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, ...HITS_BY_ONE])

  const thrown = card(attack(engine), 'ose.attack')

  assert.deepEqual([thrown.outcome, thrown.total], ['hit', 14])
  assert.ok(!thrown.text.includes('darkness') && !thrown.target.source.includes('darkness'))
})

test('on a settlement with no light the same roll hits', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, ...HITS_BY_ONE])
  removeTorch(engine)
  engine.act({ type: 'set_map', change: 'settlement', settlement: true, reason: 'A safe town.' }, REFEREE)

  assert.equal(card(attack(engine), 'ose.attack').outcome, 'hit')
})

test('a monster attacks the same with and without light', (t) => {
  const [lit, dark] = [true, false].map((light) => {
    const engine = make(t, [...TO_COMBAT, ...GOBLIN_HP, ...MONSTERS_FIRST, 1, 1, 14, 1, 1, 1, 3])
    if (!light) removeTorch(engine)
    return card(enter(engine), 'ose.monster_attack')
  })

  assert.equal(dark!.outcome, 'hit')
  assert.deepEqual([dark!.text, dark!.target], [lit!.text, lit!.target])
})

test('a fight that starts in the dark says so once', (t) => {
  const engine = make(t, [...TO_COMBAT, ...GOBLIN_HP, ...PARTY_FIRST, 2, 1, 1, 10, 1, 1, 10, 5, 2])
  removeTorch(engine)

  assert.equal(darkLines(enter(engine)).length, 1)
  assert.equal(darkLines(attack(engine)).length, 0)
})

test('a fight that starts by the light of a torch says nothing of darkness', (t) => {
  const [, events] = start(t, PARTY_FIRST)
  assert.equal(darkLines(events).length, 0)
})

test('exploring a new area wakes the referee', (t) => {
  const [, events] = start(t, PARTY_FIRST)

  assert.ok(wakes(events).length)
})

test('an attack that leaves the fight going raises no wake and the one that ends it wakes the referee', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 15, 4, 1, 1, 10, 5, 2, 18, 2])

  assert.deepEqual(wakes(attack(engine)), [])
  const woken = wakes(attack(engine, 'm2'))
  assert.equal(woken.length, 1)
  assert.ok((woken[0]!.reason as string).includes('victory'))
})

test('a special action wakes the referee to rule on it', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 1, 1, 10, 1, 1, 10, 5, 2])

  const result = engine.act({ type: 'procedure', name: 'ose.special_action', inputs: { member: 'c1', description: 'Kicks over the brazier' } })

  const woken = wakes(result)
  assert.equal(woken.length, 1)
  assert.ok((woken[0]!.reason as string).includes('Kicks over the brazier'))
})

test('a combat encounter places one group token with a label in its area', (t) => {
  const [engine, events] = start(t, PARTY_FIRST)

  const [token] = groupTokens(engine)
  assert.deepEqual([token!.ref, token!.label, token!.area], ['goblin', '2 goblins', 'area-2'])
  const shown = events.find((e) => e.type === 'token')!
  assert.ok(!shown.hidden)
  assert.ok(types(events).indexOf('token') < types(events).indexOf('combat_started'))
})

const THREE_GOBLINS: Record<string, Ranges> = { ...TABLES, 'combat-encounter-a': [[1, 20, 'Three fake goblins']] }
const MISS = [1, 1, 10] // a goblin's turn: attack, closest foe, rolls 10 against need 14

test('when one of three goblins dies the token label changes and when all are out the token goes', (t) => {
  const tail = [4, 3, 2, ...PARTY_FIRST, 15, 4, ...MISS, ...MISS, ...PARTY_FIRST, 18, 2, ...MISS, ...PARTY_FIRST, 18, 1]
  const engine = make(t, [...TO_COMBAT, ...tail], { tables: THREE_GOBLINS })
  enter(engine)
  const [token] = groupTokens(engine)
  assert.equal(token!.label, '3 goblins')

  const first = attack(engine)
  assert.equal(groupTokens(engine)[0]!.label, '2 goblins')
  assert.ok(first.some((e) => e.type === 'token_label' && e.label === '2 goblins'))
  attack(engine, 'm2')
  assert.equal(groupTokens(engine)[0]!.label, 'goblin')

  const last = attack(engine, 'm3')
  assert.deepEqual(groupTokens(engine), [])
  const removed = last.find((e) => e.type === 'token')!
  assert.deepEqual([removed.change, (removed.token as Token).id], ['removed', token!.id])
  assert.ok(types(last).indexOf('token') < types(last).indexOf('combat_ended'))
})

test('a fight with two groups keeps two tokens and each row names its token', (t) => {
  const engine = make(t, [...TO_COMBAT, ...GOBLIN_HP, ...PARTY_FIRST, ...HOSTILE, 5, 5, 5, 5])
  enter(engine)
  const joined = engine.act({ type: 'ambush.ambush', monsters: 'One fake ogre' })

  const [goblins, ogre] = groupTokens(engine)
  assert.deepEqual([goblins!.label, ogre!.label], ['2 goblins', 'ogre'])
  assert.deepEqual(rows(engine).map((r) => [r.id, r.name, r.token]), [
    ['m1', 'goblin', goblins!.id], ['m2', 'goblin', goblins!.id], ['m3', 'ogre', ogre!.id],
  ])
  assert.ok(types(joined).includes('combat_joined'))
  assert.equal(combat(engine).round, 1)
})

test('a group that is all out loses its token while the fight goes on', (t) => {
  const engine = make(t, [...TO_COMBAT, ...GOBLIN_HP, ...PARTY_FIRST, ...HOSTILE, 5, 5, 5, 5])
  enter(engine)
  engine.act({ type: 'ambush.ambush', monsters: 'One fake ogre' })
  engine.act({ type: 'edit', who: 'm3', change: 'hp', value: '-20', reason: 'A falling stone' }, 'referee')

  const tokens = groupTokens(engine)
  assert.equal(tokens.length, 1)
  assert.equal(tokens[0]!.label, '2 goblins')
  assert.equal(combat(engine).rows[2]!.out, true)
})

test('a group that is not hostile stands by during a fight until the player attacks it', (t) => {
  const engine = make(t, [...TO_COMBAT, ...GOBLIN_HP, ...PARTY_FIRST, ...NEUTRAL, 5, 5, 5, 5])
  enter(engine)

  const met = engine.act({ type: 'ambush.ambush', monsters: 'One fake ogre' })

  assert.deepEqual(groupTokens(engine).map((token) => token.label), ['2 goblins', 'ogre'])
  assert.deepEqual(rows(engine).map((r) => r.name), ['goblin', 'goblin'])
  assert.equal(wakes(met).length, 1)

  engine.act(engine.availableActions().find((action) => action.label === 'Attack the ogre')!.command)

  assert.deepEqual(rows(engine).map((r) => r.name), ['goblin', 'goblin', 'ogre'])
})

test('the engine refuses a player edit of a combat field', (t) => {
  const [engine] = start(t, PARTY_FIRST)
  const before = engine.state()
  assert.throws(() => engine.act({ type: 'set_field', who: 'm1', field: 'hp', part: 'value', value: 1 }), DerivedFieldError)
  assert.deepEqual(engine.state(), before)
})

test('the combat field specs are the ose columns and every one is derived', (t) => {
  const [engine] = start(t, PARTY_FIRST)
  const columns = engine.fieldSpecs().combat
  assert.deepEqual(columns.map((c) => [c.key, c.type, c.edit]), [['hp', 'track', 'derived'], ['status', 'choice', 'derived']])
})

test('the engine removes the token of a group that a plugin sets out directly', (t) => {
  const [engine] = start(t, PARTY_FIRST)

  const events = engine.act({ type: 'ambush.rout' })

  assert.deepEqual(groupTokens(engine), [])
  assert.deepEqual(types(events), ['ambush.routed', 'token'])
})

function place(engine: Engine, label = '2 goblins', ref = 'goblin', area = 'start'): string {
  const event = one(engine.act(
    { type: 'token', change: 'place', kind: 'monster', ref, label, area, reason: 'They guard the room.' }, 'referee',
  ))
  return (event.token as Token).id
}

function startFight(engine: Engine, tokens: string[], reason = 'The goblins attack.', attacker = 'monsters'): Event[] {
  return engine.act({ type: 'ose.start_fight', tokens, attacker, reason }, 'referee')
}

test('start fight turns a placed monster token into a fight', (t) => {
  const engine = make(t, [...GOBLIN_HP, ...PARTY_FIRST])
  const token = place(engine)

  const events = startFight(engine, [token])

  const fight = combat(engine)
  assert.deepEqual(fight.rows.map((r) => [r.name, r.token, r.hp]), [
    ['goblin', token, { value: 4, max: 4 }], ['goblin', token, { value: 3, max: 3 }],
  ])
  assert.deepEqual([fight.round, ose(engine).phase], [1, 'party'])
  assert.ok(types(events).includes('combat_started') && types(events).includes('ose.phase_changed'))
  assert.deepEqual(initiativeCards(events), [['Party first', [5, 2]]])
  assert.equal(events[0]!.text, 'The monsters attack. Combat begins against goblin (4 HP), goblin (3 HP). Reason: The goblins attack.')
})

test('the start of a fight says that the party attacks when the player starts it or the Referee says so', (t) => {
  const engine = make(t, [4, ...PARTY_FIRST, 3])
  const [first, second] = [place(engine, 'goblin'), place(engine, 'goblin')]

  const started = engine.act({ type: 'ose.start_fight', tokens: [first] })
  const joined = startFight(engine, [second], 'He turns on the other one.', 'party')

  assert.equal(started[0]!.text, 'The party attacks. Combat begins against goblin (4 HP).')
  assert.equal(joined[0]!.text, 'The party attacks. The fight now includes goblin (3 HP). Reason: He turns on the other one.')
})

test('start fight takes the stat block from the token ref', (t) => {
  const engine = make(t, [...Array<number>(12).fill(6), ...PARTY_FIRST])
  const token = place(engine, '3 goblin-eating brutes', 'ogre')

  startFight(engine, [token])

  assert.deepEqual(rows(engine).map((r) => r.name), ['ogre', 'ogre', 'ogre'])
  assert.deepEqual(ose(engine).stats.m1!.attacks, [{ count: 1, name: null, damage: '1d10' }])
})

test('a token ref that holds the name of another monster picks its own stat block', (t) => {
  const engine = make(t, [...Array<number>(5).fill(6), ...PARTY_FIRST])
  const token = place(engine, 'ogre mage', 'ogre_mage')

  startFight(engine, [token])

  assert.deepEqual([rows(engine)[0]!.name, ose(engine).stats.m1!.ac], ['ogre mage', 4])
})

test('a second token joins a running fight', (t) => {
  const engine = make(t, [...GOBLIN_HP, ...PARTY_FIRST, 5])
  const first = place(engine)
  const second = place(engine, 'goblin')
  startFight(engine, [first])

  const events = startFight(engine, [second])

  assert.ok(types(events).includes('combat_joined'))
  assert.deepEqual(rows(engine).map((r) => r.token), [first, first, second])
})

const ALDO: NewMember = { ...BRANNOC, name: 'Aldo' }
const SURPRISED = { neither: [5, 5], party: [1, 5], monsters: [5, 1], both: [1, 1] }
const AMBUSHED = { type: 'ambush.ambush', monsters: 'Two goblins' }

/** The rolls of an encounter, distance, surprise and reaction, with `side` surprised. */
const encounterRolls = (side: keyof typeof SURPRISED, reaction = [1, 1]) => [2, 2, ...SURPRISED[side], ...reaction]
const texts = (events: Event[]) => events.map((e) => e.text)
const attackers = (engine: Engine) => new Set(engine.availableActions().filter((a) => a.id.startsWith('attack:')).map((a) => a.id.split(':')[1]))
const attackGroup = (engine: Engine) => engine.act(engine.availableActions().find((a) => a.id.startsWith('start_fight:'))!.command)

test('when only the monsters are surprised, the party has round 1 alone and round 2 rolls initiative', (t) => {
  const engine = make(t, [...encounterRolls('monsters'), ...GOBLIN_HP, 2, 2, ...PARTY_FIRST], { party: [BRANNOC, ALDO] })

  const started = engine.act(AMBUSHED)

  assert.ok(texts(started).includes('The monsters are surprised. The party acts first, alone.'))
  assert.deepEqual(initiativeCards(started), [])
  assert.deepEqual([combat(engine).round, combat(engine).phase_label], [1, 'party acts'])
  assert.deepEqual(attackers(engine), new Set(['c1', 'c2']))

  const played = [...attack(engine, 'm1', 'c1'), ...attack(engine, 'm1', 'c2')]

  assert.ok(!types(played).includes('monster_turn'))
  assert.deepEqual(played.filter((e) => e.type === 'round_started').map((e) => e.round), [2])
  assert.deepEqual(initiativeCards(played), [['Party first', [5, 2]]])
})

test('when only the party is surprised, each monster has its turn in round 1 and the party waits for round 2', (t) => {
  const engine = make(t, [...encounterRolls('party'), ...GOBLIN_HP, ...PARTY_FIRST], { plugins: ['ose', 'ambush'], stocker: 'ose' })

  const started = engine.act(AMBUSHED)

  assert.ok(texts(started).includes('The party is surprised. The monsters act first, alone.'))
  assert.deepEqual(initiativeCards(started), [])
  const act = (monster: string) => engine.act({ type: 'ose.monster_action', monster, kind: 'other', action: 'howls', target: '', reason: 'It is bold.' }, 'referee')
  act('m1')
  assert.deepEqual([combat(engine).round, attackers(engine)], [1, new Set()])
  const last = act('m2')
  assert.deepEqual(initiativeCards(last), [['Party first', [5, 2]]])
  assert.deepEqual([combat(engine).round, attackers(engine)], [2, new Set(['c1'])])
})

test('monsters that surprise the party and win the next initiative act in both rounds in one command', (t) => {
  const miss = [1, 1, 3] // attack, closest foe, miss
  const engine = make(t, [...encounterRolls('party'), ...GOBLIN_HP, ...miss, ...miss, ...MONSTERS_FIRST, ...miss, ...miss])

  const events = engine.act(AMBUSHED)

  assert.equal(events.filter((e) => e.procedure === 'ose.monster_attack').length, 4)
  assert.deepEqual([combat(engine).round, combat(engine).phase_label], [2, 'party acts'])
})

for (const side of ['both', 'neither'] as const) {
  test(`with ${side} of the sides surprised, round 1 rolls initiative`, (t) => {
    const engine = make(t, [...encounterRolls(side), ...GOBLIN_HP, ...PARTY_FIRST])

    assert.deepEqual(initiativeCards(engine.act(AMBUSHED)), [['Party first', [5, 2]]])
  })
}

test('an attack on a surprised group gives the party round 1 alone while no time has passed', (t) => {
  const engine = make(t, [...encounterRolls('monsters', [3, 4]), ...GOBLIN_HP, 2, ...PARTY_FIRST])
  engine.act(AMBUSHED)

  assert.deepEqual(initiativeCards(attackGroup(engine)), [])
  const played = attack(engine)

  assert.ok(!types(played).includes('monster_turn'))
  assert.deepEqual([combat(engine).round, initiativeCards(played).length], [2, 1])
})

test('the dungeon turn of the step into a room does not end the surprise of the monsters in it', (t) => {
  const engine = make(t, [16, 1, ...encounterRolls('monsters', [3, 4]), ...GOBLIN_HP])
  enter(engine)

  const started = attackGroup(engine)

  assert.ok(texts(started).includes('The monsters are surprised. The party acts first, alone.'))
})

test('an attack on a surprised group a round later starts a normal round 1', (t) => {
  const engine = make(t, [...encounterRolls('monsters', [3, 4]), ...GOBLIN_HP, ...PARTY_FIRST])
  engine.act(AMBUSHED)
  engine.act({ type: 'pass_time', amount: 1, unit: 'round' }, 'referee')

  assert.deepEqual(initiativeCards(attackGroup(engine)), [['Party first', [5, 2]]])
})

test('a surprised group that joins a fight changes nothing in the round', (t) => {
  const engine = make(t, [...TO_COMBAT, ...GOBLIN_HP, ...PARTY_FIRST, ...encounterRolls('monsters'), ...GOBLIN_HP, 2, ...Array<number[]>(4).fill([1, 1, 3]).flat(), ...PARTY_FIRST])
  enter(engine)

  const joined = engine.act(AMBUSHED)
  const played = attack(engine)

  assert.ok(types(joined).includes('combat_joined'))
  assert.equal(played.filter((e) => e.type === 'monster_turn').length, 4)
})

const BAD_CALLS: [string, { reason?: string; tokens?: string[]; attacker?: string }, RegExp][] = [
  ['reason', { reason: ' ' }, /reason/],
  ['attacker', { attacker: 'goblins' }, /attacker must be party or monsters/],
  ['token', { tokens: [] }, /token/],
  ['no token', { tokens: ['nope'] }, /no token/],
]

for (const [id, change, match] of BAD_CALLS) {
  test(`start fight refuses a bad call and changes nothing [${id}]`, (t) => {
    const engine = make(t, [...GOBLIN_HP, ...PARTY_FIRST])
    const token = place(engine)
    const call = { tokens: [token], reason: 'x', ...change }

    assert.throws(() => startFight(engine, call.tokens, call.reason, call.attacker), refused(IllegalActionError, match))

    assert.equal(engine.state().combat, null)
  })
}

test('start fight refuses a token outside the party area or already fighting', (t) => {
  const engine = make(t, [...GOBLIN_HP, ...PARTY_FIRST])
  const away = place(engine, '2 goblins', 'goblin', 'area-2')
  const here = place(engine)

  assert.throws(() => startFight(engine, [away]), refused(IllegalActionError, /party's area/))
  startFight(engine, [here])
  assert.throws(() => startFight(engine, [here]), refused(IllegalActionError, /already/))
})

const TO_START = { connection: 'start-area-2' }
const run = (engine: Engine, way: object = TO_START) => engine.act({ type: 'ose.run', way })
const withdraw = (engine: Engine, way: object = TO_START) => engine.act({ type: 'ose.withdraw', way })
const monsterAttacks = (events: Event[]) => events.filter((e) => e.procedure === 'ose.monster_attack')
const results = (events: Event[]) => events.filter((e) => e.type === 'combat_ended').map((e) => e.result)
const partyAt = (engine: Engine) => engine.state().maps[engine.state().active_map!]!.tokens.find((token) => token.kind === 'party')!.area

test('running gives each monster one attack at +2, ends the fight as fled, then takes the step', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 1, 12, 4, 1, 11]) // each goblin: its target, d20 against need 14, damage on a hit

  const events = run(engine)

  assert.deepEqual(monsterAttacks(events).map((e) => [e.outcome, e.text]), [
    ['hit', 'goblin m1 attacks Brannoc: rolled 14 (12, +2, running away), needs 14. Hit.'],
    ['miss', 'goblin m2 attacks Brannoc: rolled 13 (11, +2, running away), needs 14. Miss.'],
  ])
  assert.deepEqual(results(events), ['fled'])
  const order = types(events).filter((type) => ['mechanics', 'combat_ended', 'moved', 'wake'].includes(type))
  assert.deepEqual(order.slice(-3), ['combat_ended', 'moved', 'wake'])
  assert.equal(wakes(events).at(-1)!.reason, 'the party flees from 2 goblins in Area 2, and the Referee decides whether the monsters follow')
  assert.deepEqual([engine.state().combat, partyAt(engine)], [null, 'start'])
})

test('a member who dies as the party runs falls in the area of the fight, and the living leave', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 2, 15, 6, 1, 3], { party: [BRANNOC, ALDO] })

  const events = run(engine)

  assert.deepEqual(monsterAttacks(events).map((e) => e.defender), ['Aldo', 'Brannoc'])
  assert.deepEqual([results(events), partyAt(engine)], [['fled'], 'start'])
  engine.act({ type: 'leave_behind', member: 'c2' })
  const body = engine.state().maps[engine.state().active_map!]!.tokens.find((token) => token.kind === 'body')!
  assert.deepEqual([body.label, body.area], ["Aldo's body", 'area-2'])
})

test('when the last member dies as the party runs, the fight ends in defeat and no step follows', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 1, 15, 6])

  const events = run(engine)

  assert.equal(monsterAttacks(events).length, 1)
  assert.deepEqual([results(events), partyAt(engine)], [['defeat'], 'area-2'])
})

test('a party that withdraws after it acted first leaves at the end of the round, with no attack at +2', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 2, ...MISS, ...MISS])

  const said = withdraw(engine)
  assert.equal(card(said, 'ose.withdraw').text, 'The party withdraws to Start at the end of round 1.')
  assert.equal(combat(engine).round, 1)
  const events = attack(engine)

  assert.deepEqual(monsterAttacks(events).map((e) => e.total), [10, 10])
  assert.deepEqual(types(events).filter((type) => ['round_ended', 'combat_ended', 'moved'].includes(type)), ['round_ended', 'combat_ended', 'moved'])
  assert.deepEqual([results(events), partyAt(engine)], [['fled'], 'start'])
})

test('a party that withdraws after the monsters acted plays the next round in full, then leaves', (t) => {
  const [engine] = start(t, [...MONSTERS_FIRST, ...MISS, ...MISS, 2, ...PARTY_FIRST, 2, ...MISS, ...MISS])

  withdraw(engine)
  const first = attack(engine)
  const second = attack(engine)

  assert.deepEqual([results(first), monsterAttacks(first).length], [[], 0])
  assert.deepEqual([results(second), monsterAttacks(second).map((e) => e.total)], [['fled'], [10, 10]])
  assert.equal(partyAt(engine), 'start')
})

test('a victory during a withdrawal ends the fight with no step', (t) => {
  const [engine] = start(t, PARTY_FIRST)
  withdraw(engine)

  const events = ['m1', 'm2'].flatMap((who) => engine.act({ type: 'edit', who, change: 'hp', value: '-9', reason: 'A rockfall.' }, 'referee'))

  assert.deepEqual([results(events), partyAt(engine)], [['victory'], 'area-2'])
})

test('a withdrawal whose way is closed at its end keeps the party in the fight', (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 2, ...MISS, ...MISS, ...PARTY_FIRST])
  engine.act({ type: 'set_map', change: 'door', connection: 'start-area-2', door: { state: 'open' }, reason: 'A door.' }, 'referee')
  withdraw(engine)
  engine.act({ type: 'door', connection: 'start-area-2', action: 'close' })

  const events = attack(engine)

  assert.ok(texts(events).includes('The way out is no longer open. The fight goes on.'))
  assert.deepEqual([results(events), combat(engine).round, partyAt(engine)], [[], 2, 'area-2'])
})

const leaveActions = (engine: Engine) => engine.availableActions().filter((a) => /^(Withdraw|Run) /.test(a.label))
const leaveLabels = (engine: Engine) => leaveActions(engine).map((a) => a.label)

test('each open way out offers Withdraw and Run, by the name of an area that the player knows or of the way', (t) => {
  const engine = make(t, [...HOSTILE, ...GOBLIN_HP, ...PARTY_FIRST])
  const setMap = (change: object) => engine.act({ type: 'set_map', reason: 'The map.', ...change }, 'referee')
  setMap({ change: 'fog', area: 'chamber', fog: 'known' })
  setMap({ change: 'door', connection: 'start-dead-end', door: { state: 'closed' } })
  engine.act({ type: 'make_map', source: 'referee', map: 'below', name: 'Below', reason: 'r', size: [100, 100], areas: [{ id: 'pit', name: 'Pit' }], connections: [] }, 'referee')
  setMap({ change: 'add_link', link: { id: 'down', area: 'start', label: 'stairs down', target: { map: 'below', area: 'pit' } } })
  engine.act(AMBUSHED)

  assert.deepEqual(leaveLabels(engine), [
    'Withdraw to the east passage', 'Withdraw to Chamber', 'Withdraw to the stairs down',
    'Run to the east passage', 'Run to Chamber', 'Run to the stairs down',
  ])
  assert.deepEqual(leaveActions(engine).map((a) => a.group), ['Withdraw', 'Run'].flatMap((label) => [
    { label, entry: 'the east passage' }, { label, entry: 'Chamber' }, { label, entry: 'the stairs down' },
  ]))

  engine.act(leaveActions(engine)[0]!.command)

  assert.deepEqual(leaveLabels(engine), ['Run to the east passage', 'Run to Chamber', 'Run to the stairs down'])
  assert.throws(() => withdraw(engine), refused(IllegalActionError, /already withdraws/))
})

test("the Referee's list of actions names no group", async (t) => {
  const [engine] = start(t, PARTY_FIRST)

  const { output } = await refereeCalls(engine, 'state')

  const { actions } = output as { actions: object[] }
  assert.deepEqual(actions.at(-1), { id: 'ose.run:connection:start-area-2', label: 'Run to Start', command: { type: 'ose.run', way: TO_START } })
})

test('a link that leads to no map yet is no way out of a fight, and stays a way out of the room', (t) => {
  const engine = make(t, [...HOSTILE, ...GOBLIN_HP, ...PARTY_FIRST])
  engine.act({ type: 'set_map', reason: 'The map.', change: 'add_link', link: { id: 'down', area: 'start', label: 'stairs down' } }, 'referee')
  assert.ok(engine.availableActions().some((action) => action.label === 'Take the stairs down'))
  engine.act(AMBUSHED)

  assert.ok(!leaveLabels(engine).some((label) => label.includes('stairs down')))
  for (const command of [run, withdraw]) {
    assert.throws(() => command(engine, { link: 'down' }), refused(IllegalActionError, /no open way/))
  }
})

test('a flight through a link with a link time shows it, and passes it after the round', (t) => {
  const engine = make(t, [...HOSTILE, ...GOBLIN_HP, ...PARTY_FIRST, 1, 1, 1, 1])
  engine.act({ type: 'make_map', source: 'referee', map: 'town', name: 'Town', reason: 'r', size: [100, 100], areas: [{ id: 'gate', name: 'Gate' }], connections: [] }, 'referee')
  engine.act({
    type: 'set_map', reason: 'The road.', change: 'add_link',
    link: { id: 'road', area: 'start', label: 'road', target: { map: 'town', area: 'gate' }, time: { amount: 24, unit: 'turn' } },
  }, 'referee')
  engine.act(AMBUSHED)
  assert.deepEqual(leaveLabels(engine).filter((label) => label.includes('road')), ['Withdraw to the road (4 hours)', 'Run to the road (4 hours)'])

  const events = run(engine, { link: 'road' })

  assert.deepEqual(events.filter((e) => e.type === 'time_passed').map((e) => [e.seconds, e.link_time]), [[10, undefined], [24 * 600, true]])
  assert.equal(engine.state().time, 24 * 600 + 10)
  assert.equal(engine.state().active_map, 'town')
})

test('two ways out to one known area are told apart by their names', (t) => {
  const engine = make(t, [...HOSTILE, ...GOBLIN_HP, ...PARTY_FIRST])
  const setMap = (change: object) => engine.act({ type: 'set_map', reason: 'The map.', ...change }, 'referee')
  setMap({ change: 'fog', area: 'chamber', fog: 'known' })
  setMap({ change: 'add_link', link: { id: 'hatch', area: 'start', label: 'hatch', target: { map: engine.state().active_map, area: 'chamber' } } })
  engine.act(AMBUSHED)

  assert.deepEqual(leaveLabels(engine).filter((label) => label.startsWith('Run')).slice(1), [
    'Run to the south passage', 'Run to the crawl', 'Run to the hatch',
  ])
})

for (const command of [run, withdraw]) {
  test(`${command.name} is refused outside a fight, outside the party's phase, for the Referee, and through a closed door`, (t) => {
    const engine = make(t, [...encounterRolls('party'), ...GOBLIN_HP, ...PARTY_FIRST], { plugins: ['ose', 'ambush'], stocker: 'ose' })
    assert.throws(() => command(engine), refused(IllegalActionError, /no combat/))
    engine.act(AMBUSHED) // the monsters act first, and wait for the Referee

    assert.throws(() => command(engine), refused(IllegalActionError, /not the party's turn/))
    assert.deepEqual(leaveActions(engine), [])

    for (const monster of ['m1', 'm2']) {
      engine.act({ type: 'ose.monster_action', monster, kind: 'other', action: 'howls', target: '', reason: 'It is bold.' }, 'referee')
    }
    engine.act({ type: 'set_map', change: 'door', connection: 'start-area-2', door: { state: 'closed' }, reason: 'A door.' }, 'referee')
    assert.throws(() => command(engine), refused(IllegalActionError, /no open way/))
    assert.throws(() => engine.act({ type: `ose.${command.name}`, way: { connection: 'start-chamber' } }, 'referee'), refused(IllegalActionError, /only the player/))
  })
}

const hold = (engine: Engine) => engine.act({ type: 'ose.hold' })
const held = (events: Event[]) => events.filter((e) => e.type === 'ose.held').map((e) => e.text)
const holdActions = (engine: Engine) => engine.availableActions().filter((a) => a.label === "End the party's turn").map((a) => a.command)

test("the end of the party's turn holds each member who has not acted, and the monsters act", (t) => {
  const [engine] = start(t, [...PARTY_FIRST, 2, ...MISS, ...MISS, ...PARTY_FIRST], { party: [BRANNOC, ALDO, { ...BRANNOC, name: 'Wren' }] })
  attack(engine)
  assert.deepEqual(holdActions(engine), [{ type: 'ose.hold' }])

  const events = hold(engine)

  assert.deepEqual(held(events), ['Aldo holds.', 'Wren holds.'])
  assert.deepEqual([monsterAttacks(events).length, combat(engine).round, ose(engine).phase], [2, 2, 'party'])
})

test("the end of the party's turn in a round that the party has alone ends the round", (t) => {
  const engine = make(t, [...encounterRolls('monsters'), ...GOBLIN_HP, ...PARTY_FIRST])
  engine.act(AMBUSHED)

  const events = hold(engine)

  assert.deepEqual([held(events), monsterAttacks(events)], [['Brannoc holds.'], []])
  assert.deepEqual([initiativeCards(events), combat(engine).round], [[['Party first', [5, 2]]], 2])
})

test('a party that withdraws leaves after it ends its turns with no attack', (t) => {
  const [engine] = start(t, [...MONSTERS_FIRST, ...MISS, ...MISS, ...PARTY_FIRST, ...MISS, ...MISS])
  withdraw(engine)

  const first = hold(engine)
  const second = hold(engine)

  assert.deepEqual([results(first), results(second), partyAt(engine)], [[], ['fled'], 'start'])
})

test("the end of the party's turn is refused outside a fight and the party's phase, and for the Referee", (t) => {
  const engine = make(t, [...encounterRolls('party'), ...GOBLIN_HP], { plugins: ['ose', 'ambush'], stocker: 'ose' })
  assert.throws(() => hold(engine), refused(IllegalActionError, /no combat/))
  engine.act(AMBUSHED) // the monsters act first, and wait for the Referee

  assert.throws(() => hold(engine), refused(IllegalActionError, /not the party's turn/))
  assert.deepEqual(holdActions(engine), [])
  assert.throws(() => engine.act({ type: 'ose.hold' }, 'referee'), refused(IllegalActionError, /only the player/))
})

test('monsters that the party fled from keep their token, record, count and hit points for the next fight', (t) => {
  const tail = [4, 3, 2, ...PARTY_FIRST, 15, 4, ...MISS, ...MISS, ...PARTY_FIRST, 1, 3, 1, 3, ...PARTY_FIRST]
  const engine = make(t, [...TO_COMBAT, ...tail], { tables: THREE_GOBLINS })
  enter(engine)
  const [token] = groupTokens(engine)
  const record = encounterOf(engine.state(), token!.id)
  attack(engine) // kills m1

  const fled = run(engine)

  assert.ok(!types(fled).includes('encounter_ended'))
  assert.deepEqual(groupTokens(engine).map((left) => [left.id, left.label]), [[token!.id, '2 goblins']])
  assert.deepEqual(encounterOf(engine.state(), token!.id), record)

  engine.act({ type: 'move', to: 'area-2' })
  attackGroup(engine)

  assert.deepEqual(rows(engine).map((r) => [r.name, r.hp]), [['goblin', { value: 3, max: 3 }], ['goblin', { value: 2, max: 2 }]])
})

test('the Referee is woken when the party flees from monsters that no encounter placed', (t) => {
  const engine = make(t, [...GOBLIN_HP, ...PARTY_FIRST, 1, 3, 1, 3, 1])
  startFight(engine, [place(engine)])

  const fled = run(engine, { connection: 'start-area-2' })

  assert.ok(wakes(fled).some((e) => /flees from 2 goblins in Start/.test(e.reason as string)))
})

test('a withdrawal into a room that holds hostile monsters starts the fight there', (t) => {
  const surprised = [16, 1, ...encounterRolls('party'), ...GOBLIN_HP, ...MISS, ...MISS, ...PARTY_FIRST]
  const engine = make(t, [...HOSTILE, ...GOBLIN_HP, ...PARTY_FIRST, 2, ...MISS, ...MISS, ...surprised])
  engine.act(AMBUSHED)
  withdraw(engine, { connection: 'start-chamber' })

  const events = attack(engine)

  assert.ok(types(events).includes('area_revealed'))
  assert.deepEqual([results(events), partyAt(engine), combat(engine).round], [['fled'], 'chamber', 2])
  assert.equal(new Set(rows(engine).map((row) => row.token)).size, 1)
})
