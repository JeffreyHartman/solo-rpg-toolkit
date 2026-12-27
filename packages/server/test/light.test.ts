/** Tests for the engine light list through `Engine.act`: the burn on each `time_passed` event, the `light` command, and renames. */
import type { LightSource } from '@solo-rpg/shared/protocol'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { writeJson } from '../src/campaign.ts'
import type { Engine } from '../src/engine.ts'
import { ActorError, IllegalActionError, PluginError } from '../src/errors.ts'
import { newSource } from '../src/light.ts'
import { pyDict } from '../src/python.ts'
import { PLAYER, REFEREE, Registry } from '../src/registry.ts'
import type { Event, State } from '../src/state.ts'
import { bareEngine, carry, goblinFight, openOse, oseEngine, oseRegistry, one, settlement, refused } from './fixtures.ts'

function rest(engine: Engine, times = 1) {
  let events = engine.act({ type: 'procedure', name: 'ose.rest' })
  for (let i = 1; i < times; i++) events = engine.act({ type: 'procedure', name: 'ose.rest' })
  return events
}

const light = (engine: Engine) => engine.state().light as LightSource[]

/** The first character, typed in, so that its creation rolls no dice. */
const CREATE = {
  type: 'procedure', name: 'ose.create_character',
  inputs: { character_name: 'Brannoc', class: 'Fighter' },
  typed: { STR: 9, INT: 12, WIS: 7, DEX: 14, CON: 16, CHA: 10, level: 1, hp: 6, gp: 35 },
}

test('a lit torch burns one turn on the engine list', (t) => {
  const engine = oseEngine(t)
  rest(engine)

  assert.deepEqual(light(engine), [{ id: 'l1', source: 'torch', bearer: 'c1', remaining: { value: 3000, max: 3600 } }])
})

test('a source at zero leaves the list and the party is in darkness', (t) => {
  const engine = oseEngine(t)
  rest(engine, 5)

  const events = rest(engine)

  assert.deepEqual(events.map((e) => e.type), ['time_passed', 'light_out', 'ose.darkness'])
  assert.equal(events[1]!.text, "Brannoc's torch burns out.")
  assert.deepEqual(light(engine), [])
  assert.ok(readFileSync(engine.paths.stateNote, 'utf8').includes('Light: darkness'))
})

test('the state note shows each source', (t) => {
  const engine = oseEngine(t)
  rest(engine)

  assert.ok(readFileSync(engine.paths.stateNote, 'utf8').includes('Light: torch 5/6 (Brannoc)'))
})

const lights = (engine: Engine, source: string, who = 'c1') => engine.act({ type: 'light', op: 'light', who, source })
const lines = (events: Event[]) => events.flatMap((e) => e.text ?? [])
const items = (engine: Engine) => (engine.state().items ?? []).map((i) => [i.carrier, i.name, i.quantity])

test('a bearer lights one of the torches it carries, with no card, and the torch burns for its time', (t) => {
  const engine = oseEngine(t)
  carry(engine, 'c1', 'Torches', 3)

  const events = lights(engine, 'torch')

  assert.deepEqual(events.map((e) => e.type), ['light_requested', 'light_lit'])
  assert.deepEqual(lines(events), ['Brannoc lights a torch (2 left).'])
  assert.deepEqual(items(engine), [['c1', 'Torches', 2]])
  assert.deepEqual(light(engine)[1], { id: 'l2', source: 'torch', bearer: 'c1', remaining: { value: 3600, max: 3600 } })
  rest(engine)
  assert.deepEqual(light(engine)[1]!.remaining, { value: 3000, max: 3600 })
})

test('a new light source gets the next free number, and an id that is not l and a number counts as none', () => {
  const next = (...ids: string[]) => {
    const source = newSource([], 'torch', 'c1', 60)
    return newSource(ids.map((id) => ({ ...source, id })), 'torch', 'c1', 60).id
  }

  assert.deepEqual([next(), next('l1', 'l3'), next('torch'), next('torch', 'l2', 'x9', 'l', 'l1e3', 'l-5')], ['l1', 'l4', 'l1', 'l3'])
})

