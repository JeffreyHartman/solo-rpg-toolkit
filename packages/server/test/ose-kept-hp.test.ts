/** Tests for the hit points that OSE keeps between two fights against one monster group, through the engine. */
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { oseData } from '../../../plugins/ose/server/data.ts'
import { tokenLabel, type Combat } from '../src/combat.ts'
import type { Engine } from '../src/engine.ts'
import { ActorError, IllegalActionError } from '../src/errors.ts'
import type { MapData } from '../src/mapstate.ts'
import { playerEvents } from '../src/playerview.ts'
import { PLAYER } from '../src/registry.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { State, Token } from '../src/state.ts'
import { makeCampaign, NO_WANDERING_PLUGINS, one, reopen, tempFolder, testPlugin } from './fixtures.ts'

const area = (name: string, x: number) => ({ name, shape: [{ rect: [x, 0, 30, 30] }] })
const KEEP = {
  name: 'Keep',
  areas: { gate: area('Gate', 0), hall: area('Hall', 60) },
  connections: [{ id: 'arch', a: 'gate', b: 'hall', label: 'arch' }],
  links: [{ id: 'stairs', area: 'hall', label: 'stairs', target: { map: 'cellar', area: 'vault' } }],
} as unknown as MapData
const CELLAR = { name: 'Cellar', areas: { vault: area('Vault', 0) }, connections: [] } as unknown as MapData

/** `crier.label` gives the token of its command a new label. */
const CRIER = testPlugin('crier', 'module', (registry) => {
  registry.addCommand('crier.label', (_state, { token, label }) => [tokenLabel(token as string, label as string, 'The group changes.')], [PLAYER])
})

const PARTY_FIRST = [5, 2]
const THREE_GOBLINS = [6, 5, 4, ...PARTY_FIRST]
/** The one attack of each of `count` goblins on a party that runs: its target, then a miss. */
const misses = (count: number) => Array<number[]>(count).fill([1, 2]).flat()

function open(t: TestContext, rolls: number[], changes: Partial<State> = {}): Engine {
  const campaign = makeCampaign(join(tempFolder(t), 'campaign'), {
    plugins: ['ose', 'crier'], mapData: KEEP, extraMaps: { cellar: CELLAR }, changes,
    party: [{ name: 'Hob', class: 'Fighter', level: 1, xp: 0, hp: { value: 6, max: 6 } }],
  })
  return reopen(campaign, new ScriptedDice(rolls), { ...NO_WANDERING_PLUGINS, crier: () => CRIER })
}

const referee = (engine: Engine, command: Record<string, unknown>) => engine.act({ reason: 'The story says so.', ...command }, 'referee')
const place = (engine: Engine, label = '3 goblins') =>
  (one(referee(engine, { type: 'token', change: 'place', kind: 'monster', ref: 'goblin', label, area: 'gate' })).token as Token).id
const fight = (engine: Engine, token: string) => engine.act({ type: 'ose.start_fight', tokens: [token] })
const lose = (engine: Engine, who: string, amount: number) => referee(engine, { type: 'edit', who, change: 'hp', value: `-${amount}` })
const run = (engine: Engine) => engine.act({ type: 'ose.run', way: { connection: 'arch' } })
const goTo = (engine: Engine, token: string, to: string, map = 'level-1') => referee(engine, { type: 'token', change: 'move', id: token, map, area: to })
const setHp = (engine: Engine, token: string, hp: unknown, reason = 'A day of rest.') => referee(engine, { type: 'ose.monster_hp', token, hp, reason })
const foes = (engine: Engine) => (engine.state().combat as Combat).rows.map((row) => row.hp)
const track = (value: number, max: number) => ({ value, max })

/** The party wounds the first two of three goblins with 6, 5 and 4 hit points, and runs to the hall. `rolls` come after. */
function wounded(t: TestContext, rolls: number[] = []): { engine: Engine; token: string } {
  const engine = open(t, [...THREE_GOBLINS, ...misses(3), ...rolls])
  const token = place(engine)
  fight(engine, token)
  lose(engine, 'm1', 5)
  lose(engine, 'm2', 2)
  run(engine)
  return { engine, token }
}
const WOUNDED = [track(1, 6), track(3, 5), track(4, 4)]

test('monsters that the party ran from have the same hit points in the next fight, with no roll for them', (t) => {
  const { engine, token } = wounded(t, PARTY_FIRST)

  goTo(engine, token, 'hall')
  const events = fight(engine, token)

  assert.deepEqual(foes(engine), WOUNDED)
  assert.equal(events[0]!.text, 'The party attacks. Combat begins against goblin (1 HP), goblin (3 HP), goblin (4 HP).')
})

test('a monster that died before the party ran does not come back, and earns its XP once', (t) => {
  const engine = open(t, [...THREE_GOBLINS, ...misses(2), ...PARTY_FIRST])
  const token = place(engine)
  fight(engine, token)
  lose(engine, 'm1', 6)
  lose(engine, 'm2', 2)
  run(engine)
  const earned = oseData(engine.state()).earned_xp

  goTo(engine, token, 'hall')
  fight(engine, token)

  assert.deepEqual(foes(engine), [track(3, 5), track(4, 4)])
  assert.deepEqual(oseData(engine.state()).earned_xp, earned)
})

