/** Tests for the OSE XP through the engine: what a monster and found coins earn, and the award that shares it. */
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { OsePlugin } from '../../../plugins/ose/server/index.ts'
import type { Combat } from '../src/combat.ts'
import type { Engine } from '../src/engine.ts'
import { gearFound } from '../src/gear.ts'
import type { MapData } from '../src/mapstate.ts'
import type { PyValue } from '../src/python.ts'
import { PLAYER } from '../src/registry.ts'
import { Call, ScriptedReferee } from '../src/referee/scripted.ts'
import { ScriptedDice } from '../src/rng.ts'
import type { Event } from '../src/state.ts'
import { HAND_MADE_MAP, makeCampaign, OSE_DATA_DIR, reopen, serveApp, tempFolder, testPlugin, type NewMember } from './fixtures.ts'

const HOB: NewMember = { name: 'Hob', class: 'Fighter', level: 1, xp: 0, hp: { value: 6, max: 6 } }
const WREN: NewMember = { ...HOB, name: 'Wren', xp: 10 }

const KEEP: MapData = { ...HAND_MADE_MAP, links: [{ id: 'road', area: 'gate', label: 'road', target: { map: 'town', area: 'square' } }] }
const TOWN: MapData = {
  name: 'Fenwick',
  settlement: true,
  areas: { square: { name: 'Square', shape: [{ rect: [0, 0, 30, 30] }] } },
  connections: [],
  links: [{ id: 'back', area: 'square', label: 'road', target: { map: 'level-1', area: 'gate' } }],
}

/** An invented monster in the form of an imported monster file. */
const monster = (name: string, xp: string) =>
  `## ${name}\n\n**AC** 6 [13], **HD** 1 (4hp), **Att** 1 × nip (1d6), **THAC0** 19 [0], **XP** ${xp}, **NA** 1 (1)\n\n`

/** `HOARD` finds the coins of its command. */
const HOARD = testPlugin('hoard', 'module', (registry) => {
  registry.addCommand('hoard.find', (_state, command) => [gearFound(command.coins as Record<string, PyValue>)], [PLAYER])
})

/** An engine at the gate of the keep, with a road to a settlement and three invented monsters in the rules library. */
function keep(t: TestContext, rolls: number[] = [], party: NewMember[] = [HOB, WREN]): Engine {
  const root = tempFolder(t)
  const library = join(root, 'rules')
  mkdirSync(join(library, 'ose'), { recursive: true })
  writeFileSync(join(library, 'ose', 'monsters.md'), monster('Grib', '25') + monster('Bogwight', '1,250/2,300') + monster('Mote', 'none'))
  const campaign = makeCampaign(join(root, 'campaign'), { plugins: ['ose', 'hoard'], party, mapData: KEEP, extraMaps: { town: TOWN } })
  return reopen(campaign, new ScriptedDice(rolls), { ose: () => new OsePlugin(OSE_DATA_DIR, library, null), hoard: () => HOARD })
}

/** The rolls of a fight against `count` monsters of 1 hit point, which the party starts and wins the initiative of. */
const fightRolls = (count: number) => [...Array<number>(count).fill(1), 5, 2]

function place(engine: Engine, label: string, ref: string): void {
  engine.act({ type: 'token', change: 'place', kind: 'monster', ref, label, area: 'gate', reason: 'They nest here.' }, 'referee')
}

function attackThem(engine: Engine): void {
  engine.act(engine.availableActions().find((action) => action.id.startsWith('start_fight:'))!.command)
}

function fight(engine: Engine, label: string, ref: string): void {
  place(engine, label, ref)
  attackThem(engine)
}

const slay = (engine: Engine, id: string) =>
  engine.act({ type: 'edit', who: id, change: 'hp', value: '-1', reason: 'The floor gives way.' }, 'referee')
const find = (engine: Engine, coins: Record<string, number>) => engine.act({ type: 'hoard.find', coins })
const toTown = (engine: Engine) => engine.act({ type: 'move', link: 'road' })
const awards = (events: Event[]) => events.filter((e) => e.procedure === 'ose.xp_award').map((e) => e.text)
const xp = (engine: Engine) => engine.state().party.members.map((m) => m.xp)

