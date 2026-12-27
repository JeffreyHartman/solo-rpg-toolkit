/** Tests for the engine command `token`, ported from `tests/test_harness_tokens.py`. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { ActorError, IllegalActionError } from '../src/errors.ts'
import { areaBounds } from '../src/mapstate.ts'
import { playerEvents, playerState } from '../src/playerview.ts'
import type { Token } from '../src/state.ts'
import { join } from 'node:path'
import { makeCampaign, NO_WANDERING_PLUGINS, reopen, tempFolder, one } from './fixtures.ts'
import type { TestContext } from 'node:test'

const GOBLINS = {
  type: 'token', change: 'place', kind: 'monster', ref: 'goblin', label: '3 goblins', area: 'hall', reason: 'Goblins guard the hall.',
}

/** `open_engine(make_campaign(...))` of `harness_fixtures.py`: OSE with no wandering checks, the party at the gate. */
function engineAtGate(t: TestContext): Engine {
  return reopen(makeCampaign(join(tempFolder(t), 'campaign'), { plugins: ['ose'] }), undefined, NO_WANDERING_PLUGINS)
}

function tokens(engine: Engine, mapId = 'level-1'): Token[] {
  return engine.state().maps[mapId]!.tokens.filter((t) => t.kind !== 'party')
}

function raises(fn: () => unknown, kind: new (...args: never[]) => Error, pattern: string): void {
  assert.throws(fn, (e) => e instanceof kind && new RegExp(pattern).test(e.message))
}

function refereeLog(engine: Engine): string {
  return readFileSync(engine.paths.refereeLog(engine.state().session), 'utf8')
}

function place(engine: Engine, change: Record<string, unknown> = {}): string {
  const event = one(engine.act({ ...GOBLINS, ...change }, 'referee'))
  return (event.token as Token).id
}

test('the referee places a monster token in an area of the active map', (t) => {
  const engine = engineAtGate(t)

  engine.act(GOBLINS, 'referee')

  const token = one(tokens(engine))
  assert.deepEqual([token.kind, token.ref, token.label, token.area], ['monster', 'goblin', '3 goblins', 'hall'])
  assert.ok(token.id && token.x !== null && token.y !== null)
})

test('a placed token stands inside its area and off the centre where the party stands', (t) => {
  const engine = engineAtGate(t)

  engine.act(GOBLINS, 'referee')
  engine.act({ ...GOBLINS, label: '2 kobolds', ref: 'kobold' }, 'referee')

  const [first, second] = tokens(engine) as [Token, Token]
  const hall = engine.state().maps['level-1']!.areas.hall!
  const [x, y, w, h] = areaBounds(hall)!
  for (const token of [first, second]) {
    assert.ok(x <= token.x! && token.x! <= x + w && y <= token.y! && token.y! <= y + h)
    assert.notDeepEqual([token.x, token.y], [x + w / 2, y + h / 2])
  }
  assert.notDeepEqual([first.x, first.y], [second.x, second.y])
  assert.notEqual(first.id, second.id)
})

test("the referee places an npc token whose ref names its record", (t) => {
  const engine = engineAtGate(t)

  engine.act({ type: 'token', change: 'place', kind: 'npc', ref: 'Old Maud', area: 'gate', reason: 'Maud waits at the gate.' }, 'referee')

  const token = one(tokens(engine))
  assert.deepEqual([token.kind, token.ref, token.area], ['npc', 'Old Maud', 'gate'])
})

const BAD_PLACES: [Record<string, unknown>, string][] = [
  [{ reason: '' }, 'token place needs a reason'],
  [{ label: '' }, 'a monster token needs a label'],
  [{ ref: '' }, 'a monster token needs a ref'],
  [{ kind: 'npc', ref: '' }, 'an NPC token needs a ref'],
  [{ kind: 'party' }, "token kind must be monster or npc, got 'party'"],
  [{ kind: 'dragon' }, "token kind must be monster or npc, got 'dragon'"],
  [{ area: 'nowhere' }, "map 'level-1' has no area 'nowhere'"],
  [{ map: 'nowhere' }, "no map 'nowhere'"],
]
for (const [change, message] of BAD_PLACES) {
  test(`the engine refuses a bad place and changes nothing [${message}]`, (t) => {
    const engine = engineAtGate(t)
    const before = engine.state()

    raises(() => engine.act({ ...GOBLINS, ...change }, 'referee'), IllegalActionError, message)

    assert.deepEqual(engine.state(), before)
  })
}

test('the player cannot send a token command', (t) => {
  const engine = engineAtGate(t)

  raises(() => engine.act(GOBLINS), ActorError, "only the referee can send 'token'")
})