test('the last torch leaves the items when it is lit', (t) => {
  const engine = oseEngine(t)
  carry(engine, 'c1', 'Torch')

  assert.deepEqual(lines(lights(engine, 'torch')), ['Brannoc lights a torch (0 left).'])

  assert.deepEqual(items(engine), [])
})

test('a bearer with no torch uses one of the party gear, and not one that another member carries', (t) => {
  const engine = oseEngine(t, [], { party: [{ name: 'Brannoc' }, { name: 'Aldo' }] })
  carry(engine, 'c2', 'Torch')
  carry(engine, 'party', 'Torch', 2)

  assert.deepEqual(lines(lights(engine, 'torch')), ['Brannoc lights a torch from the party gear (1 left).'])
  lights(engine, 'torch')
  assert.deepEqual(items(engine), [['c2', 'Torch', 1]])

  const before = light(engine)
  assert.throws(() => lights(engine, 'torch'), new IllegalActionError('Brannoc carries no torch, and the party gear holds none'))
  assert.deepEqual(light(engine), before)
})

test('a lantern burns one flask of oil and stays with its bearer', (t) => {
  const engine = oseEngine(t)
  carry(engine, 'c1', 'Lantern')
  carry(engine, 'c1', 'Oil flask')

  assert.deepEqual(lines(lights(engine, 'lantern')), ['Brannoc lights a lantern with an oil flask (0 left).'])

  assert.deepEqual(items(engine), [['c1', 'Lantern', 1]])
  assert.deepEqual(light(engine)[1], { id: 'l2', source: 'lantern', bearer: 'c1', remaining: { value: 14400, max: 14400 } })
  assert.throws(() => lights(engine, 'lantern'), new IllegalActionError('Brannoc carries no oil flask, and the party gear holds none'))
})

test('oil with no lantern is refused and stays', (t) => {
  const engine = oseEngine(t)
  carry(engine, 'c1', 'Oil flask', 2)

  assert.throws(() => lights(engine, 'lantern'), new IllegalActionError('Brannoc carries no lantern, and the party gear holds none'))

  assert.deepEqual(items(engine), [['c1', 'Oil flask', 2]])
  assert.equal(light(engine).length, 1)
})

test('oil feeds a lantern under each name that people write for it', (t) => {
  const engine = oseEngine(t)
  carry(engine, 'party', 'Lantern')
  for (const name of ['oil', 'Flask of oil', 'flasks of oil', 'Oil flasks']) {
    carry(engine, 'c1', name)
    lights(engine, 'lantern')
  }

  assert.deepEqual(items(engine), [['party', 'Lantern', 1]])
})

/** Brannoc and Aldo, each with a torch to light, in the party's phase of a fight with a goblin. `burning` replaces the lit torch. */
function torchFight(t: TestContext, rolls: number[] = [], burning?: LightSource[]): Engine {
  const changes = { combat: goblinFight('level-1'), ...(burning && { light: burning }) }
  const engine = oseEngine(t, rolls, { party: [{ name: 'Brannoc' }, { name: 'Aldo' }], changes })
  for (const who of ['c1', 'c2']) carry(engine, who, 'Torch')
  return engine
}

const attacks = (engine: Engine, member: string) =>
  engine.act({ type: 'procedure', name: 'ose.attack', inputs: { member, monster: 'm1' } })

const goblinWaits = (engine: Engine) =>
  engine.act({ type: 'ose.monster_action', monster: 'm1', kind: 'other', action: 'Snarls', target: '', reason: 'It waits.' }, REFEREE)