test('the party shares the XP of its kills and its coins when it comes to a settlement', (t) => {
  const engine = keep(t, [...fightRolls(2), 15, 3, 15, 3])
  fight(engine, '2 gribs', 'grib')
  engine.act({ type: 'procedure', name: 'ose.attack', inputs: { member: 'c1', monster: 'm1' } })
  engine.act({ type: 'procedure', name: 'ose.attack', inputs: { member: 'c2', monster: 'm2' } })
  find(engine, { gp: 100, sp: 50 })
  assert.deepEqual(xp(engine), [0, 10])

  const events = toTown(engine)

  assert.deepEqual(awards(events), ['XP: 50 for monsters, 105 for treasure. 77 each for Hob and Wren.'])
  assert.equal((events.find((e) => e.procedure === 'ose.xp_award')!.cite as { rule: string }).rule, 'ose.awarding_xp')
  assert.deepEqual(xp(engine), [77, 87])
})

test('a dead member gets no share, and one living member gets it all', (t) => {
  const engine = keep(t, [], [HOB, { ...WREN, conditions: ['dead'], hp: { value: 0, max: 6 } }])
  find(engine, { gp: 155 })

  assert.deepEqual(awards(toTown(engine)), ['XP: 0 for monsters, 155 for treasure. 155 for Hob.'])
  assert.deepEqual(xp(engine), [155, 10])
})

test('a second arrival with nothing earned gives no award', (t) => {
  const engine = keep(t)
  find(engine, { gp: 10 })
  toTown(engine)
  engine.act({ type: 'move', link: 'back' })

  assert.deepEqual(awards(toTown(engine)), [])
  assert.deepEqual(xp(engine), [5, 15])
})

test('each coin counts for its value in gp, and coins worth less than 1 gp wait for more', (t) => {
  const engine = keep(t, [], [HOB])
  for (let i = 0; i < 3; i++) find(engine, { sp: 3 })
  assert.deepEqual(awards(toTown(engine)), [])

  find(engine, { cp: 10, ep: 1, pp: 2 })
  engine.act({ type: 'move', link: 'back' })

  assert.deepEqual(awards(toTown(engine)), ['XP: 0 for monsters, 11 for treasure. 11 for Hob.'])
})

test('a party that the Referee puts on a settlement gets the award, and a new place there gives none', (t) => {
  const engine = keep(t)
  const arrive = () => engine.act({ type: 'place_party', map: 'town', area: 'square', reason: 'They walk home.' }, 'referee')
  find(engine, { gp: 10 })

  assert.equal(awards(arrive()).length, 1)
  find(engine, { gp: 10 })
  assert.deepEqual(awards(arrive()), [])
})

test('a monster counts once when the party runs and fights the rest of its group later', (t) => {
  const engine = keep(t, [...fightRolls(3), 1, 1, 1, 1, ...fightRolls(0)], [HOB])
  fight(engine, '3 gribs', 'grib')
  slay(engine, 'm1')
  engine.act({ type: 'ose.run', way: { link: 'road' } })
  assert.deepEqual(xp(engine), [25])
  engine.act({ type: 'move', link: 'back' })

  attackThem(engine)
  assert.equal((engine.state().combat as Combat).rows.length, 2)
  slay(engine, 'm1')
  slay(engine, 'm2')

  assert.deepEqual(awards(toTown(engine)), ['XP: 50 for monsters, 0 for treasure. 50 for Hob.'])
  assert.deepEqual(xp(engine), [75])
})

test('a monster that flees earns nothing', (t) => {
  const engine = keep(t, [1, 1, 2, 5])
  fight(engine, '2 gribs', 'grib')
  engine.act({ type: 'ose.monster_action', monster: 'm1', kind: 'flee', target: '', action: 'runs', reason: 'It is afraid.' }, 'referee')
  slay(engine, 'm2')

  assert.deepEqual(awards(toTown(engine)), ['XP: 25 for monsters, 0 for treasure. 12 each for Hob and Wren.'])
})

test('a monster of several sizes is worth the first XP value of its stat block', (t) => {
  const engine = keep(t, fightRolls(1), [HOB])
  fight(engine, 'bogwight', 'bogwight')
  slay(engine, 'm1')

  toTown(engine)

  assert.deepEqual(xp(engine), [1250])
})