test('the referee moves a token to another area', (t) => {
  const engine = engineAtGate(t)
  const goblins = place(engine)

  engine.act({ type: 'token', change: 'move', id: goblins, area: 'crypt', reason: 'They flee.' }, 'referee')

  const token = one(tokens(engine))
  const crypt = areaBounds(engine.state().maps['level-1']!.areas.crypt!)!
  assert.equal(token.area, 'crypt')
  assert.ok(crypt[0] <= token.x! && token.x! <= crypt[0] + crypt[2] && crypt[1] <= token.y! && token.y! <= crypt[1] + crypt[3])
})

test('the referee removes a token', (t) => {
  const engine = engineAtGate(t)
  const goblins = place(engine)

  engine.act({ type: 'token', change: 'remove', id: goblins, reason: 'They leave.' }, 'referee')

  assert.deepEqual(tokens(engine), [])
  assert.ok(refereeLog(engine).includes('3 goblins leave Long Hall. Reason: They leave.'))
})

/** Make map `below`, whose one area shares its id and name with the area of the party. */
function makeBelow(engine: Engine): void {
  engine.act({
    type: 'make_map', source: 'referee', map: 'below', name: 'Below', reason: 'r', size: [100, 100], areas: [{ id: 'gate', name: 'Gatehouse' }], connections: [],
  }, 'referee')
}

test('a token that moves to another map keeps its id and label, and the player sees it only leave', (t) => {
  const engine = engineAtGate(t)
  makeBelow(engine)
  const goblins = place(engine, { area: 'gate' })

  const events = engine.act({ type: 'token', change: 'move', id: goblins, map: 'below', area: 'gate', reason: 'r' }, 'referee')

  const token = one(tokens(engine, 'below'))
  assert.deepEqual([token.id, token.label, token.area, tokens(engine)], [goblins, '3 goblins', 'gate', []])
  assert.ok(token.x !== null)
  const card = one(playerEvents(events))
  assert.deepEqual([card.map, card.text], ['level-1', '3 goblins leave Gatehouse. Reason: r'])
  assert.ok(refereeLog(engine).includes('3 goblins move from Gatehouse to Gatehouse, on Below. Reason: r'))
})

test('a token that comes from another map into the area of the party shows that it arrives', (t) => {
  const engine = engineAtGate(t)
  makeBelow(engine)
  const goblins = place(engine, { map: 'below', area: 'gate' })

  const events = engine.act({ type: 'token', change: 'move', id: goblins, map: 'level-1', area: 'gate', reason: 'r' }, 'referee')

  const card = one(playerEvents(events))
  assert.deepEqual([card.map, card.text], ['level-1', '3 goblins arrive in Gatehouse. Reason: r'])
  assert.equal((card.token as Token).area, 'gate')
  assert.deepEqual(events.map((e) => [e.hidden, e.map, e.from_map]), [[true, 'level-1', 'below'], [undefined, 'level-1', undefined]])
})

const BAD_MOVES: [Record<string, unknown>, string][] = [
  [{ change: 'move', area: 'crypt', reason: '' }, 'token move needs a reason'],
  [{ change: 'remove', reason: '' }, 'token remove needs a reason'],
  [{ change: 'move', area: 'nowhere', reason: 'r' }, "map 'level-1' has no area 'nowhere'"],
  [{ change: 'move', map: 'nowhere', area: 'gate', reason: 'r' }, "no map 'nowhere'"],
  [{ change: 'teleport', reason: 'r' }, "token change must be one of place, move, remove, got 'teleport'"],
]
for (const [command, message] of BAD_MOVES) {
  test(`the engine refuses a bad move or remove and changes nothing [${message}]`, (t) => {
    const engine = engineAtGate(t)
    const goblins = place(engine)
    const before = engine.state()

    raises(() => engine.act({ type: 'token', id: goblins, ...command }, 'referee'), IllegalActionError, message)

    assert.deepEqual(engine.state(), before)
  })
}

for (const change of ['move', 'remove']) {
  test(`the engine refuses to move or remove the party token or an unknown token [${change}]`, (t) => {
    const engine = engineAtGate(t)

    for (const [tokenId, message] of [['party', 'the party token moves only with move or place_party'], ['ghost', "no token 'ghost'"]] as const) {
      raises(() => engine.act({ type: 'token', change, id: tokenId, area: 'hall', reason: 'r' }, 'referee'), IllegalActionError, message)
    }
  })
}

test('a token placed in the area of the party shows a card', (t) => {
  const engine = engineAtGate(t)

  const event = one(playerEvents(engine.act({ ...GOBLINS, area: 'gate' }, 'referee')))

  assert.ok(event.type === 'token' && event.change === 'placed')
  assert.ok((event.text as string).startsWith('3 goblins appear in Gatehouse.'))
})