test('in a fight a member lights a torch in place of an attack', (t) => {
  const engine = torchFight(t, [2])
  lights(engine, 'torch')

  assert.equal(light(engine).length, 2)
  assert.throws(() => attacks(engine, 'c1'), refused(IllegalActionError, /Brannoc has already acted/))
  attacks(engine, 'c2')
  assert.throws(() => lights(engine, 'torch', 'c2'), refused(IllegalActionError, /not the party's turn/))
})

test('in a fight a member who has attacked cannot light a torch', (t) => {
  const engine = torchFight(t, [2])
  attacks(engine, 'c1')

  assert.throws(() => lights(engine, 'torch'), refused(IllegalActionError, /Brannoc has already acted/))
  assert.deepEqual(items(engine), [['c1', 'Torch', 1], ['c2', 'Torch', 1]])
})

test('the last member to act ends the phase of the party when it lights a torch, and the monsters act', (t) => {
  const engine = torchFight(t, [2])
  attacks(engine, 'c1')

  const events = lights(engine, 'torch', 'c2')

  assert.deepEqual(events.map((e) => e.type), ['light_requested', 'light_lit', 'ose.phase_changed', 'monster_turn', 'wake'])
})

test('a member who lights a torch in a dark fight ends the darkness penalty for the attacks after it', (t) => {
  const engine = torchFight(t, [13, 5, 2, 13, 4], [])
  const [dark] = attacks(engine, 'c2')
  lights(engine, 'torch')
  goblinWaits(engine)

  const [lit] = attacks(engine, 'c2')

  assert.deepEqual([dark!.outcome, dark!.total], ['miss', 9])
  assert.deepEqual([lit!.outcome, lit!.total], ['hit', 13])
})

test('when the last lights burn out together in a fight, the log says once that the party fights in darkness', (t) => {
  const torch = (id: string, value: number) => ({ id, source: 'torch', bearer: 'c1', remaining: { value, max: 3600 } })
  const engine = torchFight(t, [5, 2, 5, 2, 5, 2], [torch('l1', 10), torch('l2', 20), torch('l3', 20)])
  const playRound = () => {
    engine.act({ type: 'ose.hold' })
    return lines(goblinWaits(engine)).filter((line) => /burns out|darkness/.test(line))
  }

  assert.deepEqual(playRound(), ["Brannoc's torch burns out."])
  assert.deepEqual(playRound(), [
    "Brannoc's torch burns out.", "Brannoc's torch burns out.", 'The party fights in darkness: -4 to hit (house rule).',
  ])
  assert.deepEqual(playRound(), [])
})

const LIGHT_EDIT = { type: 'edit', who: 'c1', change: 'light', value: 'torch', reason: 'A sconce.' }

test('the light edit of the Referee uses a torch, as the light line of the player does', (t) => {
  const engine = oseEngine(t)
  carry(engine, 'c1', 'Torches', 3)

  const events = engine.act({ ...LIGHT_EDIT, value: 'Torch' }, REFEREE)

  assert.deepEqual(lines(events), ['Brannoc lights a Torch. Reason: A sconce.', 'Brannoc lights a torch (2 left).'])
  assert.deepEqual(items(engine), [['c1', 'Torches', 2]])
  assert.equal(light(engine)[1]!.source, 'torch')
})

test('the light edit of the Referee takes the turn of the member in a fight', (t) => {
  const engine = torchFight(t)

  engine.act(LIGHT_EDIT, REFEREE)

  assert.throws(() => attacks(engine, 'c1'), /already/)
})

test('the light edit of the Referee is refused when nobody has a torch', (t) => {
  const engine = oseEngine(t)

  assert.throws(() => engine.act(LIGHT_EDIT, REFEREE), new IllegalActionError('Brannoc carries no torch, and the party gear holds none'))
  assert.equal(light(engine).length, 1)
})

test('a light edit of the player stays a correction', (t) => {
  const engine = oseEngine(t)

  engine.act(LIGHT_EDIT)

  assert.equal(light(engine).length, 2)
})

test('a correction of the light by the Referee uses no torch and no turn in a fight', (t) => {
  const engine = oseEngine(t, [2], { changes: { combat: goblinFight('level-1') } })

  const events = engine.act({ ...LIGHT_EDIT, correction: true }, REFEREE)

  assert.deepEqual(lines(events), ['Brannoc lights a torch. Reason: A sconce.', "Brannoc's torch burns for 6 turns."])
  assert.equal(light(engine).length, 2)
  attacks(engine, 'c1')
})

test('the ruleset refuses a source it has no burn time for', (t) => {
  const engine = oseEngine(t)
  assert.throws(() => engine.act({ type: 'light', op: 'light', who: 'c1', source: 'glowworm' }), refused(IllegalActionError, /burn time/))
  assert.equal(light(engine).length, 1)
})

test('only a party member lights a source', (t) => {
  const engine = oseEngine(t)
  assert.throws(() => engine.act({ type: 'light', op: 'light', who: 'Nobody', source: 'torch' }), refused(IllegalActionError, /party member/))
})

function reopenWith(engine: Engine, state: State): Engine {
  writeJson(engine.paths.state, state)
  return openOse(engine.paths.root)
}

test('the player changes the bearer with a free edit', (t) => {
  const first = oseEngine(t)
  const state = first.state()
  state.party.members.push({ id: 'c2', name: 'Aldo' })
  const engine = reopenWith(first, state)

  const [event, ...rest_] = engine.act({ type: 'light', op: 'set', id: 'l1', cell: 'bearer', value: 'c2' })

  assert.deepEqual(rest_, [])
  assert.equal(event!.type, 'field_edited')
  assert.equal(event!.text, 'Light torch 6/6 (Brannoc) bearer Brannoc → Aldo')
  assert.equal(light(engine)[0]!.bearer, 'c2')
})

test('the bearer is a party member', (t) => {
  const engine = oseEngine(t)
  assert.throws(() => engine.act({ type: 'light', op: 'set', id: 'l1', cell: 'bearer', value: 'Ghost' }), refused(IllegalActionError, /party member/))
})

test('a correction of the remaining time shows a player edit card', (t) => {
  const engine = oseEngine(t)
  const [card, ...others] = engine.act({ type: 'light', op: 'set', id: 'l1', cell: 'remaining', part: 'value', value: 2 })

  assert.deepEqual(others, [])
  assert.deepEqual([card!.type, card!.outcome_label], ['mechanics', 'Player edit'])
  assert.equal(card!.text, 'Player edit. Light: torch 6/6 (Brannoc) → torch 2/6 (Brannoc)')
  assert.deepEqual(light(engine)[0]!.remaining, { value: 1200, max: 3600 })
})

test('a correction to zero puts the source out', (t) => {
  const engine = oseEngine(t)
  const events = engine.act({ type: 'light', op: 'set', id: 'l1', cell: 'remaining', part: 'value', value: 0 })

  assert.deepEqual(events.map((e) => e.type), ['mechanics', 'light_out'])
  assert.deepEqual(light(engine), [])
})

test('a correction past the maximum is refused', (t) => {
  const engine = oseEngine(t)
  assert.throws(() => engine.act({ type: 'light', op: 'set', id: 'l1', cell: 'remaining', part: 'value', value: 9 }), refused(IllegalActionError, /from 0 to 6/))
})

test('the player removes a source with a free edit', (t) => {
  const engine = oseEngine(t)
  const [event, ...others] = engine.act({ type: 'light', op: 'remove', id: 'l1' })

  assert.deepEqual(others, [])
  assert.equal(event!.type, 'field_edited')
  assert.equal(event!.text, 'Light − torch 6/6 (Brannoc)')
  assert.deepEqual(light(engine), [])
})

test('only the player sends a light command', (t) => {
  const engine = oseEngine(t)
  assert.throws(() => engine.act({ type: 'light', op: 'remove', id: 'l1' }, 'referee'), ActorError)
})

test('a renamed bearer keeps the source, and the status line shows the new name', (t) => {
  const engine = oseEngine(t)
  engine.act({ type: 'set_field', who: 'c1', field: 'name', value: 'Bran' })

  assert.equal(light(engine)[0]!.bearer, 'c1')
  assert.ok(readFileSync(engine.paths.stateNote, 'utf8').includes('Light: torch 6/6 (Bran)'))
})

test('a rename waits until no proposal waits for the player', (t) => {
  const engine = oseEngine(t)
  engine.act({
    type: 'propose', procedure: 'ose.saving_throw', reason: 'The gas spreads.',
    inputs: { member: 'c1', save: 'death', target: 12 },
  }, 'referee')

  assert.throws(() => engine.act({ type: 'set_field', who: 'c1', field: 'name', value: 'Bran' }), refused(IllegalActionError, /proposal or judgment call/))
  assert.equal(engine.state().party.members[0]!.name, 'Brannoc')
})

test('a rename waits until no judgment call waits for the player', (t) => {
  const engine = oseEngine(t)
  engine.act({ type: 'judgment', category: 'ose.rules', question: 'Does the rope hold?', suggestion: 'yes', reason: 'Old rope.' }, 'referee')

  assert.throws(() => engine.act({ type: 'set_field', who: 'c1', field: 'name', value: 'Bran' }), refused(IllegalActionError, /proposal or judgment call/))
})

test('a rename emits one member renamed event after the edit', (t) => {
  const engine = oseEngine(t)
  const events = engine.act({ type: 'set_field', who: 'c1', field: 'name', value: 'Bran' })

  assert.deepEqual(events.map((e) => [e.type, e.old ?? null, e.new ?? null]), [
    ['field_edited', 'Brannoc', 'Bran'], ['member_renamed', 'Brannoc', 'Bran'],
  ])
})

test('the light continues when the party changes maps', (t) => {
  const engine = oseEngine(t)
  engine.act({
    type: 'make_map', source: 'referee', map: 'cellar', name: 'Cellar', reason: 'Below.',
    grid: { type: 'square', size: 10, distance: 10, units: 'ft' }, size: [40, 40], ground: 'rock',
    areas: [{ id: 'steps', name: 'Steps', shape: [{ rect: [0, 0, 20, 20] }] }, { id: 'vault', name: 'Vault', shape: [{ rect: [20, 0, 20, 20] }] }],
    connections: [{ id: 'c1', a: 'steps', b: 'vault', label: 'arch' }],
  }, 'referee')
  engine.act({ type: 'place_party', map: 'cellar', area: 'steps', reason: 'Down.' }, 'referee')

  rest(engine)

  assert.equal(engine.state().active_map, 'cellar')
  assert.deepEqual(light(engine)[0]!.remaining, { value: 3000, max: 3600 })
})

test('the ose status line gives the clock and the light source names', (t) => {
  const engine = oseEngine(t)
  rest(engine, 2)

  const { clock, light_sources, light_unit } = engine.statusLine()
  assert.deepEqual({ clock, light_sources, light_unit }, {
    clock: 'Day 1, turn 3', light_sources: ['torch', 'lantern'], light_unit: { label: 'dungeon turn', plural: 'dungeon turns', seconds: 600 },
  })
})

test('a ruleset with no clock, light sources or time units gives none and empty lists', (t) => {
  const engine = bareEngine(t, { party: [{ name: 'Wren' }] }, (registry, plugin) => {
    registry.addMemberFields(plugin, pyDict([['name', { type: 'string', label: 'Name', edit: 'free' }]]))
  })

  assert.deepEqual(engine.statusLine(), { clock: null, light_sources: [], light_unit: null, time: 0, time_units: [] })
})

test('only the ruleset sets the clock and the light sources', () => {
  const extra = { name: 'gen', kind: 'module' as const, register: () => {} }
  assert.throws(() => new Registry().setClock(extra, () => 'turn 1'), refused(PluginError, /only the ruleset/))
  assert.throws(() => new Registry().setLightSources(extra, ['torch'], 'turn'), refused(PluginError, /only the ruleset/))
})

test('a bad light edit of the player is refused with its reason, and the text of a whole number is read as the number', (t: TestContext) => {
  const engine = oseEngine(t)
  const refusals: [Record<string, unknown>, string][] = [
    [{ op: 'light', who: 'c1', source: '  ' }, 'name the light source to light, for example a torch'],
    [{ op: 'light', source: 'torch' }, "no party member has the id 'None'; name a member by id: c1 (Brannoc)"],
    [{ op: 'set', id: 'l9' }, "no light source 'l9'"],
    [{ op: 'set', id: 'l1', cell: 'bearer', value: 'Brannoc' }, "'Brannoc' is a name, not an id; name a member by id: c1 (Brannoc)"],
    [{ op: 'set', id: ['l1'] }, "no light source ['l1']"],
    [{ op: 'burn', id: 'l1' }, "a light edit lights, removes, or changes a source, not 'burn'"],
    [{ op: 'set', id: 'l1', cell: 'colour' }, "a light source has a bearer and a remaining time, not 'colour'"],
    [{ op: 'set', id: 'l1', cell: 'remaining', part: 'min', value: 2 }, "a correction of the remaining time sets its value or its max, not 'min'"],
    [{ op: 'set', id: 'l1', cell: 'remaining', part: 'value', value: true }, 'the remaining time is a whole number of dungeon turns, got True'],
    [{ op: 'set', id: 'l1', cell: 'remaining', part: 'value', value: '2.5' }, "the remaining time is a whole number of dungeon turns, got '2.5'"],
    [{ op: 'set', id: 'l1', cell: 'remaining', part: 'value', value: 1e21 }, 'the remaining time is a whole number of dungeon turns, got 1e+21'],
    [{ op: 'set', id: 'l1', cell: 'remaining', part: 'value', value: null }, 'the remaining time is a whole number of dungeon turns, got None'],
    [{ op: 'set', id: 'l1', cell: 'remaining', part: 'max', value: -1 }, 'the remaining time must be from 0 to 6, got -1'],
  ]
  for (const [command, message] of refusals) {
    assert.throws(() => engine.act({ type: 'light', ...command }), new IllegalActionError(message), JSON.stringify(command))
  }
  const card = one(engine.act({ type: 'light', op: 'set', id: 'l1', cell: 'remaining', part: 'max', value: ' ٣ ' }))
  assert.equal(card.text, 'Player edit. Light: torch 6/6 (Brannoc) → torch 3/3 (Brannoc)')
})

/** The ruleset `bare` with the units round, turn and hour, whose torch burns for one hour, and a command that passes time. */
function lampEngine(t: TestContext): Engine {
  return bareEngine(t, { party: [{ name: 'Wren' }] }, (registry, plugin) => {
    registry.addMemberFields(plugin, pyDict([['name', { type: 'string', label: 'Name', edit: 'free' }]]))
    registry.setTimeUnits(plugin, pyDict([
      ['round', { label: 'round', seconds: 10 }], ['turn', { label: 'turn', seconds: 600 }], ['hour', { label: 'hour', seconds: 3600 }],
    ]))
    registry.setLightSources(plugin, ['torch'], 'turn')
    registry.addResponder('light_requested', (_state, event) => [
      { type: 'light_lit', source: event.source, bearer: event.who, amount: 1, unit: 'hour', text: 'The torch burns for an hour.' },
    ])
    registry.addCommand('bare.wait', (state, command, ctx) => [ctx.passTime(state, command.seconds as number)], [PLAYER])
  })
}

test('a torch lit for one hour goes out after six dungeon turns pass', (t) => {
  const engine = lampEngine(t)
  engine.act({ type: 'light', op: 'light', who: 'c1', source: 'torch' })

  for (let turn = 1; turn < 6; turn++) assert.deepEqual(engine.act({ type: 'bare.wait', seconds: 600 }).map((e) => e.type), ['time_passed'])
  const events = engine.act({ type: 'bare.wait', seconds: 600 })

  assert.deepEqual(events.map((e) => e.type), ['time_passed', 'light_out'])
  assert.deepEqual(light(engine), [])
})

test('setting the time back or forward neither burns nor restores light', (t) => {
  const engine = lampEngine(t)
  engine.act({ type: 'light', op: 'light', who: 'c1', source: 'torch' })
  engine.act({ type: 'bare.wait', seconds: 1200 })

  assert.deepEqual(engine.act({ type: 'set_time', amount: 0, unit: 'hour' }).map((e) => e.type), ['time_set'])
  assert.deepEqual(engine.act({ type: 'set_time', amount: 24, unit: 'hour' }).map((e) => e.type), ['time_set'])

  assert.deepEqual(light(engine)[0]!.remaining, { value: 2400, max: 3600 })
})

test('the state note shows the time left in the light unit, rounded up', (t) => {
  const engine = lampEngine(t)
  engine.act({ type: 'light', op: 'light', who: 'c1', source: 'torch' })

  engine.act({ type: 'bare.wait', seconds: 10 })

  assert.ok(readFileSync(engine.paths.stateNote, 'utf8').includes('Light: torch 6/6 (Wren)'))
  engine.act({ type: 'bare.wait', seconds: 590 })
  assert.ok(readFileSync(engine.paths.stateNote, 'utf8').includes('Light: torch 5/6 (Wren)'))
})

test('a correction in the light unit sets the time left in seconds', (t) => {
  const engine = lampEngine(t)
  engine.act({ type: 'light', op: 'light', who: 'c1', source: 'torch' })

  const card = one(engine.act({ type: 'light', op: 'set', id: 'l1', cell: 'remaining', part: 'value', value: 4 }))

  assert.equal(card.text, 'Player edit. Light: torch 6/6 (Wren) → torch 4/6 (Wren)')
  assert.deepEqual(light(engine)[0]!.remaining, { value: 2400, max: 3600 })
})

test('a burn time in a unit the ruleset does not declare is refused', (t) => {
  const engine = bareEngine(t, { party: [{ name: 'Wren' }] }, (registry, plugin) => {
    registry.setTimeUnits(plugin, pyDict([['turn', { label: 'turn', seconds: 600 }]]))
    registry.setLightSources(plugin, ['torch'], 'turn')
    registry.addResponder('light_requested', (_state, event) => [
      { type: 'light_lit', source: event.source, bearer: event.who, amount: 1, unit: 'hour', text: 'The torch burns.' },
    ])
  })

  assert.throws(() => engine.act({ type: 'light', op: 'light', who: 'c1', source: 'torch' }), refused(IllegalActionError, /no time unit 'hour'/))
})

test('a campaign whose ruleset does not answer refuses to light a source', (t) => {
  const engine = bareEngine(t)
  carry(engine, 'c1', 'Torch')

  assert.throws(() => lights(engine, 'torch'), refused(IllegalActionError, /no plugin in this campaign/))
  assert.deepEqual(items(engine), [['c1', 'Torch', 1]])
})

test('a light unit that is not a time unit of the ruleset stops the campaign from opening', (t) => {
  assert.throws(() => bareEngine(t, {}, (registry, plugin) => {
    registry.setTimeUnits(plugin, pyDict([['turn', { label: 'turn', seconds: 600 }]]))
    registry.setLightSources(plugin, ['torch'], 'hour')
  }), refused(PluginError, /'hour', which is not a time unit/))
})

test('a new OSE campaign has no light and one torch in the party gear, which the first character lights', (t) => {
  const engine = oseEngine(t, [], { party: [] })
  assert.deepEqual(light(engine), [])
  assert.deepEqual(engine.state().items, [
    { id: 'i1', name: 'Torch', quantity: 1, carrier: 'party', kind: 'item', data: {} },
  ])

  engine.act(CREATE)
  assert.deepEqual(items(engine), [['party', 'Torch', 1]])

  assert.deepEqual(lines(lights(engine, 'torch')), ['Brannoc lights a torch from the party gear (0 left).'])
  assert.deepEqual(items(engine), [])
  assert.deepEqual(light(engine), [{ id: 'l1', source: 'torch', bearer: 'c1', remaining: { value: 3600, max: 3600 } }])
})

test('a saved campaign that is opened again gets no second torch, before or after its torch is lit', (t) => {
  const first = oseEngine(t, [], { party: [] })
  first.act(CREATE)
  const again = openOse(first.paths.root)
  assert.deepEqual(items(again), [['party', 'Torch', 1]])

  lights(again, 'torch')
  const last = openOse(first.paths.root)

  assert.deepEqual(items(last), [])
  assert.equal(light(last).length, 1)
})

test('a new campaign in a settlement warns of no darkness', (t) => {
  const engine = oseEngine(t, [], { party: [], mapData: settlement() })

  const events = engine.act({ type: 'pass_time', amount: 1, unit: 'turn' }, REFEREE)

  assert.ok(!events.some((e) => e.type === 'ose.darkness'))
  assert.ok(readFileSync(engine.paths.stateNote, 'utf8').includes('Light: none'))
})

test('a campaign with no ruleset starts with no light, no items and no fight', (t) => {
  const state = bareEngine(t).state()

  assert.deepEqual([state.light, state.items, state.combat], [[], [], null])
  assert.deepEqual(Object.keys(oseRegistry().stateDefaults), ['ose'])
})
