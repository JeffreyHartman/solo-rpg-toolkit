/** Tests for the OSE encounter module through the engine: the rolls of an encounter, its card, its record and its end. */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { encounterOf, oseData } from '../../../plugins/ose/server/data.ts'
import { OsePlugin } from '../../../plugins/ose/server/index.ts'
import type { Combat } from '../src/combat.ts'
import type { Engine } from '../src/engine.ts'
import { PluginError } from '../src/errors.ts'
import { activeMap } from '../src/mapstate.ts'
import { playerEvents } from '../src/playerview.ts'
import type { Event, Token } from '../src/state.ts'
import { enter, HOSTILE, makeEngine } from './flextale-fakes.ts'
import { copyOseTables, NO_RULES, tempFolder, wakes, writeTable } from './fixtures.ts'

// The wandering check hits, and the table gives Goblins.
const WANDERING_GOBLINS = [1, 3]
// Distance 2d6, surprise of the party, surprise of the monsters, reaction 2d6.
const NEUTRAL = [1, 3, 2, 5, 3, 4]
const PARTY_FIRST = [5, 2]
// The first entry to a hall that FlexTale stocks: a combat outcome, and the combat table gives two goblins.
const TWO_GOBLINS = [16, 1]

/** The party enters the hall of a map that OSE stocks, with a wandering check on every dungeon turn. */
function wander(t: TestContext, rolls: number[], ruleset?: OsePlugin): { engine: Engine; events: Event[] } {
  const facts = { 'ose.wandering_table': 'ose/wandering-generic', 'ose.wandering_interval': 1 }
  const { engine } = makeEngine(t, [...WANDERING_GOBLINS, ...rolls], { stocker: 'ose', facts, ruleset })
  return { engine, events: enter(engine) }
}

const records = (engine: Engine) => oseData(engine.state()).encounters
const encounterCards = (events: Event[]) => events.filter((e) => e.procedure === 'ose.encounter')
const wakeReasons = (events: Event[]) => wakes(events).map((e) => e.reason)
const fighters = (engine: Engine) => (engine.state().combat as Combat).rows.map((row) => row.token)
const monsterTokens = (engine: Engine) => activeMap(engine.state()).tokens.filter((token) => token.kind === 'monster')
const attackActions = (engine: Engine) => engine.availableActions().filter((action) => action.label.startsWith('Attack the'))
const endings = (events: Event[]) => events.filter((e) => e.type === 'encounter_ended')
const fell = (engine: Engine, who: string) => engine.act({ type: 'edit', who, change: 'hp', value: '-9', reason: 'A falling stone.' }, 'referee')
const moveToken = (engine: Engine, id: string, area: string) => engine.act({ type: 'token', change: 'move', id, area, reason: 'They walk on.' }, 'referee')
const removeToken = (engine: Engine, id: string) => engine.act({ type: 'token', change: 'remove', id, reason: 'They slip away.' }, 'referee')
const placedToken = (events: Event[]) => events.find((e) => e.type === 'token')!.token as Token

test('a wandering encounter shows one card with its rolls and keeps its record', (t) => {
  const { engine, events } = wander(t, NEUTRAL)

  const [card, ...others] = encounterCards(events)
  assert.deepEqual(others, [])
  assert.equal(card!.text, 'Goblin, 40 feet away. Neutral. The party is surprised.')
  assert.deepEqual([card!.outcome_label, card!.dice, card!.rolls, card!.total], ['Neutral', '2d6', [3, 4], 7])
  assert.equal(card!.detail, 'distance 2d6: 4, times 10 feet; surprised on a d6 of 1 or 2: party 2, monsters 5')
  assert.equal((card!.cite as { rule: string }).rule, 'ose.encounters')
  assert.deepEqual(records(engine), {
    [placedToken(events).id]: {
      map: engine.state().active_map, area: 'area-2', cause: 'wandering', monsters: 'Goblins', distance_feet: 40, surprise: { party: true, monsters: false },
      reaction: 'neutral', time: 600,
    },
  })
})

test('the encounter event of a wandering check holds only which monsters come', (t) => {
  const { events } = wander(t, NEUTRAL)

  assert.deepEqual(events.find((e) => e.type === 'encounter'), {
    type: 'encounter', cause: 'wandering', monsters: 'Goblins',
  })
})