test('the card of a group of one speaks of one monster', (t) => {
  const engine = engineAtGate(t)
  const said = (change: Record<string, unknown>) => one(playerEvents(engine.act({ type: 'token', reason: 'r', ...change }, 'referee')))

  const placed = said({ change: 'place', kind: 'monster', ref: 'zombie', label: 'zombie', area: 'gate' })
  const { id } = placed.token as Token
  const left = said({ change: 'move', id, area: 'hall' })
  const back = said({ change: 'move', id, area: 'gate' })

  assert.deepEqual([placed, left, back].map((e) => e.text), [
    'zombie appears in Gatehouse. Reason: r', 'zombie leaves Gatehouse. Reason: r', 'zombie arrives in Gatehouse. Reason: r',
  ])
})

test('a token placed in another area shows no card and the Referee log keeps it', (t) => {
  const engine = engineAtGate(t)

  const events = engine.act(GOBLINS, 'referee')

  assert.deepEqual(playerEvents(events), [])
  assert.ok(refereeLog(engine).includes('3 goblins appear in Long Hall. Reason: Goblins guard the hall.'))
})

test('a token that leaves the area of the party shows a card', (t) => {
  const engine = engineAtGate(t)
  const goblins = place(engine, { area: 'gate' })

  const events = engine.act({ type: 'token', change: 'move', id: goblins, area: 'hall', reason: 'r' }, 'referee')

  assert.deepEqual(playerEvents(events).map((e) => e.change), ['moved'])
})

test('the card of a token that leaves the area of the party names and places nothing beyond it', (t) => {
  const engine = engineAtGate(t)
  const goblins = place(engine, { area: 'gate' })

  const events = engine.act({ type: 'token', change: 'move', id: goblins, area: 'hall', reason: 'r' }, 'referee')

  const card = one(playerEvents(events))
  assert.equal(card.text, '3 goblins leave Gatehouse. Reason: r')
  assert.equal((card.token as Token).area, 'gate')
  assert.ok(!('to' in card))
  assert.ok(refereeLog(engine).includes('3 goblins move from Gatehouse to Long Hall. Reason: r'))
})

test('the card of a token that enters the area of the party does not say where it was', (t) => {
  const engine = engineAtGate(t)
  const goblins = place(engine, { area: 'crypt' })

  const events = engine.act({ type: 'token', change: 'move', id: goblins, area: 'gate', reason: 'r' }, 'referee')

  const card = one(playerEvents(events))
  assert.equal(card.text, '3 goblins arrive in Gatehouse. Reason: r')
  assert.ok(!('from' in card))
})

test('a token placed on another map shows no card', (t) => {
  const engine = engineAtGate(t)
  engine.act({
    type: 'make_map', source: 'referee', map: 'below', name: 'Below', reason: 'r', size: [100, 100], areas: [{ id: 'pit', name: 'Pit' }], connections: [],
  }, 'referee')

  const events = engine.act({ ...GOBLINS, map: 'below', area: 'pit' }, 'referee')

  assert.deepEqual(playerEvents(events), [])
  assert.equal(tokens(engine, 'below')[0]!.area, 'pit')
})

test('the player view holds a monster token only while the party is in its area', (t) => {
  const engine = engineAtGate(t)
  place(engine)
  engine.act({ ...GOBLINS, kind: 'npc', ref: 'Old Maud', label: '', area: 'crypt' }, 'referee')

  const shown = () => playerState(engine.state()).maps['level-1']!.tokens.map((t) => t.ref)

  assert.deepEqual(shown(), ['party'])
  engine.act({ type: 'move', to: 'hall' })
  assert.deepEqual(shown(), ['party', 'goblin'])
  engine.act({ type: 'move', to: 'crypt' })
  assert.deepEqual(shown(), ['party', 'Old Maud'])
})

test('the player view holds no monster token of a map the party is not on', (t) => {
  const engine = engineAtGate(t)
  engine.act({
    type: 'make_map', source: 'referee', map: 'below', name: 'Below', reason: 'r', size: [100, 100],
    areas: [{ id: 'pit', name: 'Pit', fog: 'explored' }], connections: [],
  }, 'referee')
  place(engine, { map: 'below', area: 'pit' })
  const state = engine.state()
  state.maps.below!.fog = 'known'

  assert.deepEqual(playerState(state).maps.below!.tokens, [])
})

test('a step into an area with a monster token emits a wake', (t) => {
  const engine = engineAtGate(t)
  engine.act({ type: 'move', to: 'hall' })
  engine.act({ type: 'move', to: 'gate' })
  place(engine)

  const events = engine.act({ type: 'move', to: 'hall' })

  const woken = one(events.filter((e) => e.type === 'wake'))
  assert.ok((woken.reason as string).includes('3 goblins'))
})

test('a step into an unexplored area with a token emits one wake that names both', (t) => {
  const engine = engineAtGate(t)
  place(engine)

  const events = engine.act({ type: 'move', to: 'hall' })

  const woken = events.filter((e) => e.type === 'wake')
  assert.equal(woken.length, 1)
  assert.ok((woken[0]!.reason as string).includes('not explored') && (woken[0]!.reason as string).includes('3 goblins'))
})
