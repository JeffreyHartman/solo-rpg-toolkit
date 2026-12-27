/** Tests for the OSE thief skills: the chances on the character sheet, the rolls, and the results that only the Referee gets. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import type { Engine } from '../src/engine.ts'
import { playerEvents } from '../src/playerview.ts'
import type { Event } from '../src/state.ts'
import { one, OSE_DATA_DIR, oseEngine, wakes, type NewMember } from './fixtures.ts'

const WREN: NewMember = { name: 'Wren', class: 'Thief', level: 1 }

const thief = (t: TestContext, rolls: number[], changes: Partial<NewMember> = {}) => oseEngine(t, rolls, { party: [{ ...WREN, ...changes }] })
const roll = (engine: Engine, skill: string, actor?: string) =>
  engine.act({ type: 'procedure', name: 'ose.thief_skill', inputs: { member: 'c1', skill } }, actor)
const thrown = (card: Event) => [card.dice, card.rolls, card.outcome_label]

for (const [rolled, outcome] of [[15, 'Success'], [16, 'Failure']] as const) {
  test(`a thief who rolls ${rolled} against a chance of 15% to open a lock gets ${outcome}`, (t) => {
    const card = one(roll(thief(t, [rolled]), 'Open locks'))

    assert.deepEqual(thrown(card), ['d100', [rolled], outcome])
    assert.equal(card.text, `Wren tries to open locks: rolled ${rolled}, needs 15 or less. ${outcome}.`)
    assert.deepEqual([(card.cite as { rule: string }).rule, card.hidden], ['ose.thief_skills', undefined])
  })
}

test('the chance follows the level, and a level past the table keeps its last chance', (t) => {
  assert.match(one(roll(thief(t, [50], { level: 7 }), 'Open locks')).text as string, /needs 55 or less\. Success\.$/)
  assert.match(one(roll(thief(t, [50], { level: 20 }), 'Open locks')).text as string, /needs 99 or less/)
})

test('a roll of 100 fails at a chance above 99%', (t) => {
  assert.equal(one(roll(thief(t, [100], { level: 14 }), 'Pick pockets')).outcome, 'failure')
})

test('a roll that the thief cannot judge gives the player one card with no roll, and wakes the Referee with the result', (t) => {
  const events = roll(thief(t, [73]), 'Move silently')

  const card = one(playerEvents(events))
  assert.equal(card.text, 'Wren tries to move silently. Only the Referee knows how well.')
  assert.deepEqual([card.dice, card.rolls, card.total, card.outcome_label], ['', [], null, 'Hidden roll'])
  assert.doesNotMatch(JSON.stringify({ ...card, cite: null }), /\d|success|failure/i)
  const hidden = one(events.filter((event) => event.hidden))
  assert.deepEqual(thrown(hidden), ['d100', [73], 'Failure'])
  assert.equal(one(wakes(events)).reason, 'Wren tries to move silently, and only you know how well')
})

test('the Referee log and the digest hold the hidden roll, and the raw log does not', (t) => {
  const engine = thief(t, [73])

  roll(engine, 'Move silently')

  const line = '- Wren tries to move silently: rolled 73, needs 20 or less. Failure. (hidden from the player)'
  const shown = 'Wren tries to move silently. Only the Referee knows how well.'
  assert.ok(engine.unseenDigest().referee!.split('\n').includes(line))
  assert.ok(readFileSync(engine.paths.refereeLog(1), 'utf8').includes(line))
  assert.equal(readFileSync(engine.paths.rawLog(1), 'utf8'), `# Session 001 raw log\n\n- ${shown}\n`)
  assert.doesNotMatch(JSON.stringify([engine.playerState(), engine.unseenDigest().player]), /73|Failure/)
})

test('hearing a noise rolls a d6', (t) => {
  const hidden = one(roll(thief(t, [2]), 'Hear noise').filter((event) => event.hidden))

  assert.deepEqual(thrown(hidden), ['d6', [2], 'Success'])
})

test('a fighter and a dead thief roll no thief skill', (t) => {
  assert.throws(() => roll(thief(t, [], { class: 'Fighter' }), 'Open locks'), { message: 'Wren is not a thief' })
  const dead = oseEngine(t, [], { party: [{ ...WREN, conditions: ['dead'] }, { name: 'Hob', class: 'Fighter' }] })
  assert.throws(() => roll(dead, 'Open locks'), { message: 'Wren is dead' })
})

test('the sheet of a thief has the chance of each skill at its level, and the sheet of a fighter has none', (t) => {
  const party = [{ ...WREN, level: 3 }, { name: 'Hob', class: 'Fighter' }]

  const [wren, hob] = oseEngine(t, [], { party }).state().party.members

  assert.deepEqual(wren!.thief_skills, {
    'Climb sheer surfaces': '89%', 'Find or remove treasure traps': '20%', 'Hear noise': '3-in-6', 'Hide in shadows': '20%',
    'Move silently': '30%', 'Open locks': '25%', 'Pick pockets': '30%',
  })
  assert.equal(hob!.thief_skills, null)
})

test('the committed table has a chance for each skill at every level, and it never falls', () => {
  const skills = JSON.parse(readFileSync(join(OSE_DATA_DIR, 'thief-skills.json'), 'utf8')) as { name: string; die: number; hidden: boolean; chances: number[] }[]

  assert.deepEqual(skills.map((skill) => skill.name), [
    'Climb sheer surfaces', 'Find or remove treasure traps', 'Hear noise', 'Hide in shadows', 'Move silently', 'Open locks', 'Pick pockets',
  ])
  assert.deepEqual(skills.filter((skill) => skill.hidden).map((skill) => skill.name), ['Hear noise', 'Hide in shadows', 'Move silently'])
  assert.deepEqual(skills.filter((skill) => skill.die === 6).map((skill) => skill.name), ['Hear noise'])
  for (const { name, chances } of skills) {
    assert.equal(chances.length, 14, name)
    chances.forEach((chance, i) => assert.ok(Number.isInteger(chance) && chance >= (chances[i - 1] ?? 1), `${name} ${i + 1}`))
  }
})
