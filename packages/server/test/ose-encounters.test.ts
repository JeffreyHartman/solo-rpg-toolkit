/** Tests for the OSE encounter module through the engine: the rolls of an encounter, its card and its record. */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { oseData } from '../../../plugins/ose/server/data.ts'
import { encounterOf } from '../../../plugins/ose/server/encounters.ts'
import type { Engine } from '../src/engine.ts'
import type { Event, Token } from '../src/state.ts'
import { enter, HOSTILE, makeEngine } from './flextale-fakes.ts'

// The wandering check hits, and the table gives Goblins.
const WANDERING_GOBLINS = [1, 3]
// Distance 2d6, surprise of the party, surprise of the monsters, reaction 2d6.
const NEUTRAL = [1, 3, 2, 5, 3, 4]
const PARTY_FIRST = [5, 2]
// The first entry to a hall that FlexTale stocks: a combat outcome, and the combat table gives two goblins.
const TWO_GOBLINS = [16, 1]

/** The party enters the hall of a map that OSE stocks, with a wandering check on every dungeon turn. */
function wander(t: TestContext, rolls: number[]): { engine: Engine; events: Event[] } {
  const facts = { 'ose.wandering_table': 'ose/wandering-generic', 'ose.wandering_interval': 1 }
  const { engine } = makeEngine(t, [...WANDERING_GOBLINS, ...rolls], { stocker: 'ose', facts })
  return { engine, events: enter(engine) }
}

const records = (engine: Engine) => oseData(engine.state()).encounters
const encounterCards = (events: Event[]) => events.filter((e) => e.procedure === 'ose.encounter')
const placedToken = (events: Event[]) => events.find((e) => e.type === 'token')!.token as Token

test('a wandering encounter shows one card with its rolls and keeps its record', (t) => {
  const { engine, events } = wander(t, [...NEUTRAL, 4, ...PARTY_FIRST])

  const [card, ...others] = encounterCards(events)
  assert.deepEqual(others, [])
  assert.equal(card!.text, 'Goblin, 40 feet away. Neutral. The party is surprised.')
  assert.deepEqual([card!.outcome_label, card!.dice, card!.rolls, card!.total], ['Neutral', '2d6', [3, 4], 7])
  assert.equal(card!.detail, 'distance 2d6: 4, times 10 feet; surprised on a d6 of 1 or 2: party 2, monsters 5')
  assert.equal((card!.cite as { rule: string }).rule, 'ose.encounters')
  assert.deepEqual(records(engine), {
    [placedToken(events).id]: {
      cause: 'wandering', monsters: 'Goblins', distance_feet: 40, surprise: { party: true, monsters: false },
      reaction: 'neutral', time: 600,
    },
  })
})

test('the encounter event of a wandering check holds only which monsters come', (t) => {
  const { events } = wander(t, [...NEUTRAL, 4, ...PARTY_FIRST])

  assert.deepEqual(events.find((e) => e.type === 'encounter'), {
    type: 'encounter', cause: 'wandering', monsters: 'Goblins', text: 'A wandering encounter: Goblins.',
  })
})

test('an encounter in a room that FlexTale stocks gets the same card and keeps the outcome index', (t) => {
  const { engine } = makeEngine(t, [...TWO_GOBLINS, ...HOSTILE, 4, 3, ...PARTY_FIRST])

  const events = enter(engine)

  assert.deepEqual(encounterCards(events).map((c) => c.text), ['2 goblins, 40 feet away. Hostile. No one is surprised.'])
  assert.deepEqual(encounterOf(engine.state(), placedToken(events).id), {
    cause: 'area', monsters: 'Two fake goblins', outcome: 0, distance_feet: 40, surprise: { party: false, monsters: false },
    reaction: 'hostile', time: 0,
  })
})

const SURPRISES: [party: number, monsters: number, text: string][] = [
  [3, 2, 'The monsters are surprised.'], [1, 2, 'Both sides are surprised.'],
]
for (const [party, monsters, text] of SURPRISES) {
  test(`a surprise roll of ${party} and ${monsters} reads: ${text}`, (t) => {
    const { events } = wander(t, [2, 2, party, monsters, 6, 6, 4, ...PARTY_FIRST])

    assert.equal(encounterCards(events)[0]!.text, `Goblin, 40 feet away. Friendly. ${text}`)
  })
}

test('a fight starts after the card of an encounter', (t) => {
  const { events } = wander(t, [...NEUTRAL, 4, ...PARTY_FIRST])

  const kinds = events.map((e) => e.type)
  assert.ok(events.indexOf(encounterCards(events)[0]!) < kinds.indexOf('combat_started'), kinds.join(', '))
})

test('the record of an encounter goes when its last monster is out of the fight', (t) => {
  const { engine } = makeEngine(t, [...TWO_GOBLINS, ...HOSTILE, 4, 3, ...PARTY_FIRST])
  const token = placedToken(enter(engine)).id
  const fell = (who: string) => engine.act({ type: 'edit', who, change: 'hp', value: '-9', reason: 'A falling stone.' }, 'referee')

  fell('m1')
  assert.ok(encounterOf(engine.state(), token))
  fell('m2')

  assert.deepEqual(records(engine), {})
})

test('the record of an encounter goes when the Referee removes its token', (t) => {
  const { engine, events } = wander(t, [...NEUTRAL, 4, ...PARTY_FIRST])

  engine.act({ type: 'token', change: 'remove', id: placedToken(events).id, reason: 'The goblin slips away.' }, 'referee')

  assert.deepEqual(records(engine), {})
})