test('one line beside the cards names the monsters of a wandering encounter', (t) => {
  const { events } = wander(t, NEUTRAL)

  const lines = playerEvents(events).filter((e) => e.type !== 'mechanics' && e.text).map((e) => e.text)
  assert.deepEqual(lines.filter((line) => /goblin/i.test(line!)), ['goblin appears in Area 2.'])
})

test('an encounter in a room that FlexTale stocks gets the same card and keeps the outcome index', (t) => {
  const { engine } = makeEngine(t, [...TWO_GOBLINS, ...HOSTILE, 4, 3, ...PARTY_FIRST])

  const events = enter(engine)

  assert.deepEqual(encounterCards(events).map((c) => c.text), ['2 goblins, 40 feet away. Hostile. No one is surprised.'])
  assert.deepEqual(encounterOf(engine.state(), placedToken(events).id), {
    map: engine.state().active_map, area: 'area-2', cause: 'area', monsters: 'Two fake goblins', outcome: 0, distance_feet: 40, surprise: { party: false, monsters: false },
    reaction: 'hostile', time: 600,
  })
})

const SURPRISES: [party: number, monsters: number, text: string][] = [
  [3, 2, 'The monsters are surprised.'], [1, 2, 'Both sides are surprised.'],
]
for (const [party, monsters, text] of SURPRISES) {
  test(`a surprise roll of ${party} and ${monsters} reads: ${text}`, (t) => {
    const { events } = wander(t, [2, 2, party, monsters, 6, 6])

    assert.equal(encounterCards(events)[0]!.text, `Goblin, 40 feet away. Friendly. ${text}`)
  })
}

for (const [name, dice] of [['ose/surprise', 'd6'], ['ose/reaction', '2d6']] as const) {
  test(`a row that the encounter cannot read is refused with its table and text [${name}]`, (t) => {
    const data = tempFolder(t)
    copyOseTables(data)
    writeTable(data, name, { name, dice, ranges: [{ min: 1, max: 12, result: 'Startled' }] })

    assert.throws(() => wander(t, NEUTRAL, new OsePlugin(data, NO_RULES, null)), (error: unknown) =>
      error instanceof PluginError && error.message.includes(name) && error.message.includes("'Startled'"))
  })
}

test('a hostile group starts a fight in the same command, after its card', (t) => {
  const { engine, events } = wander(t, [...HOSTILE, 4, ...PARTY_FIRST])

  const kinds = events.map((e) => e.type)
  assert.ok(events.indexOf(encounterCards(events)[0]!) < kinds.indexOf('combat_started'), kinds.join(', '))
  assert.deepEqual(fighters(engine), [placedToken(events).id])
})

const STANDS_BY: [name: string, reaction: number[]][] = [
  ['Unfriendly', [1, 2]], ['Neutral', [3, 4]], ['Indifferent', [5, 5]], ['Friendly', [6, 6]],
]
for (const [name, reaction] of STANDS_BY) {
  test(`a group with the reaction ${name} stands in the area, starts no fight and wakes the Referee`, (t) => {
    const { engine, events } = wander(t, [1, 3, 2, 5, ...reaction])

    assert.equal(engine.state().combat, null)
    assert.deepEqual(monsterTokens(engine).map((token) => [token.label, token.area]), [['goblin', 'area-2']])
    assert.ok(wakeReasons(events).includes(`the party meets goblin, 40 feet away. ${name}. The party is surprised`), wakeReasons(events).join('\n'))
  })
}

for (const [actor, reason] of [['player', {}], ['referee', { attacker: 'monsters', reason: 'The goblin draws a knife.' }]] as const) {
  test(`the ${actor} starts the fight against a group that stands by`, (t) => {
    const { engine, events } = wander(t, [1, 3, 5, 5, 3, 4, 4, ...PARTY_FIRST])
    const attack = attackActions(engine)[0]!

    engine.act({ ...attack.command, ...reason }, actor)

    assert.equal(attack.label, 'Attack the goblin')
    assert.deepEqual(fighters(engine), [placedToken(events).id])
    assert.deepEqual(attackActions(engine), [])
  })
}

test('no attack is offered on a group in another area', (t) => {
  const { engine, events } = wander(t, NEUTRAL)

  moveToken(engine, placedToken(events).id, 'start')

  assert.deepEqual(attackActions(engine), [])
})