/** Kill two mudlings, a mote and a goblin, whose XP value no book gives. */
function slayUnknowns(engine: Engine): void {
  for (const [label, count] of [['2 mudlings', 2], ['mote', 1], ['goblin', 1]] as const) {
    fight(engine, label, label.replace(/2 |s$/g, ''))
    for (let i = 1; i <= count; i++) slay(engine, `m${i}`)
  }
}
const UNKNOWN_ROLLS = [...fightRolls(2), ...fightRolls(1), ...fightRolls(1)]

test('the award names each kind of dead monster with no known XP value once', (t) => {
  const engine = keep(t, UNKNOWN_ROLLS, [HOB])
  slayUnknowns(engine)
  find(engine, { gp: 5 })

  assert.deepEqual(awards(toTown(engine)), ['XP: 0 for monsters, 5 for treasure. 5 for Hob. No XP value is known for: mudlings, mote, goblin.'])
})

test('with only dead monsters of no known XP value, a card names them once, and the coins wait', (t) => {
  const engine = keep(t, UNKNOWN_ROLLS, [HOB])
  slayUnknowns(engine)
  find(engine, { sp: 9 })

  assert.deepEqual(awards(toTown(engine)), ['XP: none. No XP value is known for: mudlings, mote, goblin.'])

  find(engine, { sp: 1 })
  engine.act({ type: 'move', link: 'back' })
  assert.deepEqual(awards(toTown(engine)), ['XP: 0 for monsters, 1 for treasure. 1 for Hob.'])
})

test('the end of a session on a dungeon map awards the XP into its raw log, and the next arrival awards nothing', (t) => {
  for (const end of ['newSession', 'closeWithoutWriteup'] as const) {
    const engine = keep(t)
    find(engine, { gp: 10 })

    const events = engine[end]()

    assert.deepEqual(events.map((e) => e.procedure ?? e.type), ['ose.xp_award', 'session_ended'])
    assert.match(readFileSync(engine.paths.rawLog(1), 'utf8'), /XP: 0 for monsters, 10 for treasure\. 5 each for Hob and Wren\.\n- Session 1 ends\./)
    assert.deepEqual(awards(toTown(engine)), [])
  }
})

/** Keeps the raw log of session 1 as the write-up turn finds it. */
class WriteUpReferee extends ScriptedReferee {
  found = ''
  override turn(...input: Parameters<ScriptedReferee['turn']>) {
    if (input[2] === 'write-up') this.found = readFileSync(this.engine.paths.rawLog(1), 'utf8')
    return super.turn(...input)
  }
  private readonly engine: Engine
  constructor(engine: Engine) {
    super(engine, engine.paths, [[Call('Write', { file_path: 'Sessions/Session 001 - The Gate.md', content: '# The Gate\n' })]])
    this.engine = engine
  }
}

test('End session awards the XP once, before the write-up reads the raw log', async (t) => {
  const engine = keep(t)
  find(engine, { gp: 10 })
  const referee = new WriteUpReferee(engine)
  const client = await (await serveApp(t, engine, null, referee)).connect()
  client.send({ type: 'end_session' })
  const shown: Event[] = []
  for (let message = await client.receive(); message.type !== 'session'; message = await client.receive()) {
    if (message.type === 'events') shown.push(...(message.events as unknown as Event[]))
  }

  assert.match(referee.found, /XP: 0 for monsters, 10 for treasure/)
  assert.deepEqual(shown.map((e) => e.procedure ?? e.type), ['ose.xp_award', 'session_ended'])
  assert.deepEqual(xp(engine), [5, 15])
})

test('XP that no member lives to get waits for a living one', (t) => {
  const engine = keep(t, [], [{ ...HOB, conditions: ['dead'] }])
  find(engine, { gp: 10 })

  assert.deepEqual(engine.newSession().map((e) => e.type), ['session_ended'])
  engine.act({ type: 'edit', who: 'c1', change: 'clear_condition', value: 'dead', reason: 'A miracle.' }, 'referee')
  assert.equal(awards(toTown(engine)).length, 1)
  assert.deepEqual(xp(engine), [10])
})
