/**
 * Tests for the stable member id of ADR 0012: the id that `Engine.act` gives each new party member, and the refusal of
 * a command that names a member by name.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { CampaignPaths, loadState, writeJson } from '../src/campaign.ts'
import type { Engine } from '../src/engine.ts'
import { IllegalActionError } from '../src/errors.ts'
import { ScriptedDice } from '../src/rng.ts'
import { makeCampaign, reopen, tempFolder } from './fixtures.ts'

/** An engine on the `fake` ruleset with the party `party` and no map, whose creation procedure is `fake.make_character`. */
function fakeEngine(t: TestContext, party: { name: string }[] = [], rolls: number[] = []): Engine {
  return reopen(makeCampaign(join(tempFolder(t), 'fake'), { plugins: ['fake'], party }), new ScriptedDice(rolls))
}

function make(engine: Engine, name: string): void {
  engine.act({ type: 'procedure', name: 'fake.make_character', inputs: { character_name: name } })
}

test('each member of a new campaign and each created character gets its own id', (t) => {
  const engine = fakeEngine(t, [{ name: 'Hana' }])

  make(engine, 'Bo')

  assert.deepEqual(engine.state().party.members.map((m) => [m.id, m.name]), [['c1', 'Hana'], ['c2', 'Bo']])
})

test('the id of a member who left the party goes to no new member', (t) => {
  const engine = fakeEngine(t, [{ name: 'Hana' }, { name: 'Bo' }])
  const paths = new CampaignPaths(engine.paths.root)
  const saved = loadState(paths)
  saved.party.members = saved.party.members.filter((m) => m.name === 'Hana')
  writeJson(paths.state, saved)
  const reopened = reopen(engine.paths.root)

  make(reopened, 'Cal')

  assert.deepEqual(reopened.state().party.members.map((m) => m.id), ['c1', 'c3'])
})

test('the character_created event names the new member by id', (t) => {
  const engine = fakeEngine(t)

  const events = engine.act({ type: 'procedure', name: 'fake.make_character', inputs: { character_name: 'Bo' } })

  assert.deepEqual(events.map((e) => [e.type, e.member, e.text]), [['character_created', 'c1', 'Bo joins the party.']])
})

test('a procedure input that names a member by name is refused with each member and id', (t) => {
  const engine = fakeEngine(t, [{ name: 'Hana' }, { name: 'Bo' }], [6])

  assert.throws(
    () => engine.act({ type: 'procedure', name: 'fake.push', inputs: { member: 'Bo' } }),
    (e) => e instanceof IllegalActionError && e.message.includes("'Bo' is a name") && e.message.includes('c1 (Hana), c2 (Bo)'),
  )
  const card = engine.act({ type: 'procedure', name: 'fake.push', inputs: { member: 'c2' } })[0]!
  assert.equal(card.text, 'Bo pushes on: rolled 6. Strong hit.')
})

test('a rename keeps the id, and its member_renamed event goes into the chat history', (t) => {
  const engine = fakeEngine(t)
  make(engine, 'Hana')

  engine.act({ type: 'set_field', who: 'c1', field: 'name', value: 'Hanako' })
  engine.act({ type: 'set_field', who: 'c1', field: 'grit', part: 'value', value: 2 })

  assert.deepEqual(engine.state().party.members.map((m) => [m.id, m.name, m.grit]), [['c1', 'Hanako', { value: 2, max: 3 }]])
  const logged = readFileSync(engine.paths.chatHistory, 'utf8').split('\n').filter(Boolean)
    .flatMap((line) => (JSON.parse(line) as { events?: Record<string, unknown>[] }).events ?? [])
  const renamed = logged.find((e) => e.type === 'member_renamed')
  assert.deepEqual(renamed, { type: 'member_renamed', member: 'c1', old: 'Hana', new: 'Hanako', text: 'Hana: Name is now Hanako' })
})