test('an encounter is won, and its record goes, when its last monster is out of the fight', (t) => {
  const { engine } = makeEngine(t, [...TWO_GOBLINS, ...HOSTILE, 4, 3, ...PARTY_FIRST])
  const token = placedToken(enter(engine)).id

  assert.deepEqual(endings(fell(engine, 'm1')), [])
  assert.ok(encounterOf(engine.state(), token))

  assert.deepEqual(endings(fell(engine, 'm2')), [{
    type: 'encounter_ended', map: engine.state().active_map, area: 'area-2', token, cause: 'area', outcome: 0, result: 'won',
    text: 'The encounter is over: the monsters are beaten.',
  }])
  assert.deepEqual(records(engine), {})
})

test('an encounter ends parted, and its record goes, when the Referee removes its token', (t) => {
  const { engine, events } = wander(t, NEUTRAL)
  const token = placedToken(events).id

  assert.deepEqual(endings(removeToken(engine, token)), [{
    type: 'encounter_ended', map: engine.state().active_map, area: 'area-2', token, cause: 'wandering', result: 'parted',
    text: 'The encounter is over: the monsters are gone.',
  }])
  assert.deepEqual(records(engine), {})
})

test('an encounter that ends out of sight is hidden and names the area where it began', (t) => {
  const { engine, events } = wander(t, NEUTRAL)
  const token = placedToken(events).id
  moveToken(engine, token, 'chamber')

  assert.deepEqual(endings(removeToken(engine, token)).map((e) => [e.area, e.hidden]), [['area-2', true]])
})

test('a token that no encounter placed ends none, beaten or removed', (t) => {
  const { engine } = makeEngine(t, [4, ...PARTY_FIRST])
  const place = () => placedToken(engine.act(
    { type: 'token', change: 'place', kind: 'monster', ref: 'goblin', label: 'goblin', area: 'start', reason: 'A guard.' }, 'referee',
  )).id
  engine.act({ type: 'ose.start_fight', tokens: [place()] })

  assert.deepEqual(endings([...fell(engine, 'm1'), ...removeToken(engine, place())]), [])
})

test('the Referee is woken when the party walks away from a group that stands by', (t) => {
  const { engine } = wander(t, [...NEUTRAL, 6])

  const left = engine.act({ type: 'move', to: 'start' })

  assert.deepEqual(wakeReasons(left), ['the party leaves goblin behind in Area 2, and the Referee decides whether the monsters follow'])
})

test('the Referee is woken when the party takes a link away from a group that stands by', (t) => {
  const stairs = { id: 'down', area: 'area-2', label: 'stairs down', target: { map: 'below', area: 'landing' } }
  const below = { name: 'Below', fog: 'known', areas: { landing: { name: 'Landing', fog: 'explored' } } }
  const { engine } = makeEngine(t, [...TWO_GOBLINS, ...NEUTRAL], { links: [stairs], extraMaps: { below } as never })
  enter(engine)

  const left = engine.act({ type: 'move', link: 'down' })

  assert.deepEqual(wakeReasons(left), ['the party leaves 2 goblins behind in Area 2, and the Referee decides whether the monsters follow'])
})

test('a group that follows the party through a link keeps its encounter and fights on the other map', (t) => {
  const stairs = { id: 'down', area: 'area-2', label: 'stairs down', target: { map: 'below', area: 'landing' } }
  const below = { name: 'Below', fog: 'known', areas: { landing: { name: 'Landing', fog: 'explored' } } }
  const { engine } = makeEngine(t, [...TWO_GOBLINS, ...NEUTRAL, 4, 3, ...PARTY_FIRST], { links: [stairs], extraMaps: { below } as never })
  const token = placedToken(enter(engine)).id
  const from = engine.state().active_map
  engine.act({ type: 'move', link: 'down' })

  const followed = engine.act({ type: 'token', change: 'move', id: token, map: 'below', area: 'landing', reason: 'They follow.' }, 'referee')

  assert.deepEqual(endings(followed), [])
  engine.act({ type: 'ose.start_fight', tokens: [token], attacker: 'monsters', reason: 'They attack.' }, 'referee')
  assert.deepEqual(fighters(engine), [token, token])
  fell(engine, 'm1')
  assert.deepEqual(endings(fell(engine, 'm2')).map((e) => [e.map, e.area, e.outcome, e.result]), [[from, 'area-2', 0, 'won']])
})

test('the party walks away from a group that is gone with no wake', (t) => {
  const { engine, events } = wander(t, [...NEUTRAL, 6])
  removeToken(engine, placedToken(events).id)

  assert.deepEqual(wakeReasons(engine.act({ type: 'move', to: 'start' })), [])
})