test('a group keeps its wounds through a second flight', (t) => {
  const { engine, token } = wounded(t, [...PARTY_FIRST, ...misses(3), ...PARTY_FIRST])
  goTo(engine, token, 'hall')
  fight(engine, token)
  lose(engine, 'm3', 1)
  engine.act({ type: 'ose.run', way: { connection: 'arch' } })

  goTo(engine, token, 'gate')
  fight(engine, token)

  assert.deepEqual(foes(engine), [track(1, 6), track(3, 5), track(3, 4)])
})

test('a group that follows the party through a link to another map keeps its hit points', (t) => {
  const { engine, token } = wounded(t, PARTY_FIRST)
  engine.act({ type: 'move', link: 'stairs' })

  goTo(engine, token, 'vault', 'cellar')
  fight(engine, token)

  assert.deepEqual(foes(engine), WOUNDED)
})

test('a rest and a day of engine time heal no monster', (t) => {
  const { engine, token } = wounded(t, PARTY_FIRST)
  engine.act({ type: 'procedure', name: 'ose.rest', inputs: {} })
  referee(engine, { type: 'pass_time', amount: 144, unit: 'turn' })

  goTo(engine, token, 'hall')
  fight(engine, token)

  assert.deepEqual(foes(engine), WOUNDED)
})

const LABELS: [label: string, rolls: number[], hp: object[]][] = [
  ['4 goblins', [7], [...WOUNDED, track(7, 7)]], ['2 goblins', [], WOUNDED.slice(0, 2)],
]
for (const [label, rolls, hp] of LABELS) {
  test(`a group of 3 whose label now says "${label}" fights with ${hp.length}, and the dice give only the new ones`, (t) => {
    const { engine, token } = wounded(t, [...rolls, ...PARTY_FIRST])
    engine.act({ type: 'crier.label', token, label })

    goTo(engine, token, 'hall')
    fight(engine, token)

    assert.deepEqual(foes(engine), hp)
  })
}

test('a new group that gets the id of a removed token rolls its own hit points', (t) => {
  const { engine, token } = wounded(t, [8, 8, 8, ...PARTY_FIRST])
  referee(engine, { type: 'token', change: 'remove', id: token })

  assert.equal(place(engine), token)
  goTo(engine, token, 'hall')
  fight(engine, token)

  assert.deepEqual(foes(engine), [track(8, 8), track(8, 8), track(8, 8)])
})

test('the Referee sees the kept hit points and the player does not', (t) => {
  const { engine, token } = wounded(t)

  assert.deepEqual(oseData(engine.refereeState()).kept_hp, { [token]: { time: 0, hp: WOUNDED } })
  assert.ok(!JSON.stringify(engine.playerState()).includes('kept_hp'))
})

test('the Referee sets the kept hit points, and the player learns nothing of it', (t) => {
  const { engine, token } = wounded(t, PARTY_FIRST)

  const events = setHp(engine, token, [6, 4, 4])

  assert.equal(one(events).text, '3 goblins: 6, 4, 4 HP. Reason: A day of rest.')
  assert.deepEqual(playerEvents(events), [])
  goTo(engine, token, 'hall')
  fight(engine, token)
  assert.deepEqual(foes(engine), [track(6, 6), track(4, 5), track(4, 4)])
})

const BAD_HP: [id: string, hp: unknown, reason: string, message: RegExp][] = [
  ['below 1', [0, 3, 4], 'r', /from 1 to 6, got 0/], ['above the maximum', [6, 6, 4], 'r', /from 1 to 5, got 6/],
  ['not whole', [1.5, 3, 4], 'r', /from 1 to 6, got 1.5/], ['too few', [6, 5], 'r', /3 numbers/], ['too many', [6, 5, 4, 4], 'r', /3 numbers/],
  ['no reason', [6, 5, 4], ' ', /needs a reason/],
]
for (const [id, hp, reason, message] of BAD_HP) {
  test(`the Referee cannot set kept hit points with a bad call, and it changes nothing [${id}]`, (t) => {
    const { engine, token } = wounded(t)
    const before = engine.state()

    assert.throws(() => setHp(engine, token, hp, reason), (error: unknown) => error instanceof IllegalActionError && message.test(error.message))
    assert.deepEqual(engine.state(), before)
  })
}

test('kept hit points are refused during a fight, for a group that has none, and to the player', (t) => {
  const { engine, token } = wounded(t, PARTY_FIRST)
  const fresh = place(engine, 'goblin')

  assert.throws(() => setHp(engine, fresh, [4]), { name: IllegalActionError.name, message: /no kept hit points/ })
  assert.throws(() => engine.act({ type: 'ose.monster_hp', token, hp: [6, 5, 4], reason: 'r' }), ActorError)
  goTo(engine, token, 'hall')
  fight(engine, token)
  assert.throws(() => setHp(engine, token, [6, 5, 4]), { name: IllegalActionError.name, message: /during a fight/ })
})

test('a campaign saved with no kept hit points opens, and its groups roll them at the next fight', (t) => {
  const engine = open(t, THREE_GOBLINS, { ose: { turns_since_rest: 0, encounters: {} } })
  const token = place(engine)

  fight(engine, token)

  assert.deepEqual(foes(engine), [track(6, 6), track(5, 5), track(4, 4)])
})
